import { describe, expect, it } from "vitest";
import { sortNotes } from "./manager-model";
import type { StickyNote } from "./model";

const note = (id: string, title: string, updated: string): StickyNote => ({
    id, title, updated, summary: "Body", hpath: "/Notes", archived: false, color: "theme", fontSize: null, tags: [], isSticky: true,
});

describe("manager sort order", () => {
    const notes = [
        note("20261117000000-aaaaaaa", "Note 10", "20261118120000"),
        note("20261118000000-bbbbbbb", "Note 2", "20261118110000"),
        note("20261116000000-ccccccc", "ALPHA", "20261118120000"),
    ];
    it.each([
        ["created-desc", ["Note 2", "Note 10", "ALPHA"]],
        ["created-asc", ["ALPHA", "Note 10", "Note 2"]],
        ["updated-desc", ["ALPHA", "Note 10", "Note 2"]],
        ["updated-asc", ["Note 2", "ALPHA", "Note 10"]],
        ["title-asc", ["ALPHA", "Note 2", "Note 10"]],
        ["title-desc", ["Note 10", "Note 2", "ALPHA"]],
    ] as const)("sorts %s with deterministic ties", (order, expected) => {
        expect(sortNotes(notes, order).map((item) => item.title)).toEqual(expected);
    });
    it("defaults to stable creation order and preserves data and note identities", () => {
        const original = [...notes];
        const result = sortNotes(notes);
        expect(result).not.toBe(notes);
        expect(notes).toEqual(original);
        expect(result).toEqual([notes[1], notes[0], notes[2]]);
        expect(result[0]).toBe(notes[1]);
    });
    it("uses the selected sort within the starred and unstarred notes when putting stars first", () => {
        const starred = notes.map((item, index) => index === 1 ? item : { ...item, managerPinned: true });
        expect(sortNotes(starred, "created-desc", { starredFirst: true }).map((item) => item.title)).toEqual(["Note 10", "ALPHA", "Note 2"]);
        expect(sortNotes(starred, "title-asc", { starredFirst: true }).map((item) => item.title)).toEqual(["ALPHA", "Note 10", "Note 2"]);
        expect(sortNotes(starred, "title-asc").map((item) => item.title)).toEqual(["ALPHA", "Note 2", "Note 10"]);
    });
    it("uses note IDs to stabilize equivalent titles regardless of input order", () => {
        const first = note("20261117000000-aaaaaaa", "ALPHA", "20261118");
        const second = note("20261118000000-bbbbbbb", "alpha", "20261118");
        expect(sortNotes([second, first], "title-desc")).toEqual([first, second]);
        expect(sortNotes([first, second], "title-desc")).toEqual([first, second]);
    });
});
