/** Convert untrusted assistant Markdown into a small, renderable text-only structure. */
export type MappingAnswerSpan = { kind: 'text' | 'strong' | 'code'; text: string };
export type MappingAnswerBlock = {
  kind: 'paragraph' | 'list' | 'heading';
  lines: MappingAnswerSpan[][];
};

/** Handles inline bold and code without interpreting links or raw HTML. */
export function parseMappingAnswerInline(input: string): MappingAnswerSpan[] {
  const spans: MappingAnswerSpan[] = [];
  const tokens = /(`[^`\n]+`|\*\*[^*\n]+\*\*)/g;
  let position = 0;
  for (const match of input.matchAll(tokens)) {
    const index = match.index ?? 0;
    if (index > position) spans.push({ kind: 'text', text: input.slice(position, index) });
    const token = match[0];
    spans.push({
      kind: token.startsWith('`') ? 'code' : 'strong',
      text: token.startsWith('`') ? token.slice(1, -1) : token.slice(2, -2),
    });
    position = index + token.length;
  }
  if (position < input.length) spans.push({ kind: 'text', text: input.slice(position) });
  return spans;
}

/** Preserve paragraphs, numbered/bulleted lists and headings with no HTML rendering. */
export function parseMappingAnswer(input: string): MappingAnswerBlock[] {
  const blocks: MappingAnswerBlock[] = [];
  let active: MappingAnswerBlock | null = null;
  const flush = () => {
    if (active?.lines.length) blocks.push(active);
    active = null;
  };
  for (const line of input.replace(/\r\n?/g, '\n').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) { flush(); continue; }
    const listItem = /^\s*(?:[-*]|\d+\.)\s+(.+)$/.exec(line);
    const heading = /^#{1,6}\s+(.+)$/.exec(trimmed);
    const kind: MappingAnswerBlock['kind'] = listItem ? 'list' : heading ? 'heading' : 'paragraph';
    if (!active || active.kind !== kind || kind === 'heading') {
      flush();
      active = { kind, lines: [] };
    }
    active.lines.push(parseMappingAnswerInline(listItem?.[1] ?? heading?.[1] ?? trimmed));
  }
  flush();
  return blocks;
}
