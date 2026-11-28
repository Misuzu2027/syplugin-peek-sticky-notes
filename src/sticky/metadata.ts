import type { StickyNote } from "./model";

export function formatStickyLocation({ notebookName, title, hpath = "" }: Pick<StickyNote, "notebookName" | "title" | "hpath">): string {
    // A document title can contain a slash, so remove the whole final title when it matches.
    const leaf = `/${title}`;
    const parentEnd = hpath.endsWith(leaf) ? hpath.length - leaf.length : Math.max(0, hpath.lastIndexOf("/"));
    const parentPath = hpath.slice(0, parentEnd).replace(/^\//, "").replace(/\//g, " / ");
    return [notebookName, parentPath].filter(Boolean).join(" / ");
}

/** SiYuan indexes local document timestamps as YYYYMMDDHHmmss. */
export function formatStickyTime(value: string, now: Date | null = new Date()): string {
    const parts = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(?:\d{2})?$/.exec(value);
    if (!parts) return value;
    const [, year, month, day, hour, minute] = parts;
    const time = `${month}-${day} ${hour}:${minute}`;
    return Number(year) === now?.getFullYear() ? time : `${year}-${time}`;
}
