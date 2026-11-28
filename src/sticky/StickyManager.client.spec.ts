import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import { get, writable } from "svelte/store";
import type { PluginContext } from "@/context";
import type { QueryState } from "@/data/query-runtime";
import { setI18n } from "@/i18n";
import { chooseOption, selectedValue, selectOptions, selectTrigger } from "@/test/select";
import copy from "../../public/i18n/zh-CN.json";
import en from "../../public/i18n/en.json";
import { createShortcut } from "./create-shortcut";
import { documentClickHint } from "./action-hints";
import { STICKY_COLORS, type StickyNote } from "./model";
import type { StickySurface, StickySurfaceKind } from "./management";
import type { StickyService } from "./service";
import StickyList from "./StickyList.svelte";
import PromptDialog from "@/ui/PromptDialog.svelte";
import { confirmDialog, svelteDialog } from "@/libs/dialog";
import DocumentTags from "./DocumentTags.svelte";
import BatchTags from "./BatchTags.svelte";

const { menus, openEmoji } = vi.hoisted(() => ({ menus: [] as any[], openEmoji: vi.fn() }));
vi.mock("siyuan", () => ({ openEmoji, adaptHotkey: (key: string) => key, Menu: class {
    items: any[] = []; isOpen = false; element = document.createElement("div");
    position?: { x: number; y: number };
    constructor(_id?: string, private callback?: () => void) { menus.push(this); }
    addItem(item: any) { this.items.push(item); }
    open(position: { x: number; y: number }) { this.position = position; this.isOpen = true; document.body.append(this.element); }
    close() { this.isOpen = false; this.element.remove(); this.callback?.(); }
} }));
vi.mock("@/libs/dialog", () => ({ confirmDialog: vi.fn(), svelteDialog: vi.fn() }));
const instances: ReturnType<typeof mount>[] = [];
const originalMatches = HTMLElement.prototype.matches;
const originalShow = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "showPopover");
const originalHide = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "hidePopover");
// HappyDOM has no native popover button activation or exclusive auto-popover stack.
function activatePopover(event: MouseEvent) {
    if (!(event.target instanceof Element) || event.defaultPrevented) return;
    const id = event.target.closest("button[popovertarget]")?.getAttribute("popovertarget");
    const panel = id && document.getElementById(id);
    if (!panel || !panel.showPopover) return;
    if (panel.matches(":popover-open")) panel.hidePopover();
    else panel.showPopover();
}
beforeEach(() => {
    document.addEventListener("click", activatePopover);
    HTMLElement.prototype.matches = function (this: HTMLElement, selector: string) { return selector === ":popover-open" ? this.hasAttribute("data-test-open") : originalMatches.call(this, selector); } as typeof HTMLElement.prototype.matches;
    Object.defineProperty(HTMLElement.prototype, "showPopover", { configurable: true, value(this: HTMLElement) {
        if (this.matches(":popover-open")) return;
        for (const other of document.querySelectorAll<HTMLElement>("[data-test-open]")) if (!other.contains(this)) other.hidePopover();
        this.dispatchEvent(Object.assign(new Event("beforetoggle"), { newState: "open" }));
        this.setAttribute("data-test-open", ""); this.dispatchEvent(new Event("toggle"));
    } });
    Object.defineProperty(HTMLElement.prototype, "hidePopover", { configurable: true, value(this: HTMLElement) {
        this.dispatchEvent(Object.assign(new Event("beforetoggle"), { newState: "closed" }));
        this.removeAttribute("data-test-open"); this.dispatchEvent(new Event("toggle"));
    } });
});
afterEach(async () => { for (const view of instances.splice(0)) await unmount(view); document.body.replaceChildren(); menus.splice(0); vi.clearAllMocks(); HTMLElement.prototype.matches = originalMatches;
    document.removeEventListener("click", activatePopover);
    if (originalShow) Object.defineProperty(HTMLElement.prototype, "showPopover", originalShow); else delete HTMLElement.prototype.showPopover;
    if (originalHide) Object.defineProperty(HTMLElement.prototype, "hidePopover", originalHide); else delete HTMLElement.prototype.hidePopover; });
