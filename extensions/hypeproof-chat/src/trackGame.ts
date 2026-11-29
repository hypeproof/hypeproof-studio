// Builder tracks (REQ-STUDIO-TRACK-START, REQ-STUDIO-TRACK-BUILD; hypeproof-service
// docs/requirements/tracks.md, routes/tracks.ts, lib/tracks/builds.ts). The pure half of the track
// commands: which template files to write, which files the track's `files` rule lets a build send (any
// kind: a game, a homepage, an agent spec, a dashboard), and how to wait for a Foundry build. The verified
// source digest and the demo `.love` stay game-only. No vscode import: trackCommands.ts asks the maker first
// and calls these only after approval. Nothing here logs file contents.
import { createHash, randomBytes } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import * as path from 'node:path';

import { GAME_FILE_RULE, type TrackFileRule } from './trackState.ts';

/** The game track's allowed source paths (the Service's `files.allowed` for game-love2d), byte for byte. */
export const TRACK_SOURCE_PATH = /^(conf\.lua|main\.lua|game\/[a-z0-9_]+(\/[a-z0-9_]+)*\.lua)$/;
export const TRACK_REQUEST_ID = /^[A-Za-z0-9_-]{8,64}$/;
export const MAX_TRACK_FILES = 64;
export const MAX_TRACK_SOURCE_BYTES = 256 * 1024;
/** The Service reads at most 2 × the source limit + 16 KiB of request body for a build (lib/tracks/builds.ts MAX_BODY_BYTES). */
export const bodyLimit = (maxBytes: number) => 2 * maxBytes + 16 * 1024;
export const MAX_TRACK_BODY_BYTES = bodyLimit(MAX_TRACK_SOURCE_BYTES);
export const BUILD_POLL_MS = 5_000;
export const BUILD_WAIT_MS = 15 * 60_000;
/** Template paths are plain relative segments; none starts with a dot (no .vscode, .git or ..). */
const TEMPLATE_PATH = /^[A-Za-z0-9_][A-Za-z0-9_.-]*(\/[A-Za-z0-9_][A-Za-z0-9_.-]*)*$/;
/** A folder holding more entries than this is not a track folder: the walk stops instead of reading on. */
const MAX_WALK_ENTRIES = 20_000;
const MAX_WALK_DEPTH = 12;
/** Folders the walk never enters: tool and dependency folders, and the demo packages' own folder. */
const SKIP_DIRS = new Set(['node_modules', 'dist']);

export type TrackGameErrorCode = 'too_many_files' | 'source_too_large' | 'missing_game_files' | 'invalid_file' | 'unsafe_path' | 'invalid_template' | 'invalid_build' | 'package_exists' | 'invalid_rule' | 'folder_too_large';
export class TrackGameError extends Error {
  readonly code: TrackGameErrorCode;
  readonly path?: string;
  constructor(code: TrackGameErrorCode, file?: string) { super(code); this.code = code; this.path = file; }
}

/** A relative POSIX path with no absolute start, `..`, dot segment, empty segment or backslash. */
const safeRelative = (rel: string) => rel.length > 0 && rel.length <= 300 && !rel.includes('\\') && !rel.includes('\0') && !path.posix.isAbsolute(rel) && !path.win32.isAbsolute(rel)
  && rel.split('/').every(seg => seg.length > 0 && !seg.startsWith('.'));
export interface CompiledFileRule { test(rel: string): boolean; required: string[]; maxFiles: number; maxBytes: number }
/**
 * The track's `files` rule. The Service's regex source must be anchored `^…$` and compile; it is then wrapped
 * as `^(?:…)$`, so a top-level alternation cannot match a part of a path. Every required path must pass it.
 */
export function compileFileRule(rule: TrackFileRule = GAME_FILE_RULE): CompiledFileRule {
  const source = rule?.allowed;
  if (typeof source !== 'string' || source.length > 500 || !source.startsWith('^') || !source.endsWith('$') || /(^|[^\\])(\\\\)*\\\$$/.test(source)) throw new TrackGameError('invalid_rule');
  let re: RegExp;
  try { re = new RegExp(`^(?:${source})$`); } catch { throw new TrackGameError('invalid_rule'); }
  const test = (rel: string) => safeRelative(rel) && re.test(rel);
  if (!Array.isArray(rule.required) || !rule.required.every(r => typeof r === 'string' && test(r))
      || !Number.isInteger(rule.maxFiles) || rule.maxFiles < 1 || rule.maxFiles > 256 || !Number.isInteger(rule.maxBytes) || rule.maxBytes < 1) throw new TrackGameError('invalid_rule');
  return { test, required: [...rule.required], maxFiles: rule.maxFiles, maxBytes: rule.maxBytes };
}
const GAME_RULE = compileFileRule(GAME_FILE_RULE);
export const allowedSourcePath = (rel: string, rule: CompiledFileRule = GAME_RULE): boolean => rule.test(rel);
export const newRequestId = (): string => randomBytes(18).toString('base64url');
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const inside = (root: string, target: string) => target === root || target.startsWith(root.endsWith(path.sep) ? root : root + path.sep);
const present = async (p: string) => { try { await lstat(p); return true; } catch { return false; } };

