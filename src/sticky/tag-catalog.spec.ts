import { describe, expect, it } from "vitest";
import { createTagTree, filterTagTree, normalizeTagEntry, parseTagEntries, tagAncestorsToExpand, tagTreeLabels } from "./tag-catalog";

describe("workspace tag catalog", () => {
    it("uses full paths, retains native ordering and decodes HTML exactly once", () => {
        const tree = createTagTree([
            { label: "R&amp;D", name: "R&amp;D", count: 3, children: [{ label: "R&amp;D/&amp;lt; &#34;Plan&#34;" }] },
            { label: "Other" },
        ]);
        expect(tree).toMatchObject([
            { label: "R&D", name: "R&D", count: 3, children: [{ label: 'R&D/&lt; "Plan"', name: '&lt; "Plan"', selectable: true }] },
            { label: "Other" },
        ]);
    });

    it("keeps non-assignable native branches while excluding their labels from selectable candidates", () => {
        const tree = createTagTree([{ label: "A,B", children: [{ label: "A,B/Sub" }] }, { label: "Assignable" }]);
        expect(tree[0].selectable).toBe(false);
        expect(tree[0].children).toHaveLength(1);
        expect(tagTreeLabels(tree)).toEqual(new Set(["Assignable"]));
    });

    it("matches whitespace tokens against the full path and expands only the ancestors of direct hits", () => {
        const tree = createTagTree([{ label: "Projects", children: [
            { label: "Projects/2026", children: [{ label: "Projects/2026/设计" }, { label: "Projects/2026/回顾" }] },
            { label: "Projects/Archive" },
        ] }]);
        const filtered = filterTagTree(tree, "PROJECTS\t  设计");
        expect([...tagTreeLabels(filtered)]).toEqual(["Projects", "Projects/2026", "Projects/2026/设计"]);
        expect(tagAncestorsToExpand(filtered, "PROJECTS   设计")).toEqual(new Set(["Projects", "Projects/2026"]));
        expect(filterTagTree(tree, "2026")[0].children).toEqual([tree[0].children[0]]);
        expect(tagAncestorsToExpand(filterTagTree(tree, "2026"), "2026")).toEqual(new Set(["Projects"]));
        expect(filterTagTree(tree, "")).toBe(tree);
    });

    it("normalizes wrapped tags, preserves spaces and deduplicates pasted names", () => {
        expect(normalizeTagEntry(" ＃##Parent/Sub tag#＃ ")).toBe("Parent/Sub tag");
        expect(normalizeTagEntry("A,B")).toBe("");
        expect(normalizeTagEntry("Tab\tinside")).toBe("");
        expect(parseTagEntries("#Work#, 研发/设计，Other tag\r\n＃Work＃\n, ")).toEqual(["Work", "研发/设计", "Other tag"]);
    });
});
