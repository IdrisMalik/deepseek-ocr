import type { FileOcrResult } from '../services/api/types.js';

/** Compact byte size for file cards. */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

/** Semantic role labels observed in live rich-layout output. */
const REF_ROLES = 'text|title|sub_title|table|code|image|chart|chart_caption';
const REF_BOX_RE = new RegExp(
  `<[|｜]ref[|｜]>\\s*(?:${REF_ROLES})\\s*<[|｜]/ref[|｜]>\\s*` +
    `<[|｜]box[|｜]>\\s*\\[\\[[^\\]\\n]{0,200}\\]\\]\\s*<[|｜]/box[|｜]>[ \\t]*`,
  'g'
);
const REF_ROLE_RE = new RegExp(
  `<[|｜]ref[|｜]>\\s*(?:${REF_ROLES})\\s*<[|｜]/ref[|｜]>[ \\t]*`,
  'g'
);
const BOX_RE = /<[|｜]box[|｜]>\s*\[\[[^\]\n]{0,200}\]\]/g;
const TOKEN_RE = /<\/?[|｜][/A-Za-z][A-Za-z0-9_-]{0,31}[|｜]>/g;
const TABLE_TAGS = ['table', 'thead', 'tbody', 'tr', 'td', 'th'];
const TAG_NAMES = [
  ...TABLE_TAGS,
  'br',
  'p',
  'div',
  'span',
  'strong',
  'b',
  'em',
  'i',
  'u',
  'code',
  'pre',
  'ul',
  'ol',
  'li',
  'h[1-6]',
].join('|');
// A wrapped attribute is valid HTML. Match names and values instead of using
// a greedy anything-until-'>' expression that could erase recognized text.
const ATTRIBUTES = String.raw`(?:\s+[A-Za-z_:][\w:.-]*(?:\s*=\s*(?:"[^"<>]*"|'[^'<>]*'|[^\s"'=<>]+))?)*\s*`;
const HTML_TAG = String.raw`<(/?)(${TAG_NAMES})${ATTRIBUTES}/?>`;
const PAGE_MARKUP = new RegExp(
  String.raw`(<table${ATTRIBUTES}>[\s\S]*?</table\s*>)|${HTML_TAG}`,
  'gi'
);
const CELL_MARKUP = new RegExp(HTML_TAG, 'gi');
const HTML_ROW_RE = new RegExp(String.raw`<tr${ATTRIBUTES}>([\s\S]*?)</tr\s*>`, 'gi');
const HTML_CELL_RE = new RegExp(String.raw`<t[dh]${ATTRIBUTES}>([\s\S]*?)</t[dh]\s*>`, 'gi');
const LINE_BREAK_TAGS = /^(?:p|div|li|tr|h[1-6])$/;
const HTML_ENTITY_RE = /&(#x?[0-9a-f]+|[a-z]+);/gi;
const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function decodeHtmlEntities(value: string): string {
  return value.replace(HTML_ENTITY_RE, (match, code: string) => {
    const lower = code.toLowerCase();
    if (Object.hasOwn(NAMED_ENTITIES, lower)) return NAMED_ENTITIES[lower];
    const radix = lower.startsWith('#x') ? 16 : 10;
    const digits = lower.startsWith('#x') ? lower.slice(2) : lower.slice(1);
    const point = Number.parseInt(digits, radix);
    return Number.isInteger(point) && point >= 0 && point <= 0x10ffff
      ? String.fromCodePoint(point)
      : match;
  });
}

function cleanHtmlCell(value: string): string {
  const text = value.replace(CELL_MARKUP, ' ');
  return decodeHtmlEntities(text).replace(/\s+/g, ' ').trim();
}

/** Turn the simple HTML tables emitted by the model into readable Markdown rows. */
function htmlTableToText(table: string): string {
  const rows: string[][] = [];
  for (const row of table.matchAll(HTML_ROW_RE)) {
    const cells = Array.from(row[1].matchAll(HTML_CELL_RE), (cell) => cleanHtmlCell(cell[1]));
    if (cells.some((cell) => cell)) rows.push(cells);
  }
  if (rows.length === 0) return '';

  const columns = Math.max(...rows.map((row) => row.length));
  const lines = rows.map((row) => {
    const cells = row
      .map((cell) => cell.replace(/[\\|]/g, '\\$&'))
      .concat(Array<string>(columns - row.length).fill(''));
    return `| ${cells.join(' | ')} |`;
  });
  if (lines.length > 1) {
    lines.splice(1, 0, `| ${Array<string>(columns).fill('---').join(' | ')} |`);
  }
  return lines.join('\n');
}

/**
 * Normalize model layout markup into editable text.
 *
 * Live rich-layout pages use fullwidth `｜` (U+FF5C) tokens, prefixing content
 * with a semantic role and coordinate box, e.g.
 * `<｜ref｜>title<｜/ref｜><｜box｜>[[49,138,227,200]]<｜/box｜> Heading`. The
 * documented format uses ASCII `|` and can put recognized text directly inside
 * the ref span. Only known role labels are discarded with their box; anything
 * else between the tokens is kept as recognized text.
 */
export function cleanOcrText(raw: string, truncated = false): string {
  let text = raw;

  // Live output: role + coordinate box, then the recognized content.
  text = text.replace(REF_BOX_RE, '');
  // Known role without a box, e.g. markup cut off by a truncated response.
  text = text.replace(REF_ROLE_RE, '');
  // Remaining coordinate payloads and layout tags.
  text = text.replace(BOX_RE, '');
  text = text.replace(TOKEN_RE, '');

  // Handle table markup and literal text in one pass. Decoded cells are
  // output, never fed back through tag removal or entity decoding.
  const startsWithTable = /^\s*<table(?:[\s>])/i.test(text);
  const chunks: string[] = [];
  let offset = 0;
  for (const token of text.matchAll(PAGE_MARKUP)) {
    const [tag, table, closing, name] = token;
    chunks.push(decodeHtmlEntities(text.slice(offset, token.index)));
    if (table) {
      chunks.push(htmlTableToText(table));
    } else {
      const type = name.toLowerCase();
      chunks.push(type === 'br' || (closing && LINE_BREAK_TAGS.test(type)) ? '\n' : ' ');
    }
    offset = token.index + tag.length;
  }
  const tail = text.slice(offset);
  chunks.push(decodeHtmlEntities(tail));
  text = chunks.join('');
  // Ignore a trailing table-tag fragment only when the page is known to be
  // truncated and the fragment is the entire remaining output. Do not treat
  // comparisons or unrecognized text as a dropped tail.
  if (truncated && startsWithTable && text.trim() === tail.trim()) {
    const partialTag = /^<\/?([a-z]*)$/i.exec(tail.trim())?.[1].toLowerCase();
    if (partialTag !== undefined && TABLE_TAGS.some((tag) => tag.startsWith(partialTag))) {
      return '';
    }
  }

  // Word output uses private-use bullet glyphs; normalize them to Markdown.
  text = text.replace(/^[\uE000-\uF8FF\u2022][ \t]*(?:\n)?/gm, '- ');

  // Normalize line endings, trailing spaces and excessive blank lines.
  text = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return text;
}

export function resultToText(result: FileOcrResult | null): string {
  if (!result) return '';
  return result.pages
    .map((page) => cleanOcrText(page.text, page.finishReason === 'length'))
    .filter(Boolean)
    .join('\n\n');
}

export function hasTruncatedPages(results: FileOcrResult[]): boolean {
  return results.some((result) => result.pages.some((page) => page.finishReason === 'length'));
}

const wordSegmenter = new Intl.Segmenter(undefined, { granularity: 'word' });
const characterSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export function describeStats(text: string): string {
  let chars = 0;
  let words = 0;
  const graphemes = characterSegmenter.segment(text)[Symbol.iterator]();
  while (!graphemes.next().done) chars++;
  for (const segment of wordSegmenter.segment(text)) {
    if (segment.isWordLike) words++;
  }
  const lines = text.length === 0 ? 0 : text.split('\n').length;
  return `${countLabel(chars, 'character')} · ${countLabel(words, 'word')} · ${countLabel(lines, 'line')}`;
}

/** Localized count with a singular/plural noun, e.g. "1 word" vs "2 words". */
function countLabel(count: number, noun: string): string {
  return `${count.toLocaleString()} ${noun}${count === 1 ? '' : 's'}`;
}

export function toPlainTextExport(text: string): string {
  return `${text.trimEnd()}\n`;
}

export function toMarkdownExport(title: string, text: string): string {
  return `# ${title}\n\n${text.trimEnd()}\n`;
}

export function safeFileStem(name: string): string {
  const stem = name.replace(/\.[^.]+$/, '');
  const cleaned = stem.replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^-+|-+$/g, '');
  return cleaned || 'ocr-output';
}

export function downloadText(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