async function walk(root: string, rel: string, depth: number, rule: CompiledFileRule, out: string[], seen: { n: number }): Promise<void> {
  if (out.length > rule.maxFiles || depth > MAX_WALK_DEPTH) return;
  // withFileTypes reports a symlink as a symlink: linked files and folders are never followed.
  const entries = await readdir(rel ? path.join(root, ...rel.split('/')) : root, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if ((seen.n += 1) > MAX_WALK_ENTRIES) throw new TrackGameError('folder_too_large');
    if (entry.name.startsWith('.') || entry.name.includes('\\')) continue;
    const child = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory() && !SKIP_DIRS.has(entry.name)) await walk(root, child, depth + 1, rule, out, seen);
    else if (entry.isFile() && rule.test(child)) out.push(child);
  }
}

/**
 * The track's own files under `rootDir`: every regular file whose relative POSIX path the track's `files`
 * rule allows, sorted; the default is the game rule (conf.lua, main.lua, game/**.lua). Dot folders,
 * node_modules, dist and links are never entered, and nothing else in the folder is read.
 */
export async function collectGameFiles(rootDir: string, fileRule: TrackFileRule | CompiledFileRule = GAME_FILE_RULE): Promise<{ files: Record<string, string>; bytes: number }> {
  const rule = 'test' in fileRule ? fileRule : compileFileRule(fileRule);
  const root = path.resolve(rootDir), found: string[] = [];
  await walk(root, '', 0, rule, found, { n: 0 });
  const paths = found.sort();
  if (paths.length > rule.maxFiles) throw new TrackGameError('too_many_files');
  if (!rule.required.every(p => paths.includes(p))) throw new TrackGameError('missing_game_files');
  let onDisk = 0;
  for (const p of paths) onDisk += (await lstat(path.join(root, ...p.split('/')))).size;
  if (onDisk > rule.maxBytes) throw new TrackGameError('source_too_large');
  const files: Record<string, string> = {};
  let bytes = 0;
  for (const p of paths) {
    const content = await readFile(path.join(root, ...p.split('/')), 'utf8');
    if (content.includes('\0')) throw new TrackGameError('invalid_file', p);
    bytes += Buffer.byteLength(content, 'utf8');
    files[p] = content;
  }
  if (bytes > rule.maxBytes) throw new TrackGameError('source_too_large');
  // JSON escaping (control characters become six bytes) can push a source under the limit over the body limit.
  if (Buffer.byteLength(JSON.stringify({ request_id: 'x'.repeat(64), files }), 'utf8') > bodyLimit(rule.maxBytes)) throw new TrackGameError('source_too_large');
  return { files, bytes };
}

export interface TemplatePlan {
  root: string;
  realRoot: string;
  write: { path: string; target: string; content: string }[];
  skip: string[];
}
const safeTemplatePath = (rel: string) => TEMPLATE_PATH.test(rel) && !rel.includes('..') && !path.isAbsolute(rel) && !path.win32.isAbsolute(rel);

async function nearestRealAncestor(target: string): Promise<string> {
  let dir = path.dirname(target);
  while (!(await present(dir))) { const up = path.dirname(dir); if (up === dir) break; dir = up; }
  return realpath(dir);
}

/**
 * Which template files go into `rootDir` and which stay as they are because the path already exists
 * (a file, folder or link: never overwritten). One unsafe path refuses the whole template: absolute,
 * `..`, a dot segment, or a path that resolves (also through a linked folder) outside the folder.
 */
