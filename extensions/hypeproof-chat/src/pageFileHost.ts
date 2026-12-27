// REQ-STUDIO-PAGE-FILE — the host side of "내가 만든 화면 파일로 저장". A press reads the page from the work folder, makes
// one file of it (pageFile.ts), looks for real keys and opens the computer's own save window with a free name on the
// desktop. The window is the learner's or the teacher's consent to the place (a desktop in OneDrive, a USB stick).
// Local only: no network, no Service, no token, no record. An existing file is never replaced, whatever the window says.

import * as vscode from "vscode";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { numbered, pageFileName, singlePage, type PageFolder } from "./pageFile.ts";
import { PAGE_FILE_BUSY, PAGE_FILE_COPY, pageFileFailed, pageFileKey, pageFileAsk, pageFileSaved, type PageFileAction, type PageFileView } from "./pageFileView.ts";
import { readFileInFolder } from "./pageCardHost.ts";
import { carriesServiceKey } from "./workExport.ts";

const FILES_MAX = 3000, DEPTH_MAX = 6;
/** The work folder as a page may use it: no hidden or package folders, no links; every read passes the page card's checks. */
export function workFolder(root: string): PageFolder {
  const visible = (rel: string) => !rel.split("/").some((part) => part.startsWith(".") || part === "node_modules");
  return {
    read(rel) {
      const file = visible(rel) ? readFileInFolder(root, rel, { exactRoot: true }) : null;
      return file?.ok ? file.bytes : null;
    },
    files() {
      const out: string[] = [], walk = (dir: string, depth: number) => {
        let entries: fs.Dirent[] = [];
        try { entries = fs.readdirSync(path.join(root, dir), { withFileTypes: true }); } catch { /* a folder that cannot be listed holds nothing for us */ }
        for (const e of entries) {
          const rel = dir ? `${dir}/${e.name}` : e.name;
          if (out.length >= FILES_MAX || !visible(rel)) continue;
          if (e.isFile()) out.push(rel);
          else if (e.isDirectory() && depth < DEPTH_MAX) walk(rel, depth + 1);
        }
      };
      walk("", 0);
      return out;
    },
  };
}

/** Where this computer keeps its desktop, the likeliest first: on Windows it often lies in OneDrive. */
export function desktops(home = os.homedir(), env: NodeJS.ProcessEnv = process.env): string[] {
  const drives = [env.OneDrive, env.OneDriveConsumer, env.OneDriveCommercial].filter((d): d is string => !!d);
  return [...drives.flatMap((d) => [path.join(d, "바탕 화면"), path.join(d, "Desktop")]), path.join(home, "Desktop")]
    .filter((d) => { try { return fs.statSync(d).isDirectory(); } catch { return false; } });
}

/** Writes a new file; a taken name gets a number. Never replaces, never follows a link that stands there. */
export async function writeNew(dir: string, name: string, data: string): Promise<string> {
  for (let n = 1; n <= 200; n++) {
    const target = path.join(dir, numbered(name, n));
    let handle: fs.promises.FileHandle;
    try { handle = await fs.promises.open(target, "wx"); } catch (e) { if ((e as NodeJS.ErrnoException).code === "EEXIST") continue; throw e; }
    try { await handle.writeFile(data, "utf8"); await handle.close(); return target; }
    catch (e) { await handle.close().catch(() => undefined); await fs.promises.unlink(target).catch(() => undefined); throw e; }
  }
  throw new Error("page_file_name_taken");
}

export interface PageFileDeps {
  /** The page of this card row, read by the page card's own rule; null when it is not the learner's page any more. */
  page(turnId: string, rel: string): { root: string; rel: string; html: string } | null;
  /** The coach is writing: the page may be half finished. */
  busy(): boolean;
  /** Activity and task; an answer belongs to the one it was asked in. */
  scope(): string;
  /** What Studio itself holds and no file may carry; `person`: the seat code and the names Studio knows, never in a file name. */
  held(): Promise<{ secrets: string[]; person: string[] }>;
  /** A class seat: there is somebody to tell. */
  inClass(): boolean;
  post(view: PageFileView | null, saving: boolean): void;
}

