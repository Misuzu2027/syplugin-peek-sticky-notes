import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import { WindowChrome } from "./window-chrome";

const FRAME = "data-sn-sticky-window-frame";
const TAB = "data-sn-sticky-window-tab";
const ACTIVE = "data-sn-sticky-window-active";
const COLORS = "data-sn-sticky-window-colors";
const CONTROLS = "data-sn-sticky-window-controls";

function fixture() {
    const window = new Window();
    const doc = window.document;
    doc.body.className = "body--window";
    doc.body.innerHTML = `<div id="wrapper"><div id="layouts">
        <div id="left">
            <div id="note" class="sn-sticky-tab"><section class="sn-sticky" data-window-chrome="true" data-color="yellow"><div id="editor"></div></section></div>
            <div id="ordinary"><div class="sn-sticky" data-window-chrome="true" data-color="blue"></div></div>
        </div>
        <div id="right"><div id="picker" class="sn-sticky-tab fn__none"><div data-window-chrome="true"></div></div></div>
    </div></div><div class="b3-dialog"></div><div class="toolbar__window"></div>`;
    const get = (id: string) => doc.getElementById(id)! as unknown as HTMLElement;
    const chrome = new WindowChrome(doc as unknown as Document);
    return { window, doc, chrome, get };
}

describe("native sticky window chrome", () => {
    it("follows tab visibility, the direct surface's palette, and a tab moved to another layout", async () => {
        const { window, doc, chrome, get } = fixture();
        const root = doc.documentElement;
        const note = get("note"), picker = get("picker");
        try {
            chrome.add(note);
            chrome.add(picker);
            expect(root.hasAttribute(ACTIVE)).toBe(true);
            expect(root.getAttribute(COLORS)).toBe("yellow");
            expect(note.hasAttribute(TAB)).toBe(true);
            for (const id of ["left", "layouts", "wrapper"]) expect(get(id).hasAttribute(FRAME)).toBe(true);
            for (const id of ["editor", "ordinary", "right", "picker"]) expect(get(id).hasAttribute(FRAME)).toBe(false);
            expect(doc.querySelector(".b3-dialog")?.hasAttribute(FRAME)).toBe(false);

            note.firstElementChild!.setAttribute("data-color", "teal");
            await window.happyDOM.waitUntilComplete();
            expect(root.getAttribute(COLORS)).toBe("teal");

            get("right").append(note);
            await window.happyDOM.waitUntilComplete();
            expect(get("left").hasAttribute(FRAME)).toBe(false);
            expect(get("right").hasAttribute(FRAME)).toBe(true);

            note.classList.add("fn__none");
            picker.classList.remove("fn__none");
            await window.happyDOM.waitUntilComplete();
            expect(note.hasAttribute(TAB)).toBe(false);
            expect(picker.hasAttribute(TAB)).toBe(true);
            expect(root.hasAttribute(COLORS)).toBe(false);

            picker.classList.add("fn__none");
            await window.happyDOM.waitUntilComplete();
            expect(root.hasAttribute(ACTIVE)).toBe(false);
            expect(doc.querySelector(`[${FRAME}], [${TAB}]`)).toBeNull();
        } finally {
            chrome.dispose();
            await window.happyDOM.close();
        }
    });

    it("applies window button spacing only for a visible native surface with DOM controls", async () => {
        const { window, doc, chrome, get } = fixture();
        const note = get("note");
        try {
            chrome.add(note);
            expect(doc.body.hasAttribute(CONTROLS)).toBe(false);
            const toolbar = doc.querySelector(".toolbar__window")!;
            const close = doc.createElement("button");
            close.id = "closeWindow";
            toolbar.append(close);
            await window.happyDOM.waitUntilComplete();
            expect(doc.body.hasAttribute(CONTROLS)).toBe(true);

            note.firstElementChild!.setAttribute("data-window-chrome", "false");
            await window.happyDOM.waitUntilComplete();
            expect(doc.body.hasAttribute(CONTROLS)).toBe(false);
            expect(note.hasAttribute(TAB)).toBe(false);

            note.firstElementChild!.setAttribute("data-window-chrome", "true");
            await window.happyDOM.waitUntilComplete();
            expect(doc.body.hasAttribute(CONTROLS)).toBe(true);
            chrome.remove(note);
            expect(doc.body.hasAttribute(CONTROLS)).toBe(false);
            expect(doc.querySelector(`[${ACTIVE}], [${FRAME}], [${TAB}], [${COLORS}]`)).toBeNull();
            expect(doc.querySelector("style[data-sn-sticky-window-chrome]")).toBeNull();
        } finally {
            chrome.dispose();
            await window.happyDOM.close();
        }
    });
});
