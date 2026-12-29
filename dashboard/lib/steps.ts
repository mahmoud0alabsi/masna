// A manual step comes as one piece of text. For the card it is read as a title and what to do, with
// the `code` in it marked.

/** "Add the check: in the lint job…" is a title and a body; a text with no short lead-in is all title. */
export function stepParts(text: string): { title: string; body: string } {
  const m = /^([^`\n]{8,90}?)(?::\s+|\.\s+|\n+)([\s\S]+)$/.exec(text.trim());
  if (!m) return { title: text.trim(), body: '' };
  const body = m[2]!.trim();
  return { title: m[1]!.trim(), body: body.charAt(0).toUpperCase() + body.slice(1) };
}

/** The text in runs, those between backticks marked as code. A lone backtick stays as it is. */
export function codeRuns(text: string): { text: string; code: boolean }[] {
  return text
    .split(/(`[^`]+`)/)
    .filter(Boolean)
    .map((t) => (t.length > 2 && t.startsWith('`') && t.endsWith('`') ? { text: t.slice(1, -1), code: true } : { text: t, code: false }));
}
