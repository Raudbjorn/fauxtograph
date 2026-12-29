/**
 * Flat OpenDocument Text (.fodt) template & bookmark-preserving blank engine.
 *
 * Each {{KEY}} placeholder is converted into a named OpenDocument bookmark
 * (`blank_KEY`). LibreOffice / Collabora Online preserve bookmarks across
 * free-form edits, allowing form fields and word-processor text to stay
 * synchronized without clobbering manual edits or formatting.
 */

const PLACEHOLDER_RE = /\{\{([A-Z0-9_]+)\}\}/g;
const BOOKMARK_NAME_RE = /text:name="blank_([A-Z0-9_]+)"/g;

const XML_ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;",
};
const TEXT_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

/** Escapes text for XML content, stripping control chars disallowed in XML 1.0. */
export const xmlText = (text: string): string =>
  text
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replace(/[&<>"']/g, (ch) => XML_ENTITIES[ch]);

const plainText = (xml: string): string =>
  xml
    .replace(/<office:annotation\b[\s\S]*?<\/office:annotation>/g, "")
    .replace(/<text:s(?: text:c="(\d+)")?\/>/g, (_tag, count?: string) =>
      " ".repeat(Math.min(Number(count ?? 1), 100))
    )
    .replace(/<text:(?:tab|line-break)\b[^>]*\/>|<\/text:p>/g, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/&#(x?)([0-9a-f]+);/gi, (_entity, hex: string, code: string) =>
      String.fromCodePoint(parseInt(code, hex ? 16 : 10))
    )
    .replace(/&(amp|lt|gt|quot|apos);/g, (_entity, name: string) => TEXT_ENTITIES[name]);

const bookmarkAttr = (key: string) => `text:name="blank_${key}"`;
const bookmarkStart = (key: string) => `<text:bookmark-start ${bookmarkAttr(key)}/>`;
const bookmarkEnd = (key: string) => `<text:bookmark-end ${bookmarkAttr(key)}/>`;

/** Discovers every unique {{KEY}} placeholder present in a template, in order of appearance. */
export function extractPlaceholders(template: string): string[] {
  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const match of template.matchAll(PLACEHOLDER_RE)) {
    const key = match[1];
    if (!seen.has(key)) {
      seen.add(key);
      ordered.push(key);
    }
  }
  return ordered;
}

/** Discovers every unique `blank_KEY` bookmark name present in a document. */
export function extractBookmarkKeys(document: string): string[] {
  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const match of document.matchAll(BOOKMARK_NAME_RE)) {
    const key = match[1];
    if (!seen.has(key)) {
      seen.add(key);
      ordered.push(key);
    }
  }
  return ordered;
}

/** Finds all occurrences of a bookmark for `key` (supports repeated placeholders). */
function findBlankOccurrences(document: string, key: string) {
  const results: { from: number; to: number; inner: string }[] = [];
  const startRe = new RegExp(`<text:bookmark-start [^>]*?${bookmarkAttr(key)}[^>]*/>`, "g");
  const endRe = new RegExp(`<text:bookmark-end [^>]*?${bookmarkAttr(key)}[^>]*/>`, "g");

  let startMatch: RegExpExecArray | null;
  while ((startMatch = startRe.exec(document)) !== null) {
    const afterStart = startMatch.index + startMatch[0].length;
    endRe.lastIndex = afterStart;
    const endMatch = endRe.exec(document);
    if (endMatch) {
      results.push({
        from: startMatch.index,
        to: endMatch.index + endMatch[0].length,
        inner: document.slice(afterStart, endMatch.index),
      });
      startRe.lastIndex = endMatch.index + endMatch[0].length;
    }
  }

  // LibreOffice / Collabora collapse an empty bookmark pair into a self-closing <text:bookmark/>.
  const emptyRe = new RegExp(`<text:bookmark [^>]*?${bookmarkAttr(key)}[^>]*/>`, "g");
  let emptyMatch: RegExpExecArray | null;
  while ((emptyMatch = emptyRe.exec(document)) !== null) {
    results.push({
      from: emptyMatch.index,
      to: emptyMatch.index + emptyMatch[0].length,
      inner: "",
    });
  }

  return results.sort((a, b) => a.from - b.from);
}

/** Wraps text in the span style of preceding text in the same paragraph when empty. */
function styledLikePreceding(document: string, position: number, text: string): string {
  const paragraph = document.slice(
    Math.max(
      document.lastIndexOf("<text:p ", position),
      document.lastIndexOf("<text:p>", position),
      document.lastIndexOf("<text:h ", position),
      0
    ),
    position
  );
  const spans = paragraph.match(/<text:span\b[^>]*[^/]>/g) ?? [];
  const closed = paragraph.match(/<\/text:span>/g) ?? [];
  if (spans.length === 0 || spans.length > closed.length) return text;
  return `${spans[spans.length - 1]}${text}</text:span>`;
}

