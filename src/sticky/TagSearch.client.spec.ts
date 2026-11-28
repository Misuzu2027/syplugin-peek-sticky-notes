import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import { fromStore, writable } from "svelte/store";
import { setI18n } from "@/i18n";
import { chooseOption, selectedValue, selectOptions, selectTrigger } from "@/test/select";
import zh from "../../public/i18n/zh-CN.json";
import TagSearch from "./TagSearch.svelte";
import type { TagMode } from "./tag-search-model";

const instances: ReturnType<typeof mount>[] = [];
const originalMatches = HTMLElement.prototype.matches;
const originalShow = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "showPopover");
const originalHide = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "hidePopover");
beforeEach(() => {
    setI18n(zh);
    // HappyDOM lacks the top-layer lifecycle. Model its open state, not positioning or CSS.
    HTMLElement.prototype.matches = function (this: HTMLElement, selector: string) {
        return selector === ":popover-open" ? this.hasAttribute("data-test-popover-open") : originalMatches.call(this, selector);
    } as typeof HTMLElement.prototype.matches;
    Object.defineProperty(HTMLElement.prototype, "showPopover", { configurable: true, value(this: HTMLElement) {
        this.setAttribute("data-test-popover-open", ""); this.dispatchEvent(new Event("toggle"));
    } });
    Object.defineProperty(HTMLElement.prototype, "hidePopover", { configurable: true, value(this: HTMLElement) {
        this.removeAttribute("data-test-popover-open"); this.dispatchEvent(new Event("toggle"));
    } });
});
afterEach(async () => {
    for (const instance of instances.splice(0)) await unmount(instance);
    document.body.replaceChildren(); HTMLElement.prototype.matches = originalMatches;
    if (originalShow) Object.defineProperty(HTMLElement.prototype, "showPopover", originalShow); else delete HTMLElement.prototype.showPopover;
    if (originalHide) Object.defineProperty(HTMLElement.prototype, "hidePopover", originalHide); else delete HTMLElement.prototype.hidePopover;
});
async function settle() { for (let index = 0; index < 8; index++) { await Promise.resolve(); flushSync(); } }
function fixture(initial: { value?: string; selected?: string[]; tags?: string[]; mode?: TagMode; untagged?: boolean } = {}) {
    const target = document.createElement("div"); document.body.append(target);
    const state = fromStore(writable({ value: initial.value ?? "", selected: initial.selected ?? [], mode: initial.mode ?? "or" as TagMode, untagged: initial.untagged ?? false }));
    const oninput = vi.fn((value: string) => { state.current = { ...state.current, value }; });
    const onselect = vi.fn((selected: string[]) => { state.current = { ...state.current, selected }; });
    const onmodechange = vi.fn((mode: TagMode) => { state.current = { ...state.current, mode }; });
    const onuntagged = vi.fn((untagged: boolean) => { state.current = { ...state.current, untagged }; });
    instances.push(mount(TagSearch, { target, props: {
        get value() { return state.current.value; }, get selected() { return state.current.selected; }, get mode() { return state.current.mode; },
        get untagged() { return state.current.untagged; }, tags: initial.tags ?? ["Alpha", "Alpine", "Beta", "Projects/设计"],
        oninput, onselect, onmodechange, onuntagged,
    } })); flushSync();
    const input = target.querySelector<HTMLInputElement>('input[role="combobox"]')!;
    const quickButton = target.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!;
    return { target, input, quickButton, state, oninput, onselect, onmodechange, onuntagged };
}
async function type(input: HTMLInputElement, value: string, caret = value.length) {
    input.focus(); input.value = value; input.setSelectionRange(caret, caret);
    input.dispatchEvent(new InputEvent("input", { bubbles: true })); await settle();
}
async function key(input: HTMLElement, key: string, options: KeyboardEventInit = {}) {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options });
    input.dispatchEvent(event); await settle(); return event;
}
function options(target: HTMLElement) { return [...target.querySelectorAll<HTMLButtonElement>('[role="option"]')]; }
function option(target: HTMLElement, tag: string) { return options(target).find((button) => button.textContent?.endsWith(tag))!; }

