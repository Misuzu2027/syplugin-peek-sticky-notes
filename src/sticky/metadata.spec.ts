import { describe, expect, it, vi } from "vitest";
import { get } from "svelte/store";
import { stickyIcon } from "./icon-value";
import { formatStickyLocation, formatStickyTime } from "./metadata";
import { StickyTagIcons } from "./tag-icons";

describe("sticky document appearance", () => {
    it.each([
        ["/Note", "Note", "Work"],
        ["/Note/Drafts/Note", "Note", "Work / Note / Drafts"],
        ["/Projects/Design/Review", "Design/Review", "Work / Projects"],
        ["/Design/Review", "Design/Review", "Work"],
        ["/", "Notebook document", "Work"],
    ])("shows only the notebook and parent location for %s", (hpath, title, expected) => {
        expect(formatStickyLocation({ notebookName: "Work", hpath, title })).toBe(expected);
    });

    it("decodes document emoji and renders local icons as image paths", () => {
        expect(stickyIcon("1f469-200d-1f4bb")).toEqual({ text: "👩‍💻" });
        expect(stickyIcon("group/图 标.png")).toEqual({ src: "/emojis/group/%E5%9B%BE%20%E6%A0%87.png" });
        expect(stickyIcon("/assets/sticky.svg")).toEqual({ src: "/assets/sticky.svg" });
        expect(stickyIcon("javascript:bad.svg")).toBeUndefined();
        expect(stickyIcon("assets/../bad.svg")).toBeUndefined();
    });

    it("only omits the current year in compact metadata", () => {
        const now = new Date(2026, 0, 1);
        expect(formatStickyTime("20261118180500", now)).toBe("11-18 18:05");
        expect(formatStickyTime("20251118180500", now)).toBe("2025-11-18 18:05");
        expect(formatStickyTime("20261118180500", null)).toBe("2026-11-18 18:05");
    });

    it("persists separate tag paths through overlapping writes and reloads", async () => {
        let written: Record<string, string> = {};
        const plugin = { name: "notes", data: {}, loadData: vi.fn(async () => written),
            saveData: vi.fn(async (_file: string, next: Record<string, string>) => { written = next; }) };
        const first = new StickyTagIcons(plugin);
        await Promise.all([first.set("Work/Ideas", "1f4a1"), first.set("Personal/Ideas", "1f4da")]);
        const second = new StickyTagIcons(plugin);
        await second.load();
        expect([...get(second)]).toEqual([["Work/Ideas", "1f4a1"], ["Personal/Ideas", "1f4da"]]);
        await second.set("Work/Ideas", "");
        expect([...get(second)]).toEqual([["Personal/Ideas", "1f4da"]]);
    });
});
