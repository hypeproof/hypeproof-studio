// The start page Studio puts into a new work folder, and whether a folder still holds nothing but that page.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { appToneOf, TONE_LABELS } from './chatPanelHelpers.ts';
import type { ResolvedProfile } from './protocol';

// Per-tone background for the throwaway starter index.html. The title/subtitle
// come from the single source of truth (TONE_LABELS.aboutTitle/aboutSubtitle),
// so game / search-webapp / website each get copy matching their chat panel.
const STARTER_BG: Record<string, string> = {
  game: "#1b1b2a",
  search: "#0b1f2a",
  site: "#0f172a",
};

/**
 * The placeholder index.html seeded into a fresh workspace. Uses the cohort's
 * tone (appToneOf) so a website cohort never sees a "🎮 게임" starter (#422).
 * It's a throwaway — the coach overwrites it on the first build.
 */
export function starterIndexHtml(profile?: ResolvedProfile | null): string {
  const tone = appToneOf(profile ?? undefined);
  const { aboutTitle, aboutSubtitle } = TONE_LABELS[tone];
  const bg = STARTER_BG[tone] ?? STARTER_BG.game;
  return `<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8" />
  <title>${aboutTitle}</title>
  <style>
    body { margin:0; height:100vh; display:flex; align-items:center;
           justify-content:center; background:${bg}; color:#fff;
           font-family:-apple-system,sans-serif; text-align:center; }
  </style>
</head>
<body>
  <div>
    <h1>${aboutTitle}</h1>
    <p>${aboutSubtitle}</p>
  </div>
</body>
</html>
`;
}

/** What the system itself puts into a folder: a folder with only these is empty. Any other hidden file is somebody's. */
const OS_FILES: ReadonlySet<string> = new Set(['.DS_Store', '.localized', 'Thumbs.db', 'desktop.ini']);
/**
 * REQ-STUDIO-CLASS-SHARED-COMPUTER — true when nobody's work is in the folder: it is empty, or holds only the start
 * page of this class, byte for byte. A folder that cannot be read counts as work.
 */
export function holdsNoWork(folder: string, profile: ResolvedProfile): boolean {
  try {
    return fs.readdirSync(folder, { withFileTypes: true }).every(e => {
      if (OS_FILES.has(e.name)) return true;
      if (e.name !== 'index.html' || !e.isFile()) return false;
      const start = Buffer.from(starterIndexHtml(profile)), file = path.join(folder, e.name);
      return fs.statSync(file).size === start.length && fs.readFileSync(file).equals(start);
    });
  } catch { return false; }
}
