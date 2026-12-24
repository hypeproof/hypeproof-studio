/**
 * REQ-STUDIO-BOLD-KOREAN: bold text that Markdown leaves as raw stars. CommonMark ends `**` only when what follows is a space
 * or a mark, if the bold text itself ends in a mark. Korean puts its particle directly there (`**"눌러!"**라는`, `**100%**가`),
 * so a learner read the stars. This pairs the `**` that the parser left over in the text of one block, and only where Hangul
 * stands directly at the stars: `f(**kwargs)과 g(**opts)` is no bold text. Everything the parser understood stays as it is.
 */
type Node = { type: string; value?: string; children?: Node[]; position?: { start?: { offset?: number }; end?: { offset?: number } } };
const STARS = '**';

/** The next `**` in `text` from `from` on that is exactly two stars, or -1. */
function starsAt(text: string, from: number): number {
  for (let i = text.indexOf(STARS, from); i >= 0; i = text.indexOf(STARS, i)) {
    let end = i; while (text[end] === '*') end++;
    if (end - i === 2) return i;
    i = end;
  }
  return -1;
}
const filled = (c: string | undefined) => c !== undefined && !/\s/.test(c);
const hangul = (c: string | undefined) => c !== undefined && /[가-힣ㄱ-ㅣ]/.test(c);

/** The first closing `**` with the nearest opening one before it, Hangul before the one or after the other, as [open child, place, close child, place]. */
function pairIn(children: Node[], usable: (n: Node) => boolean): [number, number, number, number] | null {
  let open: [number, number] | null = null;
  for (let i = 0; i < children.length; i++) {
    if (!usable(children[i])) continue;
    const text = children[i].value!;
    for (let at = starsAt(text, 0); at >= 0; at = starsAt(text, at + 2)) {
      const ends = at > 0 ? filled(text[at - 1]) && !'([{'.includes(text[at - 1]) : open !== null && i > open[0];
      if (open && ends && (hangul(text[at + 2]) || hangul(children[open[0]].value![open[1] - 1]))) return [...open, i, at];
      if (at + 2 < text.length ? filled(text[at + 2]) : i + 1 < children.length) open = [i, at];
    }
  }
  return null;
}

export function remarkKoreanStrong() {
  return (tree: unknown, file: unknown) => {
    const source = String((file as { value?: unknown } | undefined)?.value ?? '');
    // `\*\*` arrives as the same two characters: a text whose source has an escaped star is left alone.
    const usable = (n: Node) => {
      if (n.type !== 'text' || !n.value?.includes(STARS)) return false;
      const from = n.position?.start?.offset, to = n.position?.end?.offset;
      return from !== undefined && to !== undefined ? !source.slice(from, to).includes('\\*') : true;
    };
    const walk = (node: Node) => {
      if (!node.children) return;
      for (let pair = pairIn(node.children, usable); pair; pair = pairIn(node.children, usable)) {
        const [i, a, j, b] = pair, first = node.children[i], last = node.children[j];
        const text = (value: string, from: Node): Node[] => (value ? [{ ...from, value }] : []);
        const inside = i === j ? text(first.value!.slice(a + 2, b), first)
          : [...text(first.value!.slice(a + 2), first), ...node.children.slice(i + 1, j), ...text(last.value!.slice(0, b), last)];
        node.children.splice(i, j - i + 1, ...text(first.value!.slice(0, a), first), { type: 'strong', children: inside }, ...text(last.value!.slice(b + 2), last));
      }
      node.children.forEach(walk);
    };
    walk(tree as Node);
  };
}