export async function planTemplateWrite(rootDir: string, files: Record<string, unknown>): Promise<TemplatePlan> {
  if (!path.isAbsolute(rootDir)) throw new TrackGameError('unsafe_path');
  const root = path.resolve(rootDir), realRoot = await realpath(root);
  if (!record(files)) throw new TrackGameError('invalid_template');
  const entries = Object.entries(files).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  if (!entries.length) throw new TrackGameError('invalid_template');
  if (entries.length > MAX_TRACK_FILES) throw new TrackGameError('too_many_files');
  for (const [rel, content] of entries) {
    if (!safeTemplatePath(rel) || !inside(root, path.resolve(root, ...rel.split('/')))) throw new TrackGameError('unsafe_path', rel);
    if (typeof content !== 'string' || content.includes('\0')) throw new TrackGameError('invalid_template', rel);
  }
  const plan: TemplatePlan = { root, realRoot, write: [], skip: [] };
  for (const [rel, content] of entries as [string, string][]) {
    const target = path.resolve(root, ...rel.split('/'));
    if (await present(target)) { plan.skip.push(rel); continue; }
    if (!inside(realRoot, await nearestRealAncestor(target))) throw new TrackGameError('unsafe_path', rel);
    plan.write.push({ path: rel, target, content });
  }
  return plan;
}

/** Writes an approved plan. A file that appeared since the plan is skipped (exclusive create), never replaced. */
export async function writeTemplatePlan(plan: TemplatePlan): Promise<{ written: string[]; skipped: string[] }> {
  const written: string[] = [], skipped = [...plan.skip];
  for (const file of plan.write) {
    await mkdir(path.dirname(file.target), { recursive: true });
    if (!inside(plan.realRoot, await realpath(path.dirname(file.target)))) throw new TrackGameError('unsafe_path', file.path);
    try { await writeFile(file.target, file.content, { encoding: 'utf8', flag: 'wx' }); written.push(file.path); }
    catch (error) { if ((error as NodeJS.ErrnoException)?.code === 'EEXIST') skipped.push(file.path); else throw error; }
  }
  return { written, skipped };
}

/** GET /v1/me/track/template (`track-template/1`). */
export function parseTemplate(v: unknown): { packId: string; files: Record<string, string> } {
  if (!record(v) || v.schema !== 'track-template/1' || !record(v.pack) || typeof v.pack.id !== 'string' || !record(v.files)) throw new TrackGameError('invalid_template');
  const files: Record<string, string> = {};
  for (const [rel, content] of Object.entries(v.files)) { if (typeof content !== 'string') throw new TrackGameError('invalid_template', rel); files[rel] = content; }
  return { packId: v.pack.id, files };
}

// ── Verified source and the demo package (REQ-STUDIO-TRACK-PACKAGE) ─────────────────────────────────

/**
 * Foundry's file order (foundry_tracks/verify.py package_files): conf.lua and main.lua when present, then
 * every other file by its relative POSIX path as a plain string compare.
 */
export function sourceOrder(paths: string[]): string[] {
  const head = ['conf.lua', 'main.lua'].filter(p => paths.includes(p));
  return [...head, ...paths.filter(p => !head.includes(p)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))];
}
/** Foundry's `verify.source_digest`: sha256 over (path UTF-8, NUL, content UTF-8, NUL) in `sourceOrder`. */
export function sourceDigest(files: Record<string, string>): string {
  const hash = createHash('sha256'), nul = Buffer.from([0]);
  for (const p of sourceOrder(Object.keys(files))) hash.update(Buffer.concat([Buffer.from(p, 'utf8'), nul, Buffer.from(files[p]!, 'utf8'), nul]));
  return 'sha256:' + hash.digest('hex');
}

export const DEMO_BUILD = '-- Written by the packager: this is the demo build.\nreturn {demo = true}\n';
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of data) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const DOS_TIME = 0, DOS_DATE = (0 << 9) | (1 << 5) | 1; // 1980-01-01 00:00:00

/**
 * The demo `.love`: a ZIP of the same files in `sourceOrder`, STORED (no compression), fixed DOS time
 * 1980-01-01 00:00, with game/build.lua (when present) replaced by Foundry's demo build. Same files, same bytes.
 */