async function settle() { for (let i = 0; i < 6; i++) { await Promise.resolve(); flushSync(); } }
const first = "20261117000000-aaaaaaa", second = "20261117000000-bbbbbbb";
function fixture(native = true, locale = copy) {
    setI18n(locale);
    const notes: StickyNote[] = [
        { id: first, title: "Alpha", summary: "First body", updated: "20261117200000", hpath: "/Notes/Alpha", isSticky: true, archived: false, color: "green", fontSize: null, tags: ["work", "shared"] },
        { id: second, title: "Beta", summary: "Second body", updated: "20261117100000", hpath: "/Notes/Beta", isSticky: true, archived: false, color: "blue", fontSize: null, tags: [] },
    ];
    let receive: (state: QueryState<StickyNote[]>) => void;
    const listeners = new Set<() => void>();
    const states = new Map<string, StickySurface[]>([
        [first, [...native ? [{ kind: "desktop" as const, state: "visible" as const, pinned: false, display: "Screen A" }] : [], { kind: "in-app", state: "docked", pinned: false }]],
        [second, [...native ? [{ kind: "desktop" as const, state: "closed" as const, pinned: false }] : [], { kind: "in-app", state: "closed", pinned: false }]],
    ]);
    const windows = { supported: native, surfaces: (id: string) => states.get(id)!,
        subscribe: vi.fn((listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); }),
        locate: vi.fn().mockResolvedValue(undefined), dockSurface: vi.fn().mockResolvedValue(undefined), closeSurface: vi.fn(), pin: vi.fn(),
        close: vi.fn(), openPanel: vi.fn().mockResolvedValue(undefined), openInApp: vi.fn().mockResolvedValue(undefined), openDocument: vi.fn().mockResolvedValue(undefined) };
    const watch = vi.fn((_source: unknown, _query: unknown, listener: typeof receive) => { receive = listener; listener({ status: "ready", data: notes, refreshing: false, stale: false }); return () => {}; });
    const source = {};
    const service = { source, libraryIndex: source, update: vi.fn().mockResolvedValue(undefined), detach: vi.fn().mockResolvedValue(undefined), remove: vi.fn().mockResolvedValue(undefined),
        descendantCount: vi.fn().mockResolvedValue(0),
        batchDetach: vi.fn(), planDocumentRemoval: vi.fn(), removeDocumentGroups: vi.fn(),
        batchArchive: vi.fn<StickyService["batchArchive"]>().mockImplementation(async (ids) => ({ succeeded: [...ids], changed: [...ids], failed: [] })),
        invalidate: vi.fn(), documentTags: vi.fn().mockResolvedValue([]), updateDocumentTags: vi.fn().mockResolvedValue(undefined),
        setDocumentIcon: vi.fn().mockResolvedValue(undefined) };
    const create = vi.fn().mockResolvedValue(undefined);
    const order = writable<{ managerSurfaceFirst: StickySurfaceKind; libraryPageSize?: number }>({ managerSurfaceFirst: "desktop" });
    const ctx = { sticky: { windows, service, create, createShortcut: (mode: Parameters<typeof createShortcut>[1]) => createShortcut("test-notes", mode) }, resources: { watch }, openSettings: vi.fn(),
        settings: { get: () => get(order), subscribe: order.subscribe } } as unknown as PluginContext;
    const target = document.createElement("div"); document.body.append(target);
    instances.push(mount(StickyList, { target, props: { ctx } })); flushSync();
    return { target, notes, windows, service, create, watch, listeners, states, order, settings: ctx.openSettings, publish(state: QueryState<StickyNote[]>) { receive(state); flushSync(); },
        changed() { for (const listener of listeners) listener(); flushSync(); } };
}
function button(element: Element, label: string) { return [...element.querySelectorAll("button")].find((item) => item.getAttribute("aria-label") === label || item.textContent?.trim() === label)!; }
function lastMenu() { return menus[menus.length - 1]!; }
async function cardMenu(row: Element, label: string) {
    button(row, copy["manager.more"]).click(); await settle();
    const menu = lastMenu();
    const item = menu.items.find((item: any) => item.label === label); expect(item, `Menu item ${label}`).toBeTruthy();
    item.click(); menu.close(); await settle();
}
function checkbox(element: Element, text: string) {
    const label = [...element.querySelectorAll("label")].find((item) => item.textContent?.trim() === text);
    const input = label?.querySelector<HTMLInputElement>('input[type="checkbox"]');
    expect(input, `Checkbox labelled ${text}`).toBeTruthy();
    return input!;
}
function noteIds(element: Element) { return [...element.querySelectorAll<HTMLElement>(".sn-manager-library article:not([hidden])")].map((row) => row.dataset.noteId); }
function openDrawer(target: Element) {
    const trigger = target.querySelector<HTMLButtonElement>(".sn-window-drawer-trigger")!;
    trigger.click(); flushSync();
    const drawer = target.querySelector<HTMLElement>(".sn-window-drawer")!;
    expect(drawer.hasAttribute("inert")).toBe(false);
    expect(drawer.parentElement).toBe(target.querySelector(".sn-sticky-list")!.parentElement);
    expect(trigger.getAttribute("aria-controls")).toBe(drawer.id);
    return drawer;
}
function location(target: Element, kind: StickySurfaceKind) {
    return [...target.querySelectorAll<HTMLButtonElement>(".sn-manager-location button")].find((item) => item.textContent?.trim().startsWith(copy[`manager.view.${kind}`]))!;
}
function windowRow(target: Element, id: string) { return target.querySelector<HTMLElement>(`.sn-window-row[data-window-id="${id}"]`)!; }
function setView(view: ReturnType<typeof fixture>, id: string, kind: StickySurfaceKind, state: StickySurface["state"], pinned = false) {
    view.states.set(id, [...(view.states.get(id) ?? []).filter((surface) => surface.kind !== kind), { kind, state, pinned }]);
    view.changed();
}
function searchFor(element: Element, value: string) {
    const input = element.querySelector<HTMLInputElement>('input[role="combobox"]')!;
    input.value = value; input.dispatchEvent(new InputEvent("input", { bubbles: true })); flushSync();
}
describe("sticky manager", () => {
    it("refreshes the card body watermark and drawer avatar without requerying on dock state changes", () => {
        const view = fixture();
        const drawer = openDrawer(view.target);
        const card = view.target.querySelector<HTMLElement>(`article[data-note-id="${first}"]`)!;
        const color = card.dataset.color;
        const changed = view.notes.map(note => note.id === first ? { ...note, summary: "", companion: "gpt" as const } : note);
        view.publish({ status: "ready", data: changed, refreshing: false, stale: false });
        const avatar = 'img[alt="GPT"]';
        expect(card.querySelector(`.sn-manager-card-body ${avatar}`)).toBeTruthy();
        expect(card.querySelector(".sn-manager-note-icon")).toBeTruthy();
        expect(windowRow(drawer, first).querySelector(avatar)).toBeTruthy();
        expect(windowRow(drawer, first).querySelector(".sn-window-row-icon")).toBeTruthy();
        const watchCount = view.watch.mock.calls.length;
        setView(view, first, "desktop", "docked");
        expect(view.watch).toHaveBeenCalledTimes(watchCount);
        view.publish({ status: "ready", data: view.notes, refreshing: false, stale: false });
        expect(card.querySelector(avatar)).toBeNull();
        expect(card.dataset.color).toBe(color);
    });
    it("previews dock art on a single click and saves the double-clicked companion once", async () => {
        const view = fixture();
        const card = view.target.querySelector(`article[data-note-id="${first}"]`)!;
        button(card, copy["sticky.companion"]).click(); await settle();
        const picker = view.target.querySelector(".sn-card-picker[data-test-open]")!;
        const preview = picker.querySelector<HTMLElement>('.dock-preview[data-dock-side="bottom"]')!;
        const bear = button(picker, copy["sticky.companion.bear"]);
        bear.click(); await settle();
        expect(preview.querySelector(".sn-companion-paper")).toBeTruthy();
        expect(preview.style.getPropertyValue("--sn-head")).toContain("url(");
        const bearHead = preview.style.getPropertyValue("--sn-head");
        const cat = button(picker, copy["sticky.companion.cat"]);
        cat.click(); await settle();
        expect(preview.style.getPropertyValue("--sn-head")).not.toBe(bearHead);
        expect(preview.style.getPropertyValue("--sn-tail")).toContain("url(");
        expect(view.service.update).not.toHaveBeenCalled();
        cat.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); await settle();
        expect(view.service.update).toHaveBeenCalledExactlyOnceWith(first, { companion: "cat" });
    });
    it("moves the open companion picker to the next card without a resize and applies only to that card", async () => {
        const view = fixture();
        const anchors = [first, second].map(id => button(view.target.querySelector(`article[data-note-id="${id}"]`)!, copy["sticky.companion"]));
        anchors.forEach((anchor, index) => vi.spyOn(anchor, "getBoundingClientRect").mockReturnValue(new DOMRect(40 + 260 * index, 80, 24, 24)));
        const picker = () => view.target.querySelector<HTMLElement>(".sn-card-picker[data-test-open]")!;
        anchors[0].click(); await settle();
        const previous = picker();
        button(previous, copy["sticky.companion.bear"]).click(); await settle();
        anchors[1].click(); await settle();
        expect(picker().style.left).toBe("300px");
        expect(picker().style.top).toBe("108px");
        expect(anchors.map(anchor => anchor.getAttribute("aria-expanded"))).toEqual(["false", "true"]);
        expect(picker().querySelector(".none")?.getAttribute("aria-pressed")).toBe("true");
        previous.dispatchEvent(Object.assign(new Event("toggle"), { newState: "closed" })); await settle();
        button(picker(), copy["sticky.companion.cat"]).dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); await settle();
        expect(view.service.update).toHaveBeenCalledExactlyOnceWith(second, { companion: "cat" });
        expect(document.activeElement).toBe(anchors[1]);
    });
    it("releases the open picker when its card disappears and discards unapplied choices", async () => {
        const view = fixture();
        const anchor = (id: string) => button(view.target.querySelector(`article[data-note-id="${id}"]`)!, copy["sticky.companion"]);
        anchor(first).click(); await settle();
        const previous = view.target.querySelector(".sn-card-picker[data-test-open]")!;
        button(previous, copy["sticky.companion.bear"]).click();
        view.publish({ status: "ready", data: [view.notes[1]], refreshing: false, stale: false });
        expect(previous.isConnected).toBe(false);
        anchor(second).click(); await settle();
        const next = view.target.querySelector(".sn-card-picker[data-test-open]")!;
        expect(next.querySelector(".none")?.getAttribute("aria-pressed")).toBe("true");
        next.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
        expect(menus).toHaveLength(0);
        anchor(second).click(); await settle();
        expect(anchor(second).getAttribute("aria-expanded")).toBe("false");
        expect(view.service.update).not.toHaveBeenCalled();
    });
    it("pages filtered results, keeps selections across pages and applies page size changes immediately", () => {
        const view = fixture();
        const data = Array.from({ length: 24 }, (_, i) => ({ ...view.notes[0], id: String(i).padStart(7, "0"), title: String(i) }));
        view.publish({ status: "ready", refreshing: false, stale: false, data });
        expect(noteIds(view.target)).toHaveLength(20);
        const pagers = view.target.querySelectorAll<HTMLElement>(".sn-manager-pagination");
        expect(pagers).toHaveLength(2);
        const [top, bottom] = pagers;
        expect(top.closest(".sn-tag-search__controls")).toBeTruthy();
        for (const pager of pagers) expect(button(pager, copy["manager.previousPage"]).disabled).toBe(true);
        const cards = view.target.querySelector<HTMLElement>(".sn-manager-library")!;
        cards.scrollTop = 100;
        button(top, copy["manager.nextPage"]).click(); flushSync();
        expect(cards.scrollTop).toBe(0);
        for (const pager of pagers) expect(button(pager, copy["manager.nextPage"]).disabled).toBe(true);
        expect(noteIds(view.target)).toHaveLength(4);
        button(view.target, copy["manager.select"]).click(); flushSync();
        view.target.querySelector<HTMLInputElement>(".sn-manager-batch input")!.click(); flushSync();
        button(bottom, copy["manager.previousPage"]).click(); flushSync();
        expect(top.textContent).toContain("1 / 2");
        expect(view.target.querySelector(".sn-manager-batch-count")?.textContent).toContain("4");
        view.order.set({ managerSurfaceFirst: "desktop", libraryPageSize: 10 }); flushSync();
        expect(noteIds(view.target)).toHaveLength(10);
        button(view.target, copy["manager.nextPage"]).click(); flushSync();
        view.publish({ status: "ready", refreshing: false, stale: false, data: data.slice(0, 3) });
        expect(noteIds(view.target)).toHaveLength(3);
        expect(view.target.querySelector(".sn-manager-pagination")).toBeNull();
    });
    it("shows the shortcut for the library creation mode, including live edits and cleared bindings", () => {
        const inApp = { custom: "F8", bindings: { version: 1, keys: ["F8", "F9"] } };
        vi.stubGlobal("siyuan", { config: { keymap: { plugin: { "test-notes": { stickyCreateInApp: inApp } } } } });
        try {
            const view = fixture();
            const trigger = view.target.querySelector<HTMLButtonElement>(".sn-manager-create")!;
            expect(trigger.getAttribute("aria-label")).toBe(copy["sticky.createFloating"] + " · ⌥⇧⌘G");
            view.order.set({ managerSurfaceFirst: "in-app" }); flushSync();
            expect(trigger.getAttribute("aria-label")).toBe(copy["sticky.createInApp"] + " · F8 / F9");
            inApp.bindings.keys = ["F6"];
            trigger.dispatchEvent(new Event("pointerenter"));
            expect(trigger.getAttribute("aria-label")).toBe(copy["sticky.createInApp"] + " · F6");
            inApp.bindings.keys = [];
            trigger.focus();
            expect(trigger.getAttribute("aria-label")).toBe(copy["sticky.createInApp"]);
        } finally { vi.unstubAllGlobals(); }
    });
    it("creates floating notes on the preferred side independently of the drawer's current location", async () => {
        const view = fixture();
        button(view.target, copy["manager.create"]).click(); await settle();
        expect(view.create).toHaveBeenCalledExactlyOnceWith("floating");
        const drawer = openDrawer(view.target);
        expect(location(drawer, "desktop").getAttribute("aria-pressed")).toBe("true");
        view.order.set({ managerSurfaceFirst: "in-app" }); flushSync();
        expect(drawer.querySelector(".sn-manager-location button")).toBe(location(drawer, "in-app"));
        expect(location(drawer, "in-app").getAttribute("aria-pressed")).toBe("true");
        location(drawer, "desktop").click(); flushSync();
        button(drawer, copy["manager.closeWindowManager"]).click(); flushSync();
        button(view.target, copy["manager.create"]).click(); await settle();
        expect(view.create).toHaveBeenLastCalledWith("in-app");
    });
    it("keeps the rename input accessible without rendering a left-hand field label", async () => {
        setI18n(copy);
        const target = document.createElement("div"); document.body.append(target);
        const save = vi.fn();
        instances.push(mount(PromptDialog, { target, props: { label: "Document title", defaultValue: "Alpha", onSave: save, onCancel: vi.fn() } })); flushSync();
        const input = target.querySelector("input")!;
        expect(input.getAttribute("aria-label")).toBe("Document title"); expect(target.textContent).not.toContain("Document title");
        input.value = "Renamed"; input.dispatchEvent(new InputEvent("input", { bubbles: true })); flushSync();
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); await settle();
        expect(save).toHaveBeenCalledWith("Renamed");
    });
    it.each([["刷新便签库", copy], ["Refresh note library", en]] as const)("labels the refresh button '%s' and allows retry after a failed read", (label, locale) => {
        const view = fixture(true, locale);
        const refresh = view.target.querySelector<HTMLButtonElement>(".sn-manager-refresh")!;
        expect(refresh.getAttribute("aria-label")).toBe(label);
        const search = view.target.querySelector('input[role="combobox"]');
        expect(refresh.previousElementSibling?.contains(search)).toBe(true);
        refresh.click();
        expect(view.service.invalidate).toHaveBeenCalledExactlyOnceWith(false);

        view.publish({ status: "ready", refreshing: true, stale: false });
        expect(refresh.disabled).toBe(true);
        view.publish({ status: "error", refreshing: false, stale: true, error: new Error("Could not refresh notes") });
        expect(view.target.textContent).toContain("Could not refresh notes");
        expect(refresh.disabled).toBe(false);
        refresh.click();
        expect(view.service.invalidate).toHaveBeenCalledTimes(2);
    });
    it("retains keyed rows, search and scrolling through background refreshes without inserting refresh text", async () => {
        const view = fixture();
        const search = view.target.querySelector<HTMLInputElement>('input[role="combobox"]')!;
        search.value = "Alpha"; search.dispatchEvent(new InputEvent("input", { bubbles: true })); flushSync();
        const rows = view.target.querySelector<HTMLElement>(".sn-sticky-list__rows")!, row = rows.querySelector("article")!;
        rows.scrollTop = 75;
        view.publish({ status: "loading", refreshing: true, stale: false });
        expect(rows.querySelector("article")).toBe(row); expect(view.target.querySelector('input[role="combobox"]')).toBe(search);
        expect(search.value).toBe("Alpha"); expect(rows.scrollTop).toBe(75);
        expect(view.target.textContent).not.toContain(copy["common.refreshing"]);
        expect(view.target.querySelector(".sn-query-refresh")).toBeNull();
        view.publish({ status: "ready", data: view.notes.map((note) => ({ ...note, summary: "Updated body" })), refreshing: false, stale: false });
        expect(rows.querySelector("article")).toBe(row); expect(row.textContent).toContain("Updated body"); expect(rows.scrollTop).toBe(75);
        await settle(); expect(view.watch).toHaveBeenCalledTimes(1);
    });
    it("keeps the lower edited note in place when its modification time and content change", () => {
        const view = fixture();
        setView(view, first, "desktop", "closed");
        const rows = view.target.querySelector<HTMLElement>(".sn-sticky-list__rows")!;
        const before = [...rows.querySelectorAll<HTMLElement>("article")];
        expect(before.map((row) => row.dataset.noteId)).toEqual([second, first]);
        rows.scrollTop = 83;
        view.publish({ status: "ready", refreshing: false, stale: false, data: view.notes.map((note) => note.id === first ? { ...note, updated: "20261119000000", summary: "Edited lower note" } : note) });
        const after = [...rows.querySelectorAll<HTMLElement>("article")];
        expect(after).toEqual(before); expect(after[0]).toBe(before[0]); expect(after[1]).toBe(before[1]);
        expect(after[1].textContent).toContain("Edited lower note"); expect(rows.scrollTop).toBe(83);
    });
    it("sorts notes and moves existing cards without reloading documents", () => {
        const view = fixture();
        setView(view, first, "desktop", "closed");
        const sort = selectTrigger(view.target, copy["manager.sort"]);
        expect(selectedValue(sort)).toBe("created-desc");
        expect(selectOptions(sort).map((option) => option.dataset.value)).toEqual([
            "created-desc", "created-asc", "updated-desc", "updated-asc", "title-asc", "title-desc",
        ]);
        const cards = new Map([...view.target.querySelectorAll<HTMLElement>("article")].map((card) => [card.dataset.noteId, card]));
        const orders = [
            ["created-desc", [second, first]], ["created-asc", [first, second]],
            ["updated-desc", [first, second]], ["updated-asc", [second, first]],
            ["title-asc", [first, second]], ["title-desc", [second, first]],
        ] as const;
        for (const [value, ids] of orders) {
            chooseOption(sort, value);
            expect(noteIds(view.target)).toEqual(ids);
            for (const id of ids) expect(view.target.querySelector(`[data-note-id="${id}"]`)).toBe(cards.get(id));
        }
        view.publish({ status: "ready", refreshing: false, stale: false, data: view.notes.map((note) => ({ ...note, updated: "20261119000000" })) });
        expect(selectedValue(sort)).toBe("title-desc"); expect(noteIds(view.target)).toEqual([second, first]);
        for (const id of [first, second]) expect(view.target.querySelector(`[data-note-id="${id}"]`)).toBe(cards.get(id));
        expect(view.watch).toHaveBeenCalledTimes(1); expect(view.service.invalidate).not.toHaveBeenCalled();
    });
    it("highlights matching terms across the title, body and tags and clears marks when search is cleared", () => {
        const view = fixture();
        searchFor(view.target, "alpha FIRST #work#");
        expect(noteIds(view.target)).toEqual([first]);
        const card = view.target.querySelector(`article[data-note-id="${first}"]`)!;
        expect(card.querySelector("strong mark")?.textContent).toBe("Alpha");
        expect(card.querySelector(".sn-manager-preview mark")?.textContent).toBe("First");
        expect(card.querySelector(".sn-manager-tag mark")?.textContent).toBe("#work#");
        searchFor(view.target, "");
        expect(view.target.querySelector("mark")).toBeNull();
        expect(noteIds(view.target)).toEqual([second, first]);
        expect(view.watch).toHaveBeenCalledTimes(1); expect(view.service.invalidate).not.toHaveBeenCalled();
    });
    it("shows late body matches in the preview and keeps document markup as literal text", () => {
        const view = fixture();
        const title = "Alpha <b>literal title</b>";
        view.publish({ status: "ready", refreshing: false, stale: false, data: view.notes.map((note) => note.id === first ? {
            ...note, title, summary: `${"前文".repeat(300)}\nNEEDLE <img src=x onerror="alert(1)">\n${"后文".repeat(200)}`,
        } : note) });
        searchFor(view.target, "alpha needle <img #work#");
        expect(noteIds(view.target)).toEqual([first]);
        const card = view.target.querySelector(`article[data-note-id="${first}"]`)!, preview = card.querySelector(".sn-manager-preview")!;
        expect(card.querySelector("strong")?.textContent).toBe(title);
        expect(preview.textContent).toContain("NEEDLE <img src=x");
        expect(preview.textContent!.length).toBeLessThanOrEqual(180);
        expect([...preview.querySelectorAll("mark")].map((mark) => mark.textContent)).toEqual(["NEEDLE", "<img"]);
        expect(card.querySelector("b, img, script")).toBeNull();
        expect(card.querySelector("strong mark")?.textContent).toBe("Alpha");
        expect(card.querySelector(".sn-manager-tag mark")?.textContent).toBe("#work#");
    });
    it.each([
        ["ordinary", {}], ["Ctrl", { ctrlKey: true }], ["Shift", { shiftKey: true }],
        ["Alt", { altKey: true }], ["Cmd", { metaKey: true }],
        ["Ctrl+Shift", { ctrlKey: true, shiftKey: true }], ["Ctrl+Alt", { ctrlKey: true, altKey: true }],
        ["Shift+Alt", { shiftKey: true, altKey: true }],
    ] as const)("forwards the %s document click to the native document opener", async (_label, modifiers) => {
        const view = fixture(), card = view.target.querySelector(`[data-note-id="${first}"]`)!;
        const open = button(card, copy["sticky.noteMenu.open"]);
        expect(open.classList.contains("ariaLabel")).toBe(true);
        expect(open.getAttribute("aria-label")).toContain(documentClickHint());
        const event = new MouseEvent("click", { ...modifiers, bubbles: true, cancelable: true });
        expect(open.querySelector("use")?.getAttribute("href")).toBe("#iconFile");
        open.dispatchEvent(event); await settle();
        expect(view.windows.openDocument).toHaveBeenCalledExactlyOnceWith(first, event);
        expect(view.windows.openPanel).not.toHaveBeenCalled(); expect(view.windows.locate).not.toHaveBeenCalled();
        expect(view.watch).toHaveBeenCalledTimes(1); expect(view.service.invalidate).not.toHaveBeenCalled();
    });
    it("keeps document icon editing available in the card menu", async () => {
        const view = fixture(), card = view.target.querySelector(`[data-note-id="${first}"]`)!;
        await cardMenu(card, copy["sticky.documentIcon"]);
        expect(openEmoji).toHaveBeenCalledOnce();
        openEmoji.mock.lastCall![0].selectedCB("1f4dd");
        expect(view.service.setDocumentIcon).toHaveBeenCalledExactlyOnceWith(first, "1f4dd");
        expect(view.windows.openDocument).not.toHaveBeenCalled();
    });
    it("opens the same grouped note actions from the card preview and the more button", async () => {
        const view = fixture();
        const card = view.target.querySelector(`[data-note-id="${first}"]`)!;
        const preview = card.querySelector(".sn-manager-preview")!;
        const rightClick = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: 114, clientY: 86 });
        preview.dispatchEvent(rightClick);
        expect(rightClick.defaultPrevented).toBe(true);
        expect(view.windows.openDocument).not.toHaveBeenCalled();
        const contextMenu = lastMenu();
        expect(contextMenu.position).toEqual({ x: 114, y: 86 });
        expect(contextMenu.items).toMatchObject([
            { label: copy["sticky.noteMenu.open"], icon: "iconFile" },
            { label: copy["sticky.openFloating"], icon: "iconOpenWindow" },
            { label: copy["sticky.openPanel"], icon: "iconOpen" },
            { type: "separator" },
            { label: copy["manager.star"], icon: "iconStar" },
            { label: copy["sticky.color"], icon: "iconTheme", type: "submenu" },
            { type: "separator" },
            { label: copy["sticky.rename"], icon: "iconEdit" },
            { label: copy["sticky.documentIcon"], icon: "iconEmoji" },
            { label: copy["sticky.documentTags"], icon: "iconTags" },
            { type: "separator" },
            { label: copy["sticky.archive"], icon: "iconInbox" },
            { label: copy["sticky.detach"], icon: "iconMove" },
            { label: copy["sticky.deleteDocument"], icon: "iconTrashcan", warning: true },
        ]);
        const colorItems = contextMenu.items.find((item: { label: string }) => item.label === copy["sticky.color"]).submenu;
        expect(colorItems.find((item: { checked?: boolean }) => item.checked).label).toBe(copy["sticky.color.green"]);

        preview.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, button: 2, clientX: 212, clientY: 31 }));
        expect(contextMenu.isOpen).toBe(false);
        const reopened = lastMenu();
        expect(reopened.position).toEqual({ x: 212, y: 31 });
        reopened.items.find((item: { label: string }) => item.label === copy["manager.star"]).click();
        reopened.close();
        await settle();
        expect(view.service.update).toHaveBeenCalledExactlyOnceWith(first, { managerPinned: true });

        button(card, copy["manager.more"]).click();
        const buttonMenu = lastMenu();
        const menuOrder = (menu: typeof contextMenu) => menu.items.map((item: { label?: string; type?: string }) => item.label ?? item.type);
        expect(menuOrder(buttonMenu)).toEqual(menuOrder(contextMenu));
        buttonMenu.items.find((item: { label: string }) => item.label === copy["sticky.openPanel"]).click();
        expect(view.windows.locate).toHaveBeenCalledExactlyOnceWith(first, "in-app");
    });
    it.each([
        { archived: false, native: false, actions: ["sticky.openPanel", "sticky.archive"] },
        { archived: true, native: true, actions: ["sticky.unarchive"] },
    ])("shows applicable card actions with archived=$archived and native=$native", ({ archived, native, actions }) => {
        const view = fixture(native);
        if (archived) {
            view.publish({ status: "ready", refreshing: false, stale: false, data: [{ ...view.notes[0], archived: true }] });
            chooseOption(selectTrigger(view.target, copy["sticky.scope"]), "archived");
        }
        const card = view.target.querySelector(`[data-note-id="${first}"]`)!;
        card.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, button: 2 }));
        const labels = lastMenu().items.map((item: { label?: string }) => item.label);
        for (const key of ["sticky.openFloating", "sticky.openPanel", "sticky.archive", "sticky.unarchive"]) {
            expect(labels.includes(copy[key])).toBe(actions.includes(key));
        }
    });
    it("opens document tag editing through the card menu and releases dialogs", async () => {
        const closeFirst = vi.fn(), closeSecond = vi.fn();
        vi.mocked(svelteDialog).mockReturnValueOnce({ close: closeFirst } as ReturnType<typeof svelteDialog>)
            .mockReturnValueOnce({ close: closeSecond } as ReturnType<typeof svelteDialog>);
        const view = fixture();
        await cardMenu(view.target.querySelector(`[data-note-id="${first}"]`)!, copy["sticky.documentTags"]);
        expect(svelteDialog).toHaveBeenNthCalledWith(1, expect.objectContaining({ title: copy["sticky.documentTags"], component: DocumentTags,
            props: expect.objectContaining({ id: first, service: view.service, onclose: expect.any(Function) }) }));
        await cardMenu(view.target.querySelector(`[data-note-id="${second}"]`)!, copy["sticky.documentTags"]);
        expect(closeFirst).toHaveBeenCalledTimes(1);
        expect(svelteDialog).toHaveBeenNthCalledWith(2, expect.objectContaining({ component: DocumentTags, props: expect.objectContaining({ id: second }) }));
        await unmount(instances.pop()!); expect(closeSecond).toHaveBeenCalledTimes(1);
        expect(view.service.documentTags).not.toHaveBeenCalled(); expect(view.service.updateDocumentTags).not.toHaveBeenCalled();
        expect(view.watch).toHaveBeenCalledTimes(1); expect(view.service.invalidate).not.toHaveBeenCalled();
    });
    it.each([
        ["Win32", {}, "desktop", "CTRL"], ["Win32", { ctrlKey: true }, "in-app", "CTRL"],
        ["MacIntel", { metaKey: true }, "in-app", "⌘"],
    ] as const)("shows the %s shortcut and floats a click with %j on %s", async (platform, modifiers, surface, shortcut) => {
        const platformMock = vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
        try {
            const view = fixture(), card = view.target.querySelector(`[data-note-id="${first}"]`)!;
            const title = card.querySelector<HTMLButtonElement>(".sn-sticky-list__open")!;
            expect(title.getAttribute("aria-label")).toContain(`桌面悬浮 · 思源内悬浮（${shortcut} + 点击）`);
            expect(button(card, copy["sticky.noteMenu.open"]).getAttribute("aria-label")).toContain(`${shortcut}：后台页签`);
            title.dispatchEvent(new MouseEvent("click", { ...modifiers, bubbles: true })); await settle();
            expect(view.windows.locate).toHaveBeenCalledExactlyOnceWith(first, surface);
            expect(view.windows.openDocument).not.toHaveBeenCalled();
        } finally {
            platformMock.mockRestore();
        }
    });
    it("locates from the drawer title and handles docking independently on each side", async () => {
        const view = fixture(), drawer = openDrawer(view.target), row = windowRow(drawer, first);
        const title = row.querySelector<HTMLButtonElement>(".sn-window-row-title")!;
        expect(title.getAttribute("aria-label")).toContain("Screen A");
        expect(title.classList.contains("ariaLabel")).toBe(true); title.click(); await settle();
        expect(view.windows.locate).toHaveBeenLastCalledWith(first, "desktop");
        expect(drawer.hasAttribute("inert")).toBe(false);
        button(row, copy["sticky.dock.collapse"]).click(); await settle();
        expect(view.windows.dockSurface).toHaveBeenLastCalledWith(first, "desktop");
        location(drawer, "in-app").click(); flushSync();
        expect(row.dataset.state).toBe("docked");
        button(row, copy["manager.show"]).click(); await settle();
        expect(view.windows.locate).toHaveBeenLastCalledWith(first, "in-app");
        title.click(); await settle();
        expect(view.windows.locate).toHaveBeenLastCalledWith(first, "in-app");
        expect(drawer.hasAttribute("inert")).toBe(true);
        expect(view.watch).toHaveBeenCalledTimes(1); expect(view.service.invalidate).not.toHaveBeenCalled();
    });
    it("keeps the library cards and scroll position through window events and drawer operations", async () => {
        const view = fixture();
        const library = view.target.querySelector<HTMLElement>(".sn-sticky-list")!;
        const trigger = library.querySelector<HTMLButtonElement>(".sn-window-drawer-trigger")!;
        const rows = view.target.querySelector<HTMLElement>(".sn-manager-library")!;
        const cards = [...rows.querySelectorAll("article")];
        const search = view.target.querySelector<HTMLInputElement>('input[role="combobox"]')!;
        rows.scrollTop = 40;
        const drawer = openDrawer(view.target);
        expect(library.hasAttribute("inert")).toBe(true);
        setView(view, second, "desktop", "visible");
        const entry = windowRow(drawer, second);
        setView(view, second, "desktop", "docked"); expect(windowRow(drawer, second)).toBe(entry);
        view.windows.closeSurface.mockImplementationOnce(() => setView(view, second, "desktop", "closed"));
        const close = button(entry, copy["sticky.close"]);
        close.focus(); close.click(); await settle();
        expect(windowRow(drawer, second)).toBeNull();
        expect(document.activeElement).toBe(windowRow(drawer, first).querySelector(".sn-window-row-title"));
        const scrim = view.target.querySelector<HTMLButtonElement>(".sn-window-drawer-scrim")!;
        scrim.click();
        expect(drawer.hasAttribute("inert")).toBe(true); expect(scrim.hasAttribute("inert")).toBe(true);
        expect(library.hasAttribute("inert")).toBe(false);
        expect(document.activeElement).toBe(trigger);
        expect([...rows.querySelectorAll("article")]).toEqual(cards); expect(rows.scrollTop).toBe(40);
        expect(view.target.querySelector('input[role="combobox"]')).toBe(search);
        expect(view.watch).toHaveBeenCalledTimes(1); expect(view.service.invalidate).not.toHaveBeenCalled();
        expect(view.target.querySelector(".sn-query-refresh")).toBeNull();
    });
    it("reports failed actions and reflects external window updates while keeping drawer rows keyed", async () => {
        const view = fixture(), drawer = openDrawer(view.target), row = windowRow(drawer, first);
        view.windows.locate.mockRejectedValueOnce(new Error("Could not locate desktop note"));
        row.querySelector<HTMLButtonElement>(".sn-window-row-title")!.click(); await settle();
        expect(drawer.textContent).toContain("Could not locate desktop note");
        location(drawer, "in-app").click(); flushSync();
        view.windows.closeSurface.mockRejectedValueOnce(new Error("Could not close in-app note"));
        button(row, copy["sticky.close"]).click(); await settle();
        expect(row.dataset.state).toBe("docked"); expect(drawer.textContent).toContain("Could not close in-app note");
        setView(view, first, "in-app", "closed");
        expect(row.hidden).toBe(true);
        location(drawer, "desktop").click(); flushSync();
        expect(windowRow(drawer, first)).toBe(row); expect(row.hidden).toBe(false);
        expect(view.watch).toHaveBeenCalledTimes(1); expect(view.service.invalidate).not.toHaveBeenCalled();
    });
    it("batches only eligible windows on the selected side and reports individual failures", async () => {
        const view = fixture(), drawer = openDrawer(view.target);
        const actions = drawer.querySelector(".sn-manager-window-batch")!;
        setView(view, second, "desktop", "opening");
        button(actions, copy["manager.windowBatch.dock"]).click(); await settle();
        expect(view.windows.dockSurface).toHaveBeenCalledExactlyOnceWith(first, "desktop");
        location(drawer, "in-app").click(); flushSync();
        setView(view, second, "in-app", "visible");
        view.windows.closeSurface.mockRejectedValueOnce(new Error("close failed"));
        button(actions, copy["manager.windowBatch.close"]).click(); await settle();
        expect(view.windows.closeSurface.mock.calls).toEqual([[first, "in-app"], [second, "in-app"]]);
        expect(drawer.textContent).toContain(copy["manager.windowBatchFailed"].replace("${failed}", "1"));
        expect(view.watch).toHaveBeenCalledTimes(1); expect(view.service.invalidate).not.toHaveBeenCalled();
    });
    it("filters by tags, matching mode, and untagged from one control", async () => {
        const view = fixture();
        view.publish({ status: "ready", refreshing: false, stale: false, data: view.notes.map((note) => note.id === second ? { ...note, tags: ["shared"] } : note) });
        const controls = view.target.querySelector(".sn-tag-search__controls")!;
        expect([...controls.querySelectorAll('button[aria-haspopup], button[aria-pressed]:not([role])')]).toEqual([
            button(controls, copy["manager.starred"]),
            button(controls, copy["manager.tagsFilter"]),
            button(controls, copy["manager.colorFilter"]),
            selectTrigger(controls, copy["sticky.scope"]),
            selectTrigger(controls, copy["manager.sort"]),
        ]);
        expect(view.target.querySelector('.sn-manager-filter-panel')).toBeNull();
        button(view.target.querySelector(`[data-note-id="${first}"]`)!, "#work#").click(); flushSync(); expect(noteIds(view.target)).toEqual([first]);
        button(view.target.querySelector(`[data-note-id="${first}"]`)!, "#shared#").click(); flushSync(); expect(noteIds(view.target)).toEqual([second, first]);
        button(view.target, copy["manager.tagsFilter"]).click(); await settle();
        const popup = view.target.querySelector('.sn-tag-search__popup[role="dialog"]')!;
        const mode = selectTrigger(popup, copy["manager.tagMode"]);
        expect(selectedValue(mode)).toBe("or"); chooseOption(mode, "and"); expect(noteIds(view.target)).toEqual([first]);
        expect(view.target.querySelectorAll(".sn-tag-search__chip")).toHaveLength(2);
        checkbox(popup, copy["manager.untagged"]).click(); flushSync(); expect(noteIds(view.target)).toEqual([]);
        expect(view.target.querySelectorAll(".sn-tag-search__chip")).toHaveLength(1);
        button(popup, "#work").click(); await settle(); expect(noteIds(view.target)).toEqual([first]);
        expect(checkbox(popup, copy["manager.untagged"]).checked).toBe(false);
        button(view.target, copy["manager.clearAll"]).click(); flushSync();
        expect(selectedValue(mode)).toBe("or"); expect(noteIds(view.target)).toEqual([second, first]);
        expect(view.watch).toHaveBeenCalledTimes(1); expect(view.service.invalidate).not.toHaveBeenCalled();
    });
    function openColorMenu(target: HTMLElement) {
        const trigger = button(target, copy["manager.colorFilter"]);
        trigger.click(); flushSync();
        const menu = document.getElementById(trigger.getAttribute("aria-controls")!)!;
        return { trigger, menu };
    }
    it("shows the paper colors in the native card menu and marks the current color", async () => {
        const view = fixture();
        const card = view.target.querySelector(`[data-note-id="${first}"]`)!;
        const otherCard = view.target.querySelector(`[data-note-id="${second}"]`)!;
        const grid = view.target.querySelector<HTMLElement>(".sn-manager-library")!;
        grid.scrollTop = 70;
        let finishSaving!: () => void;
        view.service.update.mockImplementationOnce(() => new Promise<void>((resolve) => { finishSaving = resolve; }));
        button(card, copy["sticky.color"]).click(); flushSync();
        const menu = lastMenu();
        const options = menu.items.map((item: { bind: (element: HTMLElement) => void }) => {
            const element = document.createElement("button");
            item.bind(element);
            return element;
        }) as HTMLButtonElement[];
        expect(options.map((option) => option.dataset.color)).toEqual(STICKY_COLORS);
        expect(options.every((option) => option.matches(".sn-sticky-paper.sn-sticky-color-option[role=menuitemradio]"))).toBe(true);
        expect(options.filter((option) => option.getAttribute("aria-checked") === "true").map((option) => option.dataset.color)).toEqual(["green"]);
        menu.items.find((item: { label: string }) => item.label === copy["sticky.color.blue"]).click();
        menu.close(); flushSync();
        expect(view.service.update).toHaveBeenCalledExactlyOnceWith(first, { color: "blue" });
        expect(button(otherCard, copy["sticky.color"]).disabled).toBe(false);
        expect(button(otherCard, copy["manager.star"]).getAttribute("aria-disabled")).toBe("false");
        finishSaving(); await settle();
        view.publish({ status: "ready", refreshing: true, stale: false });
        view.publish({ status: "ready", refreshing: false, stale: false, data: view.notes.map((note) => note.id === first ? { ...note, color: "blue" } : note) });
        expect(card.getAttribute("data-color")).toBe("blue");
        expect([...grid.querySelectorAll("article")]).toEqual([otherCard, card]);
        expect(grid.scrollTop).toBe(70);
    });
    it("toggles all colors and individual colors without dismissing the menu", () => {
        const view = fixture();
        const { trigger, menu } = openColorMenu(view.target);
        const all = button(menu, copy["manager.colorsAll"]);
        const options = [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitemcheckbox"]')].filter((option) => option !== all);
        const checked = () => options.filter((option) => option.getAttribute("aria-checked") === "true").map((option) => option.textContent?.trim());
        const colorNames = STICKY_COLORS.map((color) => copy[`sticky.color.${color}`]);
        expect([...menu.querySelectorAll("button")]).toEqual([all, ...options]);
        expect(options.filter((option) => option.classList.contains("sn-sticky-color-option")).map((option) => option.dataset.color)).toEqual(STICKY_COLORS);
        expect(checked()).toEqual(colorNames);
        expect(all.getAttribute("aria-checked")).toBe("true");

        all.click(); flushSync();
        expect(checked()).toEqual([]);
        expect(noteIds(view.target)).toEqual([]);
        expect(trigger.textContent?.trim()).toBe(copy["manager.colorsNone"]);
        button(menu, copy["sticky.color.green"]).click(); flushSync();
        expect(noteIds(view.target)).toEqual([first]);
        expect(trigger.querySelector(".sn-dropdown__swatch")?.getAttribute("data-color")).toBe("green");
        button(menu, copy["sticky.color.blue"]).click(); flushSync();
        expect(noteIds(view.target)).toEqual([second, first]);
        expect(trigger.querySelector(".sn-dropdown__swatch")).toBeNull();
        expect(all.getAttribute("aria-checked")).toBe("mixed");

        button(menu, copy["sticky.color.green"]).click(); flushSync();
        expect(checked()).toEqual([copy["sticky.color.blue"]]);
        expect(noteIds(view.target)).toEqual([second]);
        all.click(); flushSync();
        expect(checked()).toEqual(colorNames);
        expect(noteIds(view.target)).toEqual([second, first]);
        expect(trigger.getAttribute("aria-expanded")).toBe("true");

        all.click(); flushSync();
        expect(checked()).toEqual([]);
        trigger.click(); flushSync();
        button(view.target, copy["common.clearFilter"]).click(); flushSync();
        expect(trigger.textContent?.trim()).toBe(copy["manager.colorsAll"]);
        expect(noteIds(view.target)).toEqual([second, first]);
    });
    it("combines colors with tags, starred notes and scope while keeping the filter and cards through refresh", () => {
        const view = fixture();
        const unstarred = "20261117000000-ccccccc", archived = "20261117000000-ddddddd";
        const data = [
            { ...view.notes[0], managerPinned: true },
            { ...view.notes[1], tags: ["work"], managerPinned: true },
            { ...view.notes[0], id: unstarred },
            { ...view.notes[0], id: archived, archived: true, managerPinned: true },
        ];
        view.publish({ status: "ready", refreshing: false, stale: false, data });
        const { trigger, menu } = openColorMenu(view.target);
        button(menu, copy["manager.colorsAll"]).click(); flushSync();
        button(menu, copy["sticky.color.green"]).click(); flushSync();
        button(menu, copy["sticky.color.yellow"]).click(); flushSync();
        trigger.click(); flushSync();
        expect(noteIds(view.target)).toEqual([first, unstarred]);
        const firstCard = view.target.querySelector(`[data-note-id="${first}"]`)!;
        button(firstCard, "#work#").click(); flushSync();
        button(view.target, copy["manager.starred"]).click(); flushSync();
        expect(noteIds(view.target)).toEqual([first]);
        chooseOption(selectTrigger(view.target, copy["sticky.scope"]), "archived");
        expect(noteIds(view.target)).toEqual([archived]);
        expect(view.target.querySelector(`[data-note-id="${archived}"]`)).toBeTruthy();

        view.publish({ status: "loading", refreshing: true, stale: false });
        expect(noteIds(view.target)).toEqual([archived]);
        view.publish({ status: "ready", refreshing: false, stale: false,
            data: data.map((note) => note.id === archived ? { ...note, color: "blue" } : note) });
        expect(noteIds(view.target)).toEqual([]);
        expect(trigger.textContent?.trim()).toBe(copy["manager.colorsSelected"].replace("${count}", "2"));
        expect(view.target.querySelector(`[data-note-id="${archived}"]`)).toBeNull();
        expect(view.target.querySelector(`[data-note-id="${first}"]`)).toBeNull();
        expect(view.watch).toHaveBeenCalledTimes(1);
        expect(view.service.invalidate).not.toHaveBeenCalled();
    });
    it("updates tags and available choices without replacing cards or search inputs on refresh", () => {
        const view = fixture(), rows = view.target.querySelector<HTMLElement>(".sn-sticky-list__rows")!;
        const firstRow = view.target.querySelector(`[data-note-id="${first}"]`)!, secondRow = view.target.querySelector(`[data-note-id="${second}"]`)!;
        const search = view.target.querySelector('input[role="combobox"]'); rows.scrollTop = 62;
        view.publish({ status: "loading", refreshing: true, stale: false });
        expect(view.target.querySelector(`[data-note-id="${first}"]`)).toBe(firstRow);
        view.publish({ status: "ready", refreshing: false, stale: false, data: view.notes.map((note) => note.id === first ? { ...note, tags: ["updated"] } : note) });
        expect(view.target.querySelector(`[data-note-id="${first}"]`)).toBe(firstRow); expect(view.target.querySelector(`[data-note-id="${second}"]`)).toBe(secondRow);
        expect(view.target.querySelector('input[role="combobox"]')).toBe(search);
        expect(firstRow.textContent).toContain("updated"); expect(firstRow.textContent).not.toContain("work");
        expect(view.target.querySelector('[role="listbox"]')!.textContent).toContain("updated"); expect(view.target.querySelector('[role="listbox"]')!.textContent).not.toContain("work");
        expect(rows.scrollTop).toBe(62); button(firstRow, "#updated#").click(); flushSync(); expect(noteIds(view.target)).toEqual([first]);
        expect(view.watch).toHaveBeenCalledTimes(1); expect(view.service.invalidate).not.toHaveBeenCalled();
    });
    it("updates drawer eligibility from lightweight events and unsubscribes when unmounted", async () => {
        const view = fixture(), drawer = openDrawer(view.target);
        const show = drawer.querySelector<HTMLButtonElement>('[data-window-action="show"]')!;
        const dock = drawer.querySelector<HTMLButtonElement>('[data-window-action="dock"]')!;
        const close = drawer.querySelector<HTMLButtonElement>('[data-window-action="close"]')!;
        for (const [state, eligible] of [
            ["visible", [false, true, true]], ["opening", [false, false, false]],
            ["minimized", [true, false, true]], ["docked", [true, false, true]], ["closed", [false, false, false]],
        ] as const) {
            setView(view, first, "desktop", state);
            expect([!show.disabled, !dock.disabled, !close.disabled]).toEqual(eligible);
        }
        expect(view.watch).toHaveBeenCalledTimes(1); expect(view.service.invalidate).not.toHaveBeenCalled();
        await unmount(instances.pop()!); expect(view.listeners.size).toBe(0);
    });
    it("lists an ordinary floating document from its window cache without querying other notes", () => {
        const view = fixture();
        const ordinary = "20261117000000-ccccccc";
        const archived = "20261117000000-ddddddd";
        const captureGroup = vi.fn(() => [
            { id: first, surface: "desktop" }, { id: ordinary, surface: "desktop" },
            { id: ordinary, surface: "in-app" }, { id: archived, surface: "desktop" },
        ]);
        const windowNote = vi.fn((id: string) => ({
            ...view.notes[0], id, title: id === ordinary ? "Ordinary document" : "Archived document",
            archived: true, isSticky: id !== ordinary,
        }));
        Object.assign(view.windows, { captureGroup, windowNote });
        const surfaces = vi.spyOn(view.windows, "surfaces");
        setView(view, ordinary, "desktop", "visible");
        const drawer = openDrawer(view.target);
        expect(drawer.querySelectorAll(".sn-window-row:not([hidden])")).toHaveLength(2);
        expect(windowRow(drawer, ordinary).textContent).toContain("Ordinary document");
        expect(windowRow(drawer, archived)).toBeNull();
        expect(surfaces).not.toHaveBeenCalledWith(second);
        expect(view.target.querySelector(`[data-note-id="${ordinary}"]`)).toBeNull();
        expect(view.watch).toHaveBeenCalledTimes(1); expect(view.service.invalidate).not.toHaveBeenCalled();
    });
    it("shows only in-app management in browsers", async () => {
        const view = fixture(false);
        const drawer = openDrawer(view.target);
        expect(location(drawer, "desktop")).toBeUndefined();
        expect(location(drawer, "in-app").getAttribute("aria-pressed")).toBe("true");
        button(drawer, copy["manager.closeWindowManager"]).click(); flushSync();
        const card = view.target.querySelector(`[data-note-id="${first}"]`)!;
        const title = card.querySelector<HTMLButtonElement>(".sn-sticky-list__open")!;
        expect(title.getAttribute("aria-label")).toContain("思源内悬浮");
        title.click(); await settle();
        expect(view.windows.locate).toHaveBeenCalledExactlyOnceWith(first, "in-app");
        button(view.target, copy["manager.create"]).click(); await settle();
        expect(view.create).toHaveBeenCalledExactlyOnceWith("in-app");
    });
    it("exposes settings directly without an extra page menu", () => {
        const view = fixture();
        button(view.target.querySelector(".sn-manager-heading")!, copy["sticky.settings"]).click();
        expect(view.settings).toHaveBeenCalledExactlyOnceWith("sticky"); expect(menus).toHaveLength(0);
    });
    it("selects an inline hash suggestion as a tag while leaving the remaining text searchable", async () => {
        const view = fixture(), input = view.target.querySelector<HTMLInputElement>('input[role="combobox"]')!;
        input.value = "Alpha #wo"; input.setSelectionRange(input.value.length, input.value.length);
        input.dispatchEvent(new InputEvent("input", { bubbles: true })); await settle();
        expect(input.getAttribute("aria-expanded")).toBe("true");
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); await settle();
        expect(input.value).toBe("Alpha "); expect(noteIds(view.target)).toEqual([first]);
        expect(view.target.querySelector(".sn-tag-search__chip")!.textContent).toContain("work");
        expect(view.windows.openPanel).not.toHaveBeenCalled(); expect(view.watch).toHaveBeenCalledTimes(1);
    });
    it("moves the existing card to the top on starring and restores its order on unstarring", async () => {
        const view = fixture(), row = view.target.querySelector(`[data-note-id="${first}"]`)!;
        const otherRow = view.target.querySelector(`[data-note-id="${second}"]`)!;
        const star = button(row, copy["manager.star"]);
        const grid = view.target.querySelector<HTMLElement>(".sn-manager-library")!;
        grid.scrollTop = 50;
        let finishSaving!: () => void;
        view.service.update.mockImplementationOnce(() => new Promise<void>((resolve) => { finishSaving = resolve; }));
        star.focus(); star.click(); flushSync();
        expect(star.getAttribute("aria-disabled")).toBe("true");
        expect(document.activeElement).toBe(star);
        expect(button(otherRow, copy["manager.star"]).disabled).toBe(false);
        expect(noteIds(view.target)).toEqual([second, first]);
        star.click();
        expect(view.service.update).toHaveBeenCalledExactlyOnceWith(first, { managerPinned: true }); expect(view.windows.pin).not.toHaveBeenCalled();
        finishSaving(); await settle();
        view.publish({ status: "ready", refreshing: false, stale: false, data: view.notes.map((note) => note.id === first ? { ...note, managerPinned: true } : note) });
        await settle();
        expect(noteIds(view.target)).toEqual([first, second]); expect(view.target.querySelector(`[data-note-id="${first}"]`)).toBe(row);
        expect(document.activeElement).toBe(star); expect(grid.scrollTop).toBe(50);
        chooseOption(selectTrigger(view.target, copy["manager.sort"]), "title-desc");
        expect(noteIds(view.target)).toEqual([first, second]);
        expect(view.target.querySelector('[data-section="pinned"]')).toBeNull();
        button(view.target, copy["manager.starred"]).click(); flushSync(); expect(noteIds(view.target)).toEqual([first]);
        button(row, copy["manager.unstar"]).click(); await settle(); expect(view.service.update).toHaveBeenLastCalledWith(first, { managerPinned: false });
        view.publish({ status: "ready", refreshing: false, stale: false, data: view.notes });
        expect(noteIds(view.target)).toEqual([]);
        button(view.target, copy["manager.starred"]).click(); flushSync(); expect(noteIds(view.target)).toEqual([second, first]);
        expect(view.watch).toHaveBeenCalledTimes(1); expect(view.windows.pin).not.toHaveBeenCalled();
    });
    it("leaves the card in place and allows retry when saving its star fails", async () => {
        const view = fixture(), row = view.target.querySelector(`[data-note-id="${first}"]`)!;
        const star = button(row, copy["manager.star"]);
        view.service.update.mockRejectedValueOnce(new Error("Could not save star"));
        star.click(); await settle();
        expect(view.target.textContent).toContain("Could not save star");
        expect(noteIds(view.target)).toEqual([second, first]);
        expect(star.getAttribute("aria-disabled")).toBe("false");
        star.click(); await settle();
        expect(view.service.update).toHaveBeenCalledTimes(2);
        expect(view.target.textContent).not.toContain("Could not save star");
    });
    it("shows details for a docked note inline without expanding or locating the window", () => {
        const view = fixture();
        const preview = `First body ${"long preview ".repeat(40)}end`;
        view.publish({ status: "ready", refreshing: false, stale: false, data: view.notes.map((note) => note.id === first ? { ...note, summary: preview } : note) });
        const drawer = openDrawer(view.target);
        location(drawer, "in-app").click(); flushSync();
        const row = windowRow(drawer, first);
        const disclosure = row.querySelector<HTMLButtonElement>(".sn-window-disclosure")!;
        const details = row.querySelector<HTMLElement>(".sn-window-row-details")!;
        expect(details.hidden).toBe(true); expect(disclosure.getAttribute("aria-expanded")).toBe("false");
        disclosure.click(); flushSync();
        expect(details.hidden).toBe(false); expect(details.textContent).toContain(preview);
        expect(details.textContent).toContain("shared"); expect(details.textContent).toContain("/Notes/Alpha");
        expect(details.querySelectorAll("time")).toHaveLength(2); expect(row.dataset.state).toBe("docked");
        disclosure.click(); flushSync();
        expect(details.hidden).toBe(true); expect(windowRow(drawer, first)).toBe(row);
        expect(view.windows.locate).not.toHaveBeenCalled(); expect(view.windows.dockSurface).not.toHaveBeenCalled();
        expect(view.watch).toHaveBeenCalledTimes(1);
    });
    it("retains selection across sorting, filtering and data refresh, then reports partial batch failures", async () => {
        const view = fixture(); button(view.target, copy["manager.select"]).click(); flushSync();
        const firstRow = view.target.querySelector(`[data-note-id="${first}"]`)!;
        firstRow.querySelector<HTMLButtonElement>(".sn-sticky-list__open")!.click(); flushSync();
        chooseOption(selectTrigger(view.target, copy["manager.sort"]), "title-asc");
        searchFor(view.target, "Beta"); checkbox(view.target.querySelector(".sn-manager-batch")!, copy["manager.selectAll"]).click(); flushSync();
        expect(view.target.querySelector(".sn-manager-batch-count")!.textContent).toContain("2");
        searchFor(view.target, "");
        view.publish({ status: "loading", refreshing: true, stale: false });
        expect(view.target.querySelector(".sn-manager-batch-count")!.textContent).toContain("2"); expect(view.target.querySelector(`[data-note-id="${first}"]`)).not.toBeNull();
        view.service.batchArchive.mockResolvedValueOnce({ succeeded: [first], changed: [first], failed: [{ id: second, error: new Error("offline") }] });
        button(view.target.querySelector(".sn-manager-batch")!, copy["manager.batchArchive"]).click(); await settle();
        expect(view.service.batchArchive).toHaveBeenCalledExactlyOnceWith([first, second], true); expect(view.windows.close).toHaveBeenCalledExactlyOnceWith(first);
        expect(view.target.querySelector(".sn-manager-batch-count")!.textContent).toContain("1");
        expect(view.target.textContent).toContain(copy["manager.batchFailed"].replace("${success}", "1").replace("${failed}", "1"));
        expect(view.target.querySelector(`[data-note-id="${second}"]`)!.getAttribute("data-selected")).toBe("true");
        expect(view.watch).toHaveBeenCalledTimes(1); expect(view.service.invalidate).not.toHaveBeenCalled(); expect(view.windows.openPanel).not.toHaveBeenCalled();
        button(view.target, copy["manager.undoArchive"]).click(); await settle();
        expect(view.service.batchArchive).toHaveBeenLastCalledWith([first], false);
        expect(view.target.querySelector(`[data-note-id="${second}"]`)!.getAttribute("data-selected")).toBe("true");
    });
    it("undoes a single archive and confirms the restore without opening a window", async () => {
        const view = fixture(), row = view.target.querySelector(`[data-note-id="${first}"]`)!;
        await cardMenu(row, copy["sticky.archive"]);
        expect(view.service.batchArchive).toHaveBeenCalledExactlyOnceWith([first], true);
        expect(view.windows.close).toHaveBeenCalledExactlyOnceWith(first);
        expect(view.target.querySelector(".sn-manager-archive-status")!.textContent).toContain(copy["manager.archivedOne"]);
        button(view.target, copy["manager.undoArchive"]).click(); await settle();
        expect(view.service.batchArchive).toHaveBeenLastCalledWith([first], false);
        expect(view.target.querySelector(".sn-manager-archive-status")!.textContent).toContain(copy["manager.archiveUndone"]);
        expect(button(view.target, copy["manager.undoArchive"])).toBeUndefined();
        expect(view.windows.locate).not.toHaveBeenCalled(); expect(view.windows.openPanel).not.toHaveBeenCalled();
        button(view.target.querySelector(".sn-manager-archive-status")!, copy["common.close"]).click(); flushSync();
        expect(view.target.querySelector(".sn-manager-archive-status")).toBeNull();
    });
    it("leaves previously archived notes archived when undoing a mixed batch", async () => {
        const view = fixture();
        view.publish({ status: "ready", refreshing: false, stale: false, data: view.notes.map((note) => ({ ...note, archived: note.id === second })) });
        chooseOption(selectTrigger(view.target, copy["sticky.scope"]), "all");
        button(view.target, copy["manager.select"]).click(); flushSync();
        const batch = view.target.querySelector(".sn-manager-batch")!;
        checkbox(batch, copy["manager.selectAll"]).click(); flushSync();
        view.service.batchArchive.mockResolvedValueOnce({ succeeded: [second, first], changed: [first], failed: [] });
        button(batch, copy["manager.batchArchive"]).click(); await settle();
        expect(view.service.batchArchive).toHaveBeenCalledExactlyOnceWith([second, first], true);
        expect(view.windows.close).toHaveBeenCalledExactlyOnceWith(first);
        button(view.target, copy["manager.undoArchive"]).click(); await settle();
        expect(view.service.batchArchive).toHaveBeenLastCalledWith([first], false);
    });
    it("retries only the notes that failed to restore during undo", async () => {
        const view = fixture();
        button(view.target, copy["manager.select"]).click(); flushSync();
        const batch = view.target.querySelector(".sn-manager-batch")!;
        checkbox(batch, copy["manager.selectAll"]).click(); flushSync();
        button(batch, copy["manager.batchArchive"]).click(); await settle();
        const undo = button(view.target, copy["manager.undoArchive"]);
        view.service.batchArchive.mockResolvedValueOnce({ succeeded: [first], changed: [first], failed: [{ id: second, error: new Error("offline") }] });
        undo.click(); await settle();
        expect(view.service.batchArchive).toHaveBeenLastCalledWith([second, first], false);
        expect(view.target.querySelector(".sn-manager-archive-status")!.textContent).toContain(copy["manager.archiveUndoFailed"].replace("${success}", "1").replace("${failed}", "1"));
        undo.click(); await settle();
        expect(view.service.batchArchive.mock.calls).toEqual([[[second, first], true], [[second, first], false], [[second], false]]);
        expect(view.target.querySelector(".sn-manager-archive-status")!.textContent).toContain(copy["manager.archiveUndone"]);
    });
    it("unarchives selected notes without closing their windows and opens a batch tag dialog", async () => {
        const close = vi.fn(); vi.mocked(svelteDialog).mockReturnValueOnce({ close } as ReturnType<typeof svelteDialog>);
        const view = fixture(); button(view.target, copy["manager.select"]).click(); flushSync();
        checkbox(view.target.querySelector(".sn-manager-batch")!, copy["manager.selectAll"]).click(); flushSync();
        button(view.target.querySelector(".sn-manager-batch")!, copy["manager.batchTags"]).click(); await settle();
        expect(svelteDialog).toHaveBeenCalledWith(expect.objectContaining({ component: BatchTags, props: expect.objectContaining({ ids: [second, first], service: view.service }) }));
        button(view.target.querySelector(".sn-manager-batch")!, copy["manager.batchUnarchive"]).click(); await settle();
        expect(view.service.batchArchive).toHaveBeenCalledExactlyOnceWith([second, first], false); expect(view.windows.close).not.toHaveBeenCalled();
        button(view.target, copy["manager.exitSelection"]).click(); flushSync(); expect(view.target.querySelector(".sn-manager-batch")).toBeNull();
        await unmount(instances.pop()!); expect(close).toHaveBeenCalledTimes(1);
    });
    it.each([true, false])("confirms the batch scope and keeps failures selected (detach %s)", async (detach) => {
        const view = fixture();
        const plan = [{ id: first, descendants: ["extra"], selected: [first] }, { id: second, descendants: [], selected: [second] }];
        view.service.planDocumentRemoval.mockResolvedValue(plan);
        const result = { succeeded: [first], failed: [{ id: second, error: new Error("offline") }] };
        view.service.batchDetach.mockResolvedValue(result);
        view.service.removeDocumentGroups.mockResolvedValue({ ...result, removed: new Set([first, "extra"]) });
        button(view.target, copy["manager.select"]).click(); flushSync();
        const batch = view.target.querySelector(".sn-manager-batch")!;
        const action = button(batch, copy[detach ? "sticky.detach" : "sticky.deleteDocument"]);
        expect(action.disabled).toBe(true);
        checkbox(batch, copy["manager.selectAll"]).click(); flushSync();
        action.click(); await settle();
        const prompt = vi.mocked(confirmDialog).mock.calls[0][0];
        expect((prompt.content as HTMLElement).textContent).toContain(copy[detach ? "manager.batchDetachConfirm" : "manager.batchDeleteConfirm"].replace("${count}", "2"));
        if (!detach) expect((prompt.content as HTMLElement).querySelector("strong")?.textContent).toBe(copy["sticky.deleteDocumentChildren"].replace("${count}", "1"));
        prompt.cancel?.();
        expect(view.service.batchDetach).not.toHaveBeenCalled();
        expect(view.service.removeDocumentGroups).not.toHaveBeenCalled();
        action.click(); await settle(); vi.mocked(confirmDialog).mock.calls[1][0].confirm?.(); await settle();
        if (detach) {
            expect(view.service.batchDetach).toHaveBeenCalledExactlyOnceWith([second, first]);
            expect(view.windows.close).not.toHaveBeenCalled();
        } else {
            expect(view.service.removeDocumentGroups).toHaveBeenCalledExactlyOnceWith(plan);
            expect(view.windows.close.mock.calls.flat()).toEqual([first, "extra"]);
        }
        expect(batch.querySelector(".sn-manager-batch-count")!.textContent).toContain("1");
        expect(view.target.querySelector(`[data-note-id="${second}"]`)!.getAttribute("data-selected")).toBe("true");
    });
    it.each([true, false])("clearly distinguishes detaching from deleting the document (detach %s)", async (detach) => {
        const view = fixture(), row = view.target.querySelector(`[data-note-id="${first}"]`)!;
        await cardMenu(row, copy[detach ? "sticky.detach" : "sticky.deleteDocument"]);
        const args = vi.mocked(confirmDialog).mock.calls[0][0];
        expect(args.title).toBe(copy[detach ? "sticky.detach" : "sticky.deleteDocument"]);
        expect((args.content as HTMLElement).textContent).toBe(copy[detach ? "sticky.detachConfirm" : "sticky.deleteDocumentConfirm"].replace("${title}", "Alpha"));
        expect(view.service.detach).not.toHaveBeenCalled(); expect(view.service.remove).not.toHaveBeenCalled();
        args.confirm?.(); await settle();
        if (detach) { expect(view.service.detach).toHaveBeenCalledExactlyOnceWith(first); expect(view.service.remove).not.toHaveBeenCalled(); expect(view.windows.close).not.toHaveBeenCalled(); }
        else { expect(view.service.remove).toHaveBeenCalledExactlyOnceWith(first, 0); expect(view.service.detach).not.toHaveBeenCalled(); expect(view.windows.close).toHaveBeenCalledExactlyOnceWith(first); }
    });

});
