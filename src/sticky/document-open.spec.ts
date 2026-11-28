import { describe, expect, it } from "vitest";
import { readDocumentOpenModifiers, resolveDocumentOpenOptions } from "./document-open";

describe("SiYuan document-link opening", () => {
    it("keeps ordinary clicks unchanged and uses Ctrl/Cmd for background tabs", () => {
        expect(resolveDocumentOpenOptions({}, false)).toEqual({});
        expect(resolveDocumentOpenOptions({ ctrlKey: true }, false)).toEqual({ keepCursor: true });
        expect(resolveDocumentOpenOptions({ metaKey: true }, true)).toEqual({ keepCursor: true });
        expect(resolveDocumentOpenOptions({ metaKey: true }, false)).toEqual({});
        expect(resolveDocumentOpenOptions({ ctrlKey: true }, true)).toEqual({});
        expect(resolveDocumentOpenOptions({ ctrlKey: true, metaKey: true }, true)).toEqual({});
        expect(resolveDocumentOpenOptions({ ctrlKey: true, metaKey: true }, false)).toEqual({});
    });

    it("uses Shift for the bottom and Alt for the right, with split taking precedence over background", () => {
        expect(resolveDocumentOpenOptions({ altKey: true }, false)).toEqual({ position: "right" });
        expect(resolveDocumentOpenOptions({ shiftKey: true }, false)).toEqual({ position: "bottom" });
        expect(resolveDocumentOpenOptions({ shiftKey: true, altKey: true }, false)).toEqual({ position: "bottom" });
        expect(resolveDocumentOpenOptions({ ctrlKey: true, altKey: true }, false)).toEqual({ position: "right" });
        expect(resolveDocumentOpenOptions({ metaKey: true, shiftKey: true }, true)).toEqual({ position: "bottom" });
        expect(resolveDocumentOpenOptions({ ctrlKey: true, shiftKey: true, altKey: true }, false)).toEqual({ position: "bottom" });
    });

    it("copies only boolean modifier flags for cross-window messages", () => {
        expect(readDocumentOpenModifiers({ ctrlKey: true, altKey: "true", shiftKey: 1, metaKey: false, target: {} }))
            .toEqual({ ctrlKey: true, metaKey: false, shiftKey: false, altKey: false });
        for (const value of [undefined, null, "shift", 1, []]) expect(readDocumentOpenModifiers(value)).toBeUndefined();
    });
});