export function demoLove(files: Record<string, string>): Buffer {
  const parts: Buffer[] = [], central: Buffer[] = [];
  let offset = 0;
  const paths = sourceOrder(Object.keys(files));
  for (const p of paths) {
    const name = Buffer.from(p, 'utf8'), data = Buffer.from(p === 'game/build.lua' ? DEMO_BUILD : files[p]!, 'utf8'), crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0, 6); local.writeUInt16LE(0, 8);
    local.writeUInt16LE(DOS_TIME, 10); local.writeUInt16LE(DOS_DATE, 12); local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(name.length, 26); local.writeUInt16LE(0, 28);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(0x0314, 4); entry.writeUInt16LE(20, 6); entry.writeUInt16LE(0, 8); entry.writeUInt16LE(0, 10);
    entry.writeUInt16LE(DOS_TIME, 12); entry.writeUInt16LE(DOS_DATE, 14); entry.writeUInt32LE(crc, 16); entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(data.length, 24); entry.writeUInt16LE(name.length, 28); entry.writeUInt32LE(0o100644 * 0x10000, 38); entry.writeUInt32LE(offset, 42);
    parts.push(local, name, data);
    central.push(entry, name);
    offset += local.length + name.length + data.length;
  }
  const directory = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(paths.length, 8); end.writeUInt16LE(paths.length, 10);
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}

/** Foundry's package name rule (foundry_tracks/package.py): lowercase [a-z0-9-], else `game`. */
export const demoBaseName = (folder: string) => (folder.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'game') + '-demo';
const demoPath = (base: string, n: number) => `dist/${base}${n > 1 ? `-${n}` : ''}.love`;

/** The first free `dist/<name>-demo.love`, `-2`, `-3`…; dist/ must be a real folder inside the game folder. */
export async function planDemoPackage(rootDir: string): Promise<string> {
  const root = path.resolve(rootDir), base = demoBaseName(path.basename(root));
  const dist = await lstat(path.join(root, 'dist')).catch(() => undefined);
  if (dist && !dist.isDirectory()) throw new TrackGameError('unsafe_path', 'dist');
  for (let n = 1; n <= 99; n++) if (!(await present(path.join(root, ...demoPath(base, n).split('/'))))) return demoPath(base, n);
  throw new TrackGameError('package_exists');
}

/** Writes the package at `rel` or, if that appeared meanwhile, the next free name. Never replaces a file. */
export async function writeDemoPackage(rootDir: string, rel: string, bytes: Uint8Array): Promise<string> {
  const root = path.resolve(rootDir), realRoot = await realpath(root), base = demoBaseName(path.basename(root));
  await mkdir(path.join(root, 'dist'), { recursive: true });
  if (!inside(realRoot, await realpath(path.join(root, 'dist')))) throw new TrackGameError('unsafe_path', 'dist');
  const first = Number(/-(\d+)\.love$/.exec(rel.slice(`dist/${base}`.length))?.[1] ?? 1);
  for (let n = first; n <= 99; n++) {
    try { await writeFile(path.join(root, ...demoPath(base, n).split('/')), bytes, { flag: 'wx' }); return demoPath(base, n); }
    catch (error) { if ((error as NodeJS.ErrnoException)?.code !== 'EEXIST') throw error; }
  }
  throw new TrackGameError('package_exists');
}

export type BuildStatus = 'queued' | 'leased' | 'passed' | 'failed';
export interface TrackBuild { id: string; status: BuildStatus; receipt: Record<string, unknown> | null }
const STATUSES: readonly BuildStatus[] = ['queued', 'leased', 'passed', 'failed'];
/** POST /v1/me/track/builds and GET /v1/me/track/builds/:id. The id is the Service's `tb_…`. */
export function parseBuild(v: unknown): TrackBuild {
  if (!record(v) || typeof v.id !== 'string' || !/^tb_[A-Za-z0-9]{1,64}$/.test(v.id) || !STATUSES.includes(v.status as BuildStatus)) throw new TrackGameError('invalid_build');
  return { id: v.id, status: v.status as BuildStatus, receipt: record(v.receipt) ? v.receipt : null };
}

export type BuildOutcome = { outcome: 'passed' | 'failed'; build: TrackBuild } | { outcome: 'timeout' | 'cancelled' };
/**
 * Reads the build every `intervalMs` until it passes or fails, the wait ends, or the person stops
 * waiting. Stopping only stops the wait: the build keeps running and its result card still comes.
 * Three failed reads in a row end the wait with the last error.
 */
