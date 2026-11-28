import { describe, expect, it } from "vitest";

import { isClearVisible, toggleSelection } from "./value";

describe("isClearVisible", () => {
    it("shows for non-empty text and password fields", () => {
        expect(isClearVisible("text", "abc", true, false)).toBe(true);
        expect(isClearVisible("password", "token", true, false)).toBe(true);
        expect(isClearVisible("search", "notes", true, false)).toBe(true);
    });

    it("hides for empty, date, disabled, or explicitly non-clearable fields", () => {
        expect(isClearVisible("text", "", true, false)).toBe(false);
        expect(isClearVisible("date", "2026-01-01", true, false)).toBe(false);
        expect(isClearVisible("time", "12:30", true, false)).toBe(false);
        expect(isClearVisible("text", "abc", true, true)).toBe(false);
        expect(isClearVisible("text", "abc", false, false)).toBe(false);
    });
});

describe("toggleSelection", () => {
    it("appends a newly checked value in selection order", () => {
        expect(toggleSelection([], "a", true)).toEqual(["a"]);
        expect(toggleSelection(["a"], "b", true)).toEqual(["a", "b"]);
    });

    it("does not duplicate an already selected value", () => {
        expect(toggleSelection(["a", "b"], "a", true)).toEqual(["a", "b"]);
    });

    it("removes an unchecked value while preserving the remaining order", () => {
        expect(toggleSelection(["a", "b", "c"], "b", false)).toEqual(["a", "c"]);
    });

    it("does not mutate the input array", () => {
        const values = ["a"];
        const next = toggleSelection(values, "b", true);
        expect(values).toEqual(["a"]);
        expect(next).not.toBe(values);
    });
});
