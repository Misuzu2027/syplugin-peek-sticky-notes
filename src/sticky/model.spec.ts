import { describe, expect, it } from "vitest";
import { filterNotes, normalizeTarget, normalizeWindowState, shouldRestore, stickyFontSize, visibleBounds, type StickyNote } from "./model";
import { normalizeDeviceSettings } from "@/settings";

describe("sticky model", () => {
    it("normalizes destination IDs and device preferences", () => {
        expect(normalizeTarget({ notebook: "bad", parentId: "20261117000000-aaaaaaa" })).toEqual({ notebook: "", parentId: "20261117000000-aaaaaaa" });
        const device = normalizeDeviceSettings({ stickyFontSize: 99, stickyColor: "invalid", stickyAlwaysOnTop: "yes", stickyRestore: "invalid" });
        expect(device.stickyFontSize).toBe(32); expect(device.stickyColor).toBe("theme");
        expect(device.stickyAlwaysOnTop).toBe(false); expect(device.stickyRestore).toBe("all");
        expect(stickyFontSize(null)).toBe(13); expect(stickyFontSize("wrong")).toBe(13); expect(stickyFontSize(8)).toBe(10);
    });
    it("restores only open notes and respects individual overrides", () => {
        const open = normalizeWindowState({ open: true });
        expect(shouldRestore(open, "all")).toBe(true);
        expect(shouldRestore(open, "pinned")).toBe(false);
        expect(shouldRestore({ ...open, pinned: true }, "pinned")).toBe(true);
        expect(shouldRestore({ ...open, restore: "always" }, "none")).toBe(true);
        expect(shouldRestore({ ...open, restore: "never" }, "all")).toBe(false);
        expect(shouldRestore({ ...open, open: false, restore: "always" }, "all")).toBe(false);
    });
    it("rejects invalid bounds and keeps windows within remaining displays", () => {
        expect(normalizeWindowState({ normalBounds: { x: NaN, y: 0, width: 300, height: 400 } }).normalBounds).toBeUndefined();
        expect(visibleBounds({ x: -3000, y: 100, width: 360, height: 420 }, [{ x: 0, y: 0, width: 1920, height: 1080 }]))
            .toEqual({ x: 0, y: 100, width: 360, height: 420 });
        expect(visibleBounds({ x: 900, y: 700, width: 360, height: 420 }, [{ x: 0, y: 0, width: 1000, height: 800 }]))
            .toEqual({ x: 640, y: 380, width: 360, height: 420 });
    });
    it("keeps a window spanning adjacent screens and fits it to the more visible screen when necessary", () => {
        const displays = [{ x: -1000, y: 0, width: 1000, height: 800 }, { x: 0, y: 0, width: 1000, height: 800 }];
        const spanning = { x: -30, y: 20, width: 360, height: 420 };
        expect(visibleBounds(spanning, displays)).toEqual(spanning);
        expect(visibleBounds({ ...spanning, y: 700 }, displays)).toEqual({ ...spanning, x: 0, y: 380 });
    });
    it("matches all words across title and body and excludes archived notes by default", () => {
        const note = { color: "theme" as const, fontSize: null, archived: false, hpath: "", summary: "Beta content", tags: [], isSticky: true };
        const notes = [{ ...note, id: "a", title: "Alpha", updated: "20260101" }, { ...note, id: "b", title: "ALPHA", updated: "20260102" },
            { ...note, id: "c", title: "Alpha", updated: "20260103", archived: true }];
        expect(filterNotes(notes, "alpha beta", "active").map((item) => item.id)).toEqual(["b", "a"]);
        expect(filterNotes(notes, "missing", "all")).toEqual([]);
        expect(filterNotes(notes, "", "archived").map((item) => item.id)).toEqual(["c"]);
    });
    it("searches document and body tags and combines exact selected tags with the archive scope", () => {
        const base = { title: "Note", summary: "Body", updated: "20261118", color: "theme" as const, fontSize: null,
            archived: false, hpath: "", tags: [], isSticky: true };
        const notes: StickyNote[] = [
            { ...base, id: "a", tags: ["Work", "Projects/设计"] },
            { ...base, id: "b", tags: ["Work"] },
            { ...base, id: "c", tags: ["Work", "Projects/设计"], archived: true },
            { ...base, id: "d" },
        ];
        expect(filterNotes(notes, "#work# 设计", "active").map((note) => note.id)).toEqual(["a"]);
        expect(filterNotes(notes, "", "all", ["Work", "Projects/设计"]).map((note) => note.id)).toEqual(["a", "c"]);
        expect(filterNotes(notes, "", "active", ["Work"]).map((note) => note.id)).toEqual(["a", "b"]);
        expect(filterNotes(notes, "", "all", ["Projects"])).toEqual([]);
        expect(filterNotes(notes, "", "active").map((note) => note.id)).toEqual(["a", "b", "d"]);
    });
});
