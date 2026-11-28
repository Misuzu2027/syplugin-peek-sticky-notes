export type TagMode = "or" | "and";
export interface TagToken { start: number; end: number; query: string }

/** Match the combined-search interaction: a hash starts at a word boundary. */
export function inlineTagToken(value: string, caret = value.length, selectionEnd = caret): TagToken | null {
    if (caret !== selectionEnd) return null;
    const end = Math.max(0, Math.min(value.length, caret));
    for (let index = end - 1; index >= 0; index--) {
        const char = value[index];
        if (/\s/.test(char)) return null;
        if (char === "#" || char === "＃") {
            if (index && !/\s/.test(value[index - 1])) return null;
            return { start: index, end, query: value.slice(index + 1, end) };
        }
    }
    return null;
}

export function suggestTags(tags: readonly string[], query: string, selected: readonly string[] = [], limit = 50): string[] {
    const word = query.trim().toLocaleLowerCase();
    const rank = (tag: string) => {
        const full = tag.toLocaleLowerCase(), name = full.split("/").pop() ?? full;
        return name.startsWith(word) ? 4 : full.startsWith(word) ? 3 : name.includes(word) ? 2 : full.includes(word) ? 1 : 0;
    };
    return [...new Set(tags)].filter((tag) => !selected.includes(tag) && (!word || rank(tag)))
        .sort((a, b) => rank(b) - rank(a) || a.localeCompare(b)).slice(0, limit);
}

export function matchesTags(tags: readonly string[], selected: readonly string[] = [], mode: TagMode = "or"): boolean {
    return !selected.length || (mode === "and" ? selected.every((tag) => tags.includes(tag)) : selected.some((tag) => tags.includes(tag)));
}