/** Rewrites every occurrence of `blank_<key>` while keeping surrounding markup intact. */
function writeBlank(document: string, key: string, value: string): string {
  const occurrences = findBlankOccurrences(document, key);
  if (occurrences.length === 0) return document;

  const text = xmlText(value);
  let out = document;
  // Apply from back to front so earlier indices remain valid.
  for (let i = occurrences.length - 1; i >= 0; i -= 1) {
    const blank = occurrences[i];
    let isWritten = false;
    let inner = blank.inner
      .replace(/<text:(?:s|tab|line-break)\b[^>]*\/>/g, "")
      .split(/(<[^>]*>)/)
      .map((part) => {
        if (part.startsWith("<")) return part;
        if (!part || isWritten) return "";
        isWritten = true;
        return text;
      })
      .join("");
    if (!isWritten && text) {
      inner += styledLikePreceding(out, blank.from, text);
    }
    out = out.slice(0, blank.from) + bookmarkStart(key) + inner + bookmarkEnd(key) + out.slice(blank.to);
  }
  return out;
}

/**
 * Generates an OpenDocument from a template by converting each `{{KEY}}` into a
 * named bookmark (with unique suffixes if a placeholder appears multiple times so
 * Collabora preserves every instance cleanly).
 */
export function fillTemplate(template: string, blanks: Record<string, string>): string {
  const counts = new Map<string, number>();
  return template.replace(PLACEHOLDER_RE, (placeholder, key: string) => {
    if (!(key in blanks)) return placeholder;
    const n = counts.get(key) ?? 0;
    counts.set(key, n + 1);
    // OpenDocument requires bookmark names to be unique within a document, so
    // repeated occurrences get `blank_KEY__2`, `blank_KEY__3`, etc.
    const bookmarkKey = n === 0 ? key : `${key}__${n + 1}`;
    return bookmarkStart(bookmarkKey) + xmlText(blanks[key] ?? "") + bookmarkEnd(bookmarkKey);
  });
}

/** Updates only the specified blanks across all their bookmark instances, leaving edits intact. */
export function updateBlanks(document: string, changes: Record<string, string>): string {
  const allBookmarkKeys = extractBookmarkKeys(document);
  let current = document;
  for (const [key, value] of Object.entries(changes)) {
    if (value === undefined) continue;
    // Update primary bookmark AND any repeated `__N` occurrences for the same logical key.
    const matching = allBookmarkKeys.filter((bk) => bk === key || bk.startsWith(`${key}__`));
    for (const bk of matching) {
      current = writeBlank(current, bk, value);
    }
  }
  return current;
}

/** Reads the current plain-text value of blanks from the document. */
export function readBlanks(document: string, keys?: string[]): Record<string, string> {
  const allBookmarkKeys = extractBookmarkKeys(document);
  const targetKeys =
    keys ??
    [...new Set(allBookmarkKeys.map((bk) => bk.replace(/__\d+$/, "")))];

  const result: Record<string, string> = {};
  for (const key of targetKeys) {
    const primary = findBlankOccurrences(document, key)[0];
    if (primary) {
      result[key] = plainText(primary.inner).trim();
      continue;
    }
    // Fall back to a repeated occurrence if the first copy was deleted.
    const fallbackKey = allBookmarkKeys.find((bk) => bk.startsWith(`${key}__`));
    if (fallbackKey) {
      const hit = findBlankOccurrences(document, fallbackKey)[0];
      if (hit) result[key] = plainText(hit.inner).trim();
    }
  }
  return result;
}

/** Lists expected logical keys whose bookmarks were deleted in the editor. */
export function findLostBlanks(document: string, expectedKeys: string[]): string[] {
  const present = readBlanks(document, expectedKeys);
  return expectedKeys.filter((key) => present[key] === undefined);
}

/** Sets or replaces the `<dc:title>` inside `<office:meta>`. */
export function withTitle(document: string, title: string): string {
  const cleaned = document.replace(/<dc:title>[^<]*<\/dc:title>/, "");
  if (cleaned.includes("<office:meta>")) {
    return cleaned.replace("<office:meta>", () => `<office:meta><dc:title>${xmlText(title)}</dc:title>`);
  }
  return cleaned;
}

/**
 * Appends a tall non-splittable blank paragraph at the end of `<office:text>` before PDF
 * rendering so visual signature stamps at the foot of the last page never collide with text.
 * Applied only at PDF export time so the browser editor never shows or removes it.
 */
export function withSignatureRoom(document: string, heightCm = 5.8): string {
  const style =
    '<style:style style:name="FauxtographSignatureRoom" style:family="paragraph">' +
    `<style:paragraph-properties fo:margin-top="0cm" fo:margin-bottom="0cm" fo:line-height="${heightCm}cm"/>` +
    "</style:style>";
  const at = document.lastIndexOf("</office:text>");
  if (at < 0) return document;
  const withPara =
    document.slice(0, at) +
    '<text:p text:style-name="FauxtographSignatureRoom"/>' +
    document.slice(at);
  if (withPara.includes("</office:automatic-styles>")) {
    return withPara.replace("</office:automatic-styles>", () => `${style}</office:automatic-styles>`);
  }
  return withPara;
}

/** Validates that a buffer contains a Flat OpenDocument Text XML document. */
export function isFodtDocument(contents: Buffer): boolean {
  const head = contents.subarray(0, 8192).toString("utf8");
  return (
    head.includes("<office:document") &&
    head.includes('office:mimetype="application/vnd.oasis.opendocument.text"')
  );
}

/** Humanizes a PLACEHOLDER_KEY into a readable form label (e.g. PARTY_A_NAME -> Party A Name). */
export function humanizeKey(key: string): string {
  return key
    .split("_")
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1).toLowerCase())
    .join(" ");
}