export async function waitForBuild(o: {
  read(): Promise<unknown>; sleep(ms: number): Promise<void>; cancelled(): boolean; now(): number;
  progress?(status: BuildStatus): void; intervalMs?: number; timeoutMs?: number; maxFailures?: number;
}): Promise<BuildOutcome> {
  const interval = o.intervalMs ?? BUILD_POLL_MS, deadline = o.now() + (o.timeoutMs ?? BUILD_WAIT_MS), maxFailures = o.maxFailures ?? 3;
  let failures = 0;
  for (;;) {
    await o.sleep(interval);
    if (o.cancelled()) return { outcome: 'cancelled' };
    try {
      const build = parseBuild(await o.read());
      failures = 0;
      o.progress?.(build.status);
      if (build.status === 'passed' || build.status === 'failed') return { outcome: build.status, build };
    } catch (error) { if (++failures >= maxFailures) throw error; }
    if (o.cancelled()) return { outcome: 'cancelled' };
    if (o.now() >= deadline) return { outcome: 'timeout' };
  }
}

/** Korean product copy for a refusal code (Studio's own or the Service's), or undefined when unknown. */
/** What a refusal sentence may name: the track's thing and start label, and its file rule. Game words by default. */
export interface TrackMessageContext { thing?: string; start?: string; build?: string; required?: string[]; maxFiles?: number; maxBytes?: number }
/** Korean product copy for a refusal code (Studio's own or the Service's), or undefined when unknown. */
export function trackErrorMessage(code: string | undefined, ctx: TrackMessageContext = {}): string | undefined {
  const thing = ctx.thing ?? '게임', start = ctx.start ?? `${thing} 만들기 시작`, build = ctx.build ?? 'Foundry로 검증하기';
  const required = ctx.required ?? GAME_FILE_RULE.required, maxFiles = ctx.maxFiles ?? MAX_TRACK_FILES, kb = Math.floor((ctx.maxBytes ?? MAX_TRACK_SOURCE_BYTES) / 1024);
  switch (code) {
    case 'picks_incomplete': return '시작 화면의 질문 카드에서 고르기를 먼저 마쳐 주세요. 다 고른 뒤 다시 눌러 주세요.';
    case 'no_track': return '이 계정에는 열린 만들기 트랙이 없어요.';
    case 'unauthorized': case 'authentication_required': case 'http_401': return '시작 화면에서 계정으로 로그인한 뒤 다시 눌러 주세요.';
    case 'missing_game_files': return `이 폴더에 ${required.join(', ')} 파일이 있어야 보낼 수 있어요. 먼저 "${start}"으로 파일을 만들어 주세요.`;
    case 'too_many_files': return `한 번에 보낼 수 있는 ${thing} 파일은 ${maxFiles}개까지예요. 파일 수를 줄여 주세요.`;
    case 'source_too_large': case 'invalid_body': return `보낼 수 있는 ${thing} 파일은 모두 합쳐 ${kb}KB까지예요. 크기를 줄여 주세요.`;
    case 'invalid_file': return `${thing} 파일 중에 글자로 저장되지 않은 파일이 있어요. 그 파일을 고친 뒤 다시 보내 주세요.`;
    case 'invalid_file_path': return `Foundry가 받지 않는 파일 이름이 있어요. ${thing} 파일 이름을 확인해 주세요.`;
    case 'unsafe_path': case 'invalid_template': return `받은 ${thing} 틀에 이 폴더 밖이나 숨김 폴더를 가리키는 경로가 있어서 아무 파일도 만들지 않았어요.`;
    case 'invalid_rule': return '이 트랙이 받는 파일 규칙을 읽지 못해서 아무것도 보내지 않았어요. Studio를 업데이트한 뒤 다시 시도해 주세요.';
    case 'folder_too_large': return `이 폴더에는 파일이 너무 많아요. ${thing} 파일만 있는 폴더를 열고 다시 시도해 주세요.`;
    case 'invalid_build': return 'Foundry 검증 상태를 읽지 못했어요. 결과는 시작 화면의 질문 카드로 와요.';
    case 'build_limit': return '24시간 동안 보낼 수 있는 검증 횟수를 다 썼어요. 나중에 다시 보내 주세요.';
    case 'rate_limited': return '요청이 너무 잦아요. 잠시 뒤에 다시 시도해 주세요.';
    case 'package_exists': return 'dist/ 폴더에 같은 이름의 데모 파일이 너무 많아요. 오래된 파일을 정리한 뒤 다시 만들어 주세요.';
    case 'no_passed_build': return `아직 Foundry 검증을 통과한 빌드가 없어요. 먼저 "${build}"를 해 주세요.`;
    case 'no_package': return '이 트랙에는 데모 패키지가 없어요.';
    case 'builds_not_ready': case 'tracks_unavailable': return 'Foundry 검증을 지금은 쓸 수 없어요. 잠시 뒤에 다시 시도해 주세요.';
    default: return undefined;
  }
}