export class PageFileSaver {
  private deps: PageFileDeps;
  private shown: { view: PageFileView; scope: string; file?: string; press?: [string, string] } | null = null;
  private saving = false;
  private count = 0;
  constructor(deps: PageFileDeps) { this.deps = deps; }

  /** Sends the state again (the chat view was built anew). */
  repost(): void { this.deps.post(this.shown?.scope === this.deps.scope() ? this.shown.view : null, this.saving); }
  /** A new message, another page: the answer has been read. `kind`: only an answer of this kind. */
  clear(kind?: PageFileView["kind"]): void {
    if (!this.shown || (kind && this.shown.view.kind !== kind)) return;
    this.shown = null;
    this.repost();
  }
  private show(words: Omit<PageFileView, "id">, more: { file?: string; press?: [string, string] } = {}): void {
    this.shown = { view: { id: `page-file-${++this.count}`, ...words }, scope: this.deps.scope(), ...more };
    this.repost();
  }

  async press(id: string, action: PageFileAction): Promise<void> {
    const shown = this.shown;
    if (!shown || shown.view.id !== id || shown.scope !== this.deps.scope() || !shown.view.actions.some((a) => a.action === action)) return;
    if (action === "stop") this.clear();
    else if (action === "show") await vscode.commands.executeCommand("revealFileInOS", vscode.Uri.file(shown.file!));
    else await this.save(...shown.press!, true);
  }

  /** `anyway`: the learner has read what stays behind. */
  async save(turnId: string, rel: string, anyway = false): Promise<void> {
    if (this.saving) return;
    if (this.deps.busy()) return this.show(PAGE_FILE_BUSY);
    this.saving = true;
    const scope = this.deps.scope();
    try {
      const page = this.deps.page(turnId, rel);
      if (!page) return this.show(pageFileFailed(this.deps.inClass()));
      const single = singlePage(page, workFolder(page.root)), { secrets, person } = await this.deps.held();
      if (scope !== this.deps.scope()) return;
      if (single.sources.some((bytes) => carriesServiceKey(bytes, secrets))) return this.show(pageFileKey(this.deps.inClass()));
      if (single.leftOut.length && !anyway) {
        const names = [...new Set([...single.leftOut].sort((a, b) => Number(b.code) - Number(a.code)).map((f) => f.name))];
        return this.show(pageFileAsk(names, single.leftOut.some((f) => f.code), this.deps.inClass()), { press: [turnId, rel] });
      }
      this.shown = null;
      this.repost();
      const known = desktops(), dir = known[0] ?? os.homedir(), name = pageFileName(page.html, person);
      let n = 1;
      while (n < 200 && fs.existsSync(path.join(dir, numbered(name, n)))) n++;
      const picked = await vscode.window.showSaveDialog({
        defaultUri: vscode.Uri.file(path.join(dir, numbered(name, n))), title: PAGE_FILE_COPY.windowTitle, saveLabel: PAGE_FILE_COPY.windowSave,
        filters: { [PAGE_FILE_COPY.windowType]: ["html"] },
      });
      if (!picked) return; // closed without saving: nothing appears
      if (picked.scheme !== "file") return this.show(pageFileFailed(this.deps.inClass()));
      const chosen = path.basename(picked.fsPath), folder = path.dirname(picked.fsPath);
      const file = await writeNew(folder, /\.html?$/i.test(chosen) ? chosen : `${chosen}.html`, single.html);
      const same = (a: string, b: string) => { try { return fs.realpathSync(a) === fs.realpathSync(b); } catch { return a === b; } };
      this.show(pageFileSaved(known.some((d) => same(d, folder)) ? null : (path.basename(folder) || folder).replace(/\p{C}/gu, ""), path.basename(file), single.online, single.keeps), { file });
    } catch {
      this.show(pageFileFailed(this.deps.inClass()));
    } finally {
      this.saving = false;
      this.repost();
    }
  }
}