describe("combined tag search", () => {
    it("switches from quick selection to inline completion and follows the active input on scroll", async () => {
        const view = fixture({ value: "#al" });
        const host = view.input.closest(".sn-tag-search__field")!;
        const rect = vi.spyOn(host, "getBoundingClientRect").mockReturnValue(new DOMRect(35, 10, 160, 20));
        view.quickButton.click(); await settle();
        view.input.focus(); view.input.setSelectionRange(3, 3); view.input.click(); await settle();
        expect(view.quickButton.getAttribute("aria-expanded")).toBe("false");
        expect(view.input.getAttribute("aria-expanded")).toBe("true");
        const popup = view.target.querySelector<HTMLElement>(".sn-tag-search__popup")!;
        expect(popup.style.left).toBe("35px");
        rect.mockReturnValue(new DOMRect(65, 20, 160, 20));
        host.dispatchEvent(new Event("scroll"));
        expect(popup.style.left).toBe("65px");
        expect(document.activeElement).toBe(view.input);
    });
    it("selects a hash candidate with arrows and Enter, removing only the trigger fragment at the caret", async () => {
        const view = fixture();
        const text = "body #al suffix";
        await type(view.input, text, text.indexOf(" suffix"));
        expect(view.input.getAttribute("aria-expanded")).toBe("true");
        expect(options(view.target).map((button) => button.textContent)).toEqual(["#Alpha", "#Alpine"]);
        await key(view.input, "ArrowDown");
        const activeId = view.input.getAttribute("aria-activedescendant");
        expect(document.getElementById(activeId!)?.textContent).toBe("#Alpine");
        const confirm = await key(view.input, "Enter");
        expect(confirm.defaultPrevented).toBe(true);
        expect(view.onselect).toHaveBeenLastCalledWith(["Alpine"]);
        expect(view.oninput).toHaveBeenLastCalledWith("body  suffix");
        expect(view.input.value).toBe("body  suffix");
        expect(view.input.selectionStart).toBe(5); expect(view.input.selectionEnd).toBe(5);
        expect(view.input.getAttribute("aria-expanded")).toBe("false");
        expect(document.activeElement).toBe(view.input);
    });
    it("excludes already-selected tags from hash suggestions and supports Tab to select the next candidate", async () => {
        const view = fixture({ selected: ["Alpha"] });
        await type(view.input, "#al");
        expect(options(view.target).map((button) => button.textContent)).toEqual(["#Alpine"]);
        await key(view.input, "Tab");
        expect(view.onselect).toHaveBeenLastCalledWith(["Alpha", "Alpine"]);
        expect(view.input.value).toBe("");
    });
    it("leaves IME confirmation and navigation alone while suggestions are open", async () => {
        const view = fixture(); await type(view.input, "#a");
        const active = view.input.getAttribute("aria-activedescendant");
        const composing = await key(view.input, "Enter", { isComposing: true });
        const legacy = await key(view.input, "Enter", { keyCode: 229 });
        await key(view.input, "ArrowDown", { isComposing: true });
        expect(composing.defaultPrevented).toBe(false); expect(legacy.defaultPrevented).toBe(false);
        expect(view.input.getAttribute("aria-activedescendant")).toBe(active);
        expect(view.onselect).not.toHaveBeenCalled(); expect(view.input.value).toBe("#a");
        await key(view.input, "Enter"); expect(view.onselect).toHaveBeenCalledExactlyOnceWith(["Alpha"]);
    });
    it("quick-selects several tags without closing, allows deselection, and keeps the text search intact", async () => {
        const view = fixture({ value: "body search" });
        view.quickButton.click(); await settle();
        expect(view.quickButton.getAttribute("aria-expanded")).toBe("true");
        expect(view.target.querySelector('[role="listbox"]')?.getAttribute("aria-multiselectable")).toBe("true");
        option(view.target, "Alpha").click(); await settle();
        expect(view.onselect).toHaveBeenLastCalledWith(["Alpha"]);
        expect(option(view.target, "Alpha").getAttribute("aria-selected")).toBe("true");
        option(view.target, "Beta").click(); await settle();
        expect(view.onselect).toHaveBeenLastCalledWith(["Alpha", "Beta"]);
        option(view.target, "Alpha").click(); await settle();
        expect(view.onselect).toHaveBeenLastCalledWith(["Beta"]);
        expect(view.quickButton.getAttribute("aria-expanded")).toBe("true");
        expect(view.input.value).toBe("body search"); expect(view.oninput).not.toHaveBeenCalled();
        const popupInput = view.target.querySelector<HTMLInputElement>('input:not([role="combobox"])')!;
        await key(popupInput, "Escape");
        expect(view.quickButton.getAttribute("aria-expanded")).toBe("false");
        expect(document.activeElement).toBe(view.quickButton);
    });
    it("filters quick choices and forwards the chosen AND mode while retaining selected chips", async () => {
        const view = fixture({ selected: ["Alpha", "Beta"] });
        view.quickButton.click(); await settle();
        const select = selectTrigger(view.target, zh["manager.tagMode"]);
        expect(selectedValue(select)).toBe("or");
        select.click(); await settle();
        expect(select.getAttribute("aria-expanded")).toBe("true");
        await key(selectOptions(select)[0], "Escape");
        expect(select.getAttribute("aria-expanded")).toBe("false");
        expect(view.quickButton.getAttribute("aria-expanded")).toBe("true");
        chooseOption(select, "and"); await settle();
        expect(view.onmodechange).toHaveBeenCalledExactlyOnceWith("and");
        expect(view.state.current.selected).toEqual(["Alpha", "Beta"]);
        const popupInput = view.target.querySelector<HTMLInputElement>('input:not([role="combobox"])')!;
        await type(popupInput, "设计");
        expect((await key(popupInput, "Tab")).defaultPrevented).toBe(false);
        expect(options(view.target).map((button) => button.textContent)).toEqual(["#Projects/设计"]);
        option(view.target, "Projects/设计").click(); await settle();
        expect(view.onselect).toHaveBeenLastCalledWith(["Alpha", "Beta", "Projects/设计"]);
        expect(view.state.current.mode).toBe("and");
    });
    it("presents untagged in the same popup and allows clearing it from the active chip", async () => {
        const view = fixture();
        view.quickButton.click(); await settle();
        const popup = view.target.querySelector('[role="dialog"]')!;
        popup.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click(); await settle();
        expect(view.onuntagged).toHaveBeenCalledExactlyOnceWith(true);
        const select = selectTrigger(popup, zh["manager.tagMode"]);
        expect(select.disabled).toBe(true);
        expect(view.quickButton.getAttribute("data-active")).toBe("true");
        view.target.querySelector<HTMLButtonElement>(".sn-tag-search__chip")!.click(); await settle();
        expect(view.onuntagged).toHaveBeenLastCalledWith(false);
        expect(select.disabled).toBe(false);
    });
});
