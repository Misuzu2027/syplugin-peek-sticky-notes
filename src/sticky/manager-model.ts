import type { StickyNote } from "./model";

export { highlightText, searchExcerpt, searchWords, type HighlightPart } from "@/utils/text-search";

export const STICKY_SORTS = ["created-desc", "created-asc", "updated-desc", "updated-asc", "title-asc", "title-desc"] as const;
export type StickySort = typeof STICKY_SORTS[number];

/** Never mutate query data: existing card identities survive sorting and refresh. */
export function sortNotes(notes: readonly StickyNote[], order: StickySort = "created-desc", { starredFirst = false } = {}): StickyNote[] {
    return [...notes].sort((a, b) => {
        if (starredFirst && Boolean(a.managerPinned) !== Boolean(b.managerPinned)) return a.managerPinned ? -1 : 1;
        let comparison: number;
        if (order === "created-asc") comparison = a.id.localeCompare(b.id);
        else if (order === "created-desc") comparison = b.id.localeCompare(a.id);
        else if (order === "updated-asc") comparison = a.updated.localeCompare(b.updated);
        else if (order === "updated-desc") comparison = b.updated.localeCompare(a.updated);
        else {
            comparison = a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: "base" });
            if (order === "title-desc") comparison = -comparison;
        }
        return comparison || a.id.localeCompare(b.id);
    });
}
