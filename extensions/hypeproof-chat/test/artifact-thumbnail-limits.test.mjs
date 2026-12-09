// 내 작품 썸네일 읽기의 경계: 512KB 크기, 1024자 경로, 빈 파일, GIF 헤더, 잘못된 인자.
// Real temp folders; the host reader is called the way the drawer's thumbnail request calls it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readWorkspaceThumbnail, sniffImage, THUMBNAIL_MAX_BYTES, THUMBNAIL_PATH_MAX } from '../src/artifactThumbnail.ts';

const PNG_HEAD = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
const pngOfSize = (size) => Buffer.concat([PNG_HEAD, Buffer.alloc(size - PNG_HEAD.length)]);

const base = realpathSync(mkdtempSync(join(tmpdir(), 'hp-thumb-limits-')));
const root = join(base, 'work');
mkdirSync(root, { recursive: true });
test.after(() => rmSync(base, { recursive: true, force: true }));

test('test_tc_0382_png_at_exactly_max_bytes_is_data_uri_and_one_more_is_null', () => {
  assert.equal(THUMBNAIL_MAX_BYTES, 524288);
  writeFileSync(join(root, 'edge.png'), pngOfSize(524288));
  writeFileSync(join(root, 'over.png'), pngOfSize(524289));
  const uri = readWorkspaceThumbnail(root, 'edge.png');
  assert.ok(uri && uri.startsWith('data:image/png;base64,'));
  assert.equal(readWorkspaceThumbnail(root, 'over.png'), null);
});

test('test_tc_0383_path_of_1024_chars_reads_and_1025_chars_is_null', () => {
  assert.equal(THUMBNAIL_PATH_MAX, 1024);
  const dirs = 'd/'.repeat(509); // 1018 chars + "xx.png" = 1024
  const rel = `${dirs}xx.png`;
  assert.equal(rel.length, 1024);
  assert.equal(readWorkspaceThumbnail(root, rel), null); // length passes, file is missing
  mkdirSync(join(root, dirs), { recursive: true });
  writeFileSync(join(root, rel), PNG_HEAD);
  const uri = readWorkspaceThumbnail(root, rel);
  assert.ok(uri && uri.startsWith('data:image/png;base64,'));
  const long = `${dirs}xxx.png`;
  assert.equal(long.length, 1025);
  assert.doesNotThrow(() => readWorkspaceThumbnail(root, long));
  assert.equal(readWorkspaceThumbnail(root, long), null);
});

test('test_tc_0384_zero_byte_png_is_null', () => {
  writeFileSync(join(root, 'zero.png'), '');
  assert.equal(readWorkspaceThumbnail(root, 'zero.png'), null);
});

test('test_tc_0385_gif87a_and_gif89a_are_gif_and_gif88a_is_null', () => {
  const gif = (v) => Buffer.concat([Buffer.from(v, 'latin1'), Buffer.from([1, 0, 1, 0, 0, 0])]);
  assert.equal(sniffImage(gif('GIF87a')), 'image/gif');
  assert.equal(sniffImage(gif('GIF89a')), 'image/gif');
  assert.equal(sniffImage(gif('GIF88a')), null);
  writeFileSync(join(root, 'a87.gif'), gif('GIF87a'));
  writeFileSync(join(root, 'a89.gif'), gif('GIF89a'));
  writeFileSync(join(root, 'a88.gif'), gif('GIF88a'));
  assert.ok(readWorkspaceThumbnail(root, 'a87.gif').startsWith('data:image/gif;base64,'));
  assert.ok(readWorkspaceThumbnail(root, 'a89.gif').startsWith('data:image/gif;base64,'));
  assert.equal(readWorkspaceThumbnail(root, 'a88.gif'), null);
});

test('test_tc_0386_undefined_root_or_non_string_path_is_null_without_throwing', () => {
  writeFileSync(join(root, 'a.png'), PNG_HEAD);
  assert.equal(readWorkspaceThumbnail(undefined, 'a.png'), null);
  assert.equal(readWorkspaceThumbnail(root, 123), null);
  assert.equal(readWorkspaceThumbnail(root, null), null);
});
