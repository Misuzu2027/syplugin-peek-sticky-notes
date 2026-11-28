export interface HighlightPart { text: string; match: boolean }
interface Range { start: number; end: number }
interface Grapheme { segment: string; index: number }

/** Search and highlighting share the same literal, whitespace-separated terms. */
export function searchWords(search: string): string[] {
    return [...new Set(search.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean))];
}

function graphemes(text: string): Grapheme[] {
    // Segmenter preserves combining marks and multi-code-point emoji when an
    // excerpt starts or ends in their vicinity. Older hosts retain code points.
    const Segmenter = (Intl as typeof Intl & {
        Segmenter?: new (locale?: string, options?: { granularity: string }) => {
            segment(value: string): Iterable<Grapheme>;
        };
    }).Segmenter;
    if (Segmenter) return [...new Segmenter(undefined, { granularity: "grapheme" }).segment(text)];
    let index = 0;
    return Array.from(text, (segment) => { const item = { segment, index }; index += segment.length; return item; });
}

function matches(text: string, words: readonly string[]): Range[] {
    if (!text || !words.length) return [];
    const lower = text.toLocaleLowerCase();
    // Lowercasing can expand a character (for example İ). Map the folded UTF-16
    // offsets back to the original text instead of slicing it at folded offsets.
    const starts: number[] = [], ends: number[] = [];
    let original = 0;
    for (const character of text) {
        const size = character.toLocaleLowerCase().length;
        for (let i = 0; i < size; i++) { starts.push(original); ends.push(original + character.length); }
        original += character.length;
    }
    const ranges: Range[] = [];
    for (const word of words) {
        for (let at = lower.indexOf(word); at !== -1; at = lower.indexOf(word, at + 1)) {
            ranges.push({ start: starts[at], end: ends[at + word.length - 1] });
        }
    }
    return ranges.sort((a, b) => a.start - b.start || b.end - a.end);
}

function mergeRanges(ranges: Range[]): Range[] {
    const merged: Range[] = [];
    for (const range of ranges) {
        const previous = merged[merged.length - 1];
        if (previous && range.start <= previous.end) previous.end = Math.max(previous.end, range.end);
        else merged.push({ ...range });
    }
    return merged;
}

function wholeGraphemes(text: string, ranges: Range[]): Range[] {
    if (!ranges.length) return [];
    const segments = graphemes(text);
    return ranges.map((range) => {
        const first = segments.find((item) => item.index + item.segment.length > range.start);
        const last = segments.find((item) => item.index + item.segment.length >= range.end);
        return { start: first?.index ?? range.start, end: last ? last.index + last.segment.length : range.end };
    });
}

/** Plain text fragments only; callers render text nodes and never inject HTML. */
export function highlightText(text: string, search: string): HighlightPart[] {
    const ranges = mergeRanges(wholeGraphemes(text, matches(text, searchWords(search))));
    const parts: HighlightPart[] = [];
    let at = 0;
    for (const range of ranges) {
        if (range.start > at) parts.push({ text: text.slice(at, range.start), match: false });
        parts.push({ text: text.slice(range.start, range.end), match: true });
        at = range.end;
    }
    if (at < text.length || !parts.length) parts.push({ text: text.slice(at), match: false });
    return parts;
}

/** Compact context for matches beyond the card's initial preview. */
export function searchExcerpt(text: string, search: string, length = 180): string {
    const segments = graphemes(text);
    const limit = Number.isFinite(length) ? Math.max(1, Math.floor(length)) : 180;
    if (segments.length <= limit) return text;
    const words = searchWords(search);
    // Retain context for distant terms too, within a readable preview budget.
    const firstMatches = words.map((word) => matches(text, [word])[0]).filter((range): range is Range => Boolean(range));
    const focus = firstMatches.slice(0, Math.max(1, Math.floor(limit / 24)));
    const budget = Math.max(1, Math.floor((limit - Math.max(0, focus.length - 1) * 3 - 2) / Math.max(1, focus.length)));
    const windows = focus.length ? focus.map((range) => {
        const first = segments.findIndex((item) => item.index + item.segment.length > range.start);
        const last = segments.findIndex((item) => item.index + item.segment.length >= range.end);
        const size = Math.max(budget, last - first + 1);
        // A card may clamp the preview to only a few lines. Keep the match near
        // the beginning even at the end of a document; do not fill unused tail
        // space by moving the start far back into unrelated preceding text.
        const before = Math.min(12, Math.max(0, Math.floor((size - (last - first + 1)) / 3)));
        const start = Math.max(0, first - before);
        return { start, end: Math.min(segments.length, start + size) };
    }) : [{ start: 0, end: Math.max(1, limit - 1) }];
    const merged = mergeRanges(windows.sort((a, b) => a.start - b.start));
    return merged.map((range, index) => {
        const prefix = index === 0 ? (range.start ? "…" : "") : " … ";
        const suffix = index === merged.length - 1 && range.end < segments.length ? "…" : "";
        return prefix + text.slice(segments[range.start].index, segments[range.end]?.index ?? text.length) + suffix;
    }).join("");
}
