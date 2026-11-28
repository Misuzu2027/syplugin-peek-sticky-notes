import { afterEach, describe, expect, it, vi } from "vitest";
import { listenDockInteraction } from "./dock-interaction";

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
let stop: (() => void) | undefined;

afterEach(() => {
    stop?.();
    stop = undefined;
    document.body.replaceChildren();
});

describe("native dock editing interactions", () => {
    it("combines pointer and IME activity without treating a completed click as editing", () => {
        const send = vi.fn();
        stop = listenDockInteraction(document, send);
        const editor = document.body.appendChild(document.createElement("div"));
        const pointer = (type: string, buttons: number) => editor.dispatchEvent(new PointerEvent(type, {
            button: 0, buttons, pointerId: 7, pointerType: "mouse", bubbles: true,
        }));
        pointer("pointerdown", 1);
        pointer("pointerup", 0);
        expect(send.mock.calls).toEqual([[true], [false]]);

        pointer("pointerdown", 1);
        editor.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
        pointer("pointercancel", 0);
        expect(send).toHaveBeenLastCalledWith(true);
        editor.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
        expect(send.mock.calls).toEqual([[true], [false], [true], [false]]);

        pointer("pointerdown", 1);
        window.dispatchEvent(new Event("blur"));
        expect(send).toHaveBeenLastCalledWith(false);
    });

    it("protects visible menus and dialogs, and releases protection when they close", async () => {
        const send = vi.fn();
        stop = listenDockInteraction(document, send);
        const wrapper = document.createElement("div");
        const menu = document.createElement("div");
        menu.className = "b3-menu";
        wrapper.hidden = true;
        wrapper.append(menu);
        document.body.append(wrapper);
        await settle();
        expect(send).not.toHaveBeenCalled();

        wrapper.hidden = false;
        await settle();
        expect(send).toHaveBeenLastCalledWith(true);

        const dialog = document.body.appendChild(document.createElement("div"));
        dialog.className = "b3-dialog";
        wrapper.remove();
        await settle();
        expect(send).toHaveBeenCalledTimes(1);

        dialog.classList.add("fn__none");
        await settle();
        expect(send.mock.calls).toEqual([[true], [false]]);
    });
});
