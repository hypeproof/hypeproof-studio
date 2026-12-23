/** Replace or insert one auto-generated callout prompt without touching unrelated draft text. */
export function replaceCalloutPrompt(draft: string, previous: string | undefined, next: string): string {
  const trimmed = draft.trim();
  if (previous && trimmed.includes(previous)) return trimmed.replace(previous, next).trim();
  if (!next) return trimmed;
  return trimmed ? `${trimmed}\n\n${next}` : next;
}

export function removeCalloutPrompt(draft: string, previous: string | undefined): string {
  if (!previous) return draft;
  return draft.replace(previous, "").replace(/\n{3,}/g, "\n\n").trim();
}
