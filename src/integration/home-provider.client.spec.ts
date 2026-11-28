import { afterEach, describe, expect, it, vi } from "vitest";
import { flushSync } from "svelte";
import type { PluginContext } from "@/context";
import type { QueryState } from "@/data/query-runtime";
import * as dialogs from "@/libs/dialog";
import { floatingClickHint } from "@/sticky/action-hints";
import type { StickyNote } from "@/sticky/model";
import type { StickySurface } from "@/sticky/management";
import { setI18n, t } from "@/i18n";
import copy from "../../public/i18n/zh-CN.json";
import type { HomeConfig, HomeMountContext, HomeWidgetBridge, HomeWidgetInstance, HomeWidgetProvider } from "./home-api";
type MenuEntry = { label: string; disabled?: boolean; click?: () => void; submenu?: MenuEntry[] };
const { menus } = vi.hoisted(() => ({ menus: [] as { items: MenuEntry[]; isOpen: boolean }[] }));
vi.mock("siyuan", () => ({ Menu: class {
    items: MenuEntry[] = []; isOpen = false; element = document.createElement("div");
    constructor(_id?: string, private closeCallback?: () => void) { menus.push(this); }
    addItem(item: MenuEntry) { this.items.push(item); }
    open() { this.isOpen = true; document.body.append(this.element); }
    close() { this.isOpen = false; this.element.remove(); this.closeCallback?.(); }
    showSubMenu() {}
} }));
import { publishHomeProvider } from "./home-provider";
import { StickyHomeCardModel } from "./home-card-model";
import { StickyResources } from "@/data/resources";
import { StickyService } from "@/sticky/service";
const cleanups: (() => void)[] = [];
const settle = async () => { for (let i = 0; i < 5; i++) { await Promise.resolve(); flushSync(); } };
afterEach(async () => {
    for (const cleanup of cleanups.splice(0)) cleanup(); await settle(); document.body.replaceChildren(); menus.splice(0); vi.unstubAllGlobals();
});
const note = (id: string, title: string): StickyNote => ({ id, title, summary: `${title} body`, hpath: `/${title}`, isSticky: true, archived: false, color: "theme", fontSize: null, updated: "20261118000000", tags: [] });
function fixture(desktop = true, mobile = false) {
    setI18n(copy);
    const receives: ((state: QueryState<StickyNote[]>) => void)[] = [];
    const windowListeners = new Set<() => void>();
    const stop = vi.fn();
    const surfaces = new Map<string, StickySurface[]>();
    const ctx = {
        resources: { watch: vi.fn((_source, _query, next) => { receives.push(next); return stop; }) },
        sticky: { service: { source: {}, invalidate: vi.fn(), update: vi.fn(), descendantCount: vi.fn().mockResolvedValue(2), remove: vi.fn() }, create: vi.fn(), windows: {
            supported: desktop, mobile, surfaces: (id: string): StickySurface[] => surfaces.get(id) ?? [
                ...(desktop ? [{ kind: "desktop", state: "closed", pinned: false } as const] : []),
                { kind: "in-app", state: "closed", pinned: false },
            ],
            subscribe(listener: () => void) { windowListeners.add(listener); return () => windowListeners.delete(listener); },
            locate: vi.fn(), dockSurface: vi.fn(), closeSurface: vi.fn(), openDocument: vi.fn(), pin: vi.fn(),
        } }, openManager: vi.fn(), openSettings: vi.fn(),
    } as unknown as PluginContext;
    let provider!: HomeWidgetProvider;
    const unregister = vi.fn();
    const bridge = { registerWidgetProvider: vi.fn((value: HomeWidgetProvider) => { provider = value; return unregister; }) } as unknown as HomeWidgetBridge;
    vi.stubGlobal("siyuanHome", bridge);
    const unpublish = publishHomeProvider(ctx, "syplugin-peek-sticky-notes"); cleanups.push(unpublish);
    function mountCard(config: HomeConfig = {}, mode: HomeMountContext["mode"] = "view") {
        const target = document.createElement("div"); document.body.append(target);
        const abort = new AbortController(), setTitle = vi.fn();
        const instance: HomeWidgetInstance = provider.mount(target, { instanceId: crypto.randomUUID(), mode, signal: abort.signal, setTitle }, config);
        cleanups.push(() => instance.dispose()); flushSync();
        return { target, instance, abort, setTitle };
    }
    const emit = (data: StickyNote[]) => { for (const receive of receives) receive({ status: "ready", refreshing: false, stale: false, data }); flushSync(); };
    return { ctx, bridge, unregister, unpublish, mountCard, emit, receives, stop, surfaces, windowListeners };
}
function button(target: Element, label: string) {
    return [...target.querySelectorAll("button")].find((item) => item.getAttribute("aria-label") === label)!;
}
function openMenu(target: Element, label: string) {
    button(target, label).click(); flushSync();
    return menus[menus.length - 1];
}
function menuLabels(items: MenuEntry[]): string[] {
    return items.flatMap((item) => [item.label, ...menuLabels(item.submenu ?? [])]);
}
function input(target: Element, value: string) {
    const field = target.querySelector("input")!; field.value = value; field.dispatchEvent(new InputEvent("input", { bubbles: true })); flushSync();
}

describe("sticky home DOM provider", () => {
    it("registers immediately and reconnects only when another window-local bridge replaces the old one", () => {
        const test = fixture(); globalThis.dispatchEvent(new Event("siyuan-home-ready"));
        expect(test.bridge.registerWidgetProvider).toHaveBeenCalledOnce();
        const replacement = { registerWidgetProvider: vi.fn(() => vi.fn()) }; vi.stubGlobal("siyuanHome", replacement);
        globalThis.dispatchEvent(new Event("siyuan-home-ready"));
        expect(test.unregister).toHaveBeenCalledOnce(); expect(replacement.registerWidgetProvider).toHaveBeenCalledOnce();
        test.unpublish(); globalThis.dispatchEvent(new Event("siyuan-home-ready")); expect(replacement.registerWidgetProvider).toHaveBeenCalledOnce();
    });

    it("mounts a plugin-owned card and keeps configure drafts independent without mutating input configuration", () => {
        const test = fixture(), config = { search: "" }, card = test.mountCard(config), draft = test.mountCard(config, "configure");
        test.emit([note("one", "Alpha"), note("two", "Beta")]);
        expect(card.setTitle).toHaveBeenCalledWith(copy["sticky.label"]);
        expect(card.target.querySelector(".sn-home-card")).not.toBeNull(); expect(card.target.querySelector('[class*="hm-"]')).toBeNull();
        expect(card.target.querySelector(".sn-home-card__updated time")?.textContent).toBeTruthy();
        input(draft.target, "Alpha");
        expect(draft.target.querySelectorAll("[data-note-id]")).toHaveLength(1); expect(card.target.querySelectorAll("[data-note-id]")).toHaveLength(2);
        expect(draft.instance.exportConfig()).toMatchObject({ config: { search: "Alpha" } }); expect(card.instance.exportConfig()).toMatchObject({ config: { search: "" } }); expect(config.search).toBe("");
    });

    it("refreshes from the toolbar and enables another attempt after a query error", () => {
        const test = fixture(), card = test.mountCard({ search: "Alpha" });
        const refresh = button(card.target, copy["homeProvider.refresh"]);
        expect(refresh.disabled).toBe(true);

        const alpha = note("one", "Alpha");
        test.emit([alpha]);
        expect(refresh.disabled).toBe(false);
        refresh.click();
        expect(test.ctx.sticky.service.invalidate).toHaveBeenCalledExactlyOnceWith(false);

        test.receives[0]({ status: "ready", refreshing: true, stale: false, data: [alpha] }); flushSync();
        expect(refresh.disabled).toBe(true);
        refresh.click();
        expect(test.ctx.sticky.service.invalidate).toHaveBeenCalledTimes(1);

        test.receives[0]({ status: "error", refreshing: false, stale: true, error: new Error("Read failed"), data: [alpha] }); flushSync();
        expect(card.target.textContent).toContain("Read failed");
        expect(card.target.querySelector('[data-note-id="one"]')).not.toBeNull();
        expect(refresh.disabled).toBe(false);
        refresh.click();
        expect(test.ctx.sticky.service.invalidate).toHaveBeenCalledTimes(2);
        expect(card.instance.exportConfig()).toMatchObject({ config: { search: "Alpha" } });
    });

    it("updates document icons in place and falls back when an icon is missing or fails to load", () => {
        const test = fixture(), card = test.mountCard();
        const alpha = { ...note("one", "Alpha"), icon: "1f4cc" };
        const beta = note("two", "Beta");
        test.emit([alpha, beta]);
        const icon = card.target.querySelector('[data-note-id="one"] .sn-home-card__icon')!;
        expect(icon.textContent).toBe("📌");
        expect(card.target.querySelector('[data-note-id="two"] .sn-home-card__icon use')?.getAttribute("href")).toBe("#iconFile");

        test.emit([{ ...alpha, icon: "custom/Paper Clip.png" }, beta]);
        const image = icon.querySelector("img")!;
        expect(image.getAttribute("src")).toBe("/emojis/custom/Paper%20Clip.png");
        image.dispatchEvent(new Event("error")); flushSync();
        expect(icon.querySelector("use")?.getAttribute("href")).toBe("#iconFile");
        test.emit([{ ...alpha, icon: "1f680" }, beta]);
        expect(icon.textContent).toBe("🚀");
        test.emit([{ ...alpha, icon: "" }, beta]);
        expect(icon.querySelector("use")?.getAttribute("href")).toBe("#iconFile");
    });

    it("retains note cards, focus, input and scroll through window events and replacement data", () => {
        const test = fixture(), card = test.mountCard();
        const alpha = { ...note("one", "Alpha"), color: "lavender" as const };
        test.emit([alpha, note("two", "Beta")]);
        input(card.target, "Alpha");
        const rows = card.target.querySelector<HTMLElement>(".sn-home-card__rows")!;
        const row = rows.querySelector<HTMLElement>('article[data-note-id="one"]')!;
        const title = row.querySelector<HTMLButtonElement>(".sn-home-card__note")!;
        const field = card.target.querySelector("input");
        expect(row.dataset.color).toBe("lavender");
        title.focus(); rows.scrollTop = 44;
        for (const receive of test.receives) receive({ status: "loading", refreshing: true, stale: false }); flushSync();
        expect(rows.querySelector('article[data-note-id="one"]')).toBe(row);
        expect(card.target.querySelector("input")).toBe(field); expect(rows.scrollTop).toBe(44);
        expect(document.activeElement).toBe(title); expect(card.target.textContent).not.toContain(copy["common.refreshing"]);
        test.surfaces.set("one", [{ kind: "in-app", state: "docked", pinned: false }]); for (const listener of test.windowListeners) listener(); flushSync();
        expect(row.textContent).toContain(copy["manager.state.docked"]); expect(test.ctx.sticky.service.invalidate).not.toHaveBeenCalled();
        test.emit([{ ...alpha, title: "Alpha revised", summary: "Alpha revised body" }, note("two", "Beta")]);
        expect(card.target.querySelector(".sn-home-card__rows")).toBe(rows);
        expect(rows.querySelector('article[data-note-id="one"]')).toBe(row);
        expect(row.querySelector(".sn-home-card__note")).toBe(title);
        expect(title.textContent).toContain("Alpha revised"); expect(document.activeElement).toBe(title);
        expect(field?.value).toBe("Alpha"); expect(rows.scrollTop).toBe(44);
    });

    it("moves focus between titles without removing the row actions from the tab order", () => {
        const test = fixture(), card = test.mountCard();
        test.emit([note("one", "Alpha"), note("two", "Beta"), note("three", "Gamma")]);
        const list = card.target.querySelector<HTMLElement>(".sn-home-card__rows")!;
        const titles = [...list.querySelectorAll<HTMLButtonElement>(".sn-home-card__note")];
        const actions = [...list.querySelectorAll<HTMLButtonElement>('.sn-home-card__sticky, button[aria-haspopup="menu"]')];
        expect(titles).toHaveLength(3); expect(actions).toHaveLength(6);
        expect([...titles, ...actions].every((control) => control.tabIndex === 0 && !control.disabled)).toBe(true);
        vi.spyOn(list, "getBoundingClientRect").mockReturnValue({ top: 20, bottom: 70 } as DOMRect);
        vi.spyOn(titles[2], "getBoundingClientRect").mockReturnValue({ top: 80, bottom: 110 } as DOMRect);
        const focus = vi.spyOn(titles[2], "focus");
        titles[1].focus();
        titles[1].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); flushSync();
        expect(document.activeElement).toBe(titles[2]);
        expect(focus).toHaveBeenCalledWith({ preventScroll: true }); expect(list.scrollTop).toBe(40);
        vi.spyOn(titles[0], "getBoundingClientRect").mockReturnValue({ top: 10, bottom: 40 } as DOMRect);
        titles[2].dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true, cancelable: true })); flushSync();
        expect(document.activeElement).toBe(titles[0]); expect(list.scrollTop).toBe(30);
        focus.mockClear();
        card.instance.setInteractionBlocked?.(true);
        titles[0].dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true })); flushSync();
        expect(focus).not.toHaveBeenCalled(); expect(list.scrollTop).toBe(30);
    });

    it("opens documents from titles and icons and opens floating notes from the share button", async () => {
        const test = fixture(), card = test.mountCard({ scope: "all", view: "in-app" });
        test.emit([note("one", "Alpha"), { ...note("two", "Beta"), archived: true }]);
        const alpha = card.target.querySelector('[data-note-id="one"]')!;
        const alphaTitle = alpha.querySelector<HTMLButtonElement>(".sn-home-card__note")!;
        const betaTitle = card.target.querySelector<HTMLButtonElement>('[data-note-id="two"] .sn-home-card__note')!;
        const stickyAction = alpha.querySelector<HTMLButtonElement>(".sn-home-card__sticky")!;
        expect(stickyAction.getAttribute("aria-label")).toBe(floatingClickHint(true));
        const { locate, openDocument } = test.ctx.sticky.windows;
        alphaTitle.click(); await settle();
        expect(vi.mocked(openDocument).mock.lastCall?.[0]).toBe("one");
        const modifiers = new MouseEvent("click", { shiftKey: true, altKey: true, bubbles: true });
        alphaTitle.querySelector(".sn-home-card__icon")!.dispatchEvent(modifiers); await settle();
        expect(openDocument).toHaveBeenLastCalledWith("one", modifiers);
        betaTitle.click(); await settle();
        expect(vi.mocked(openDocument).mock.lastCall?.[0]).toBe("two");
        expect(betaTitle.closest("article")?.querySelector(".sn-home-card__sticky")).toBeNull();
        expect(locate).not.toHaveBeenCalled();
        stickyAction.click(); await settle();
        expect(locate).toHaveBeenLastCalledWith("one", "desktop");
        stickyAction.dispatchEvent(new MouseEvent("click", { ctrlKey: true, bubbles: true })); await settle();
        expect(locate).toHaveBeenLastCalledWith("one", "in-app");
        expect(locate).toHaveBeenCalledTimes(2);
        expect(openDocument).toHaveBeenCalledTimes(3);
    });

    it("opens the same actions by right-click and button, and removes unstarred matches", async () => {
        const test = fixture(), card = test.mountCard(), other = test.mountCard();
        const alpha = { ...note("one", "Alpha"), managerPinned: true };
        const beta = note("two", "Beta");
        test.emit([alpha, beta]);
        openMenu(card.target, t("manager.filterTitle")).items.find((item) => item.label === t("homeProvider.starredOnly"))!.click!();
        flushSync();
        expect(card.instance.exportConfig()).toMatchObject({ config: { starred: true } });
        expect(card.target.querySelectorAll("article")).toHaveLength(1);
        expect(other.target.querySelectorAll("article")).toHaveLength(2);
        const actions = openMenu(card.target, t("homeProvider.noteActions", { title: alpha.title }));
        const event = new MouseEvent("contextmenu", { button: 2, clientX: 10, clientY: 24, bubbles: true, cancelable: true });
        card.target.querySelector(".sn-home-card__summary")!.dispatchEvent(event);
        const context = menus[menus.length - 1];
        expect(event.defaultPrevented).toBe(true);
        expect(actions.isOpen).toBe(false);
        expect(menuLabels(context.items)).toEqual(menuLabels(actions.items));
        expect(menuLabels(context.items)).toEqual(expect.arrayContaining([
            t("sticky.openFloating"), t("sticky.openPanel"), t("sticky.color"), t("sticky.rename"),
            t("sticky.documentIcon"), t("sticky.documentTags"), t("sticky.archive"), t("sticky.detach"), t("sticky.deleteDocument"),
        ]));
        context.items.find((item) => item.label === t("manager.unstar"))!.click!();
        await settle();
        expect(test.ctx.sticky.service.update).toHaveBeenCalledExactlyOnceWith("one", { managerPinned: false });
        test.emit([{ ...alpha, managerPinned: false }, beta]);
        expect(card.target.querySelectorAll("article")).toHaveLength(0);
        expect(other.target.querySelectorAll("article")).toHaveLength(2);
        expect(test.ctx.sticky.service.invalidate).not.toHaveBeenCalled();
    });

    it("offers document actions for archived mobile notes and requires confirmation before deletion", async () => {
        const test = fixture(false, true), card = test.mountCard({ scope: "archived" });
        test.emit([{ ...note("one", "Alpha"), archived: true }]);
        const menu = openMenu(card.target, t("homeProvider.noteActions", { title: "Alpha" }));
        expect(menuLabels(menu.items)).toContain(t("sticky.unarchive"));
        expect(menuLabels(menu.items)).not.toContain(t("sticky.openPanel"));
        expect(menuLabels(menu.items)).not.toContain(t("sticky.dock.collapse"));
        const confirm = vi.spyOn(dialogs, "confirmDialog").mockImplementation(() => {});
        try {
            menu.items.find((item) => item.label === t("sticky.deleteDocument"))!.click!();
            await settle();
            const args = confirm.mock.calls[0][0];
            expect((args.content as HTMLElement).textContent).toContain("2");
            args.cancel?.();
            expect(test.ctx.sticky.service.remove).not.toHaveBeenCalled();
            card.instance.setInteractionBlocked?.(true);
            args.confirm?.();
            expect(test.ctx.sticky.service.remove).not.toHaveBeenCalled();
        } finally { confirm.mockRestore(); }
    });

    it("closes native menus synchronously during host gestures and abort without closing note windows", async () => {
        const test = fixture(), card = test.mountCard({ view: "in-app" });
        test.surfaces.set("one", [{ kind: "in-app", state: "visible", pinned: false }]);
        test.emit([note("one", "Alpha")]);
        expect(card.target.querySelector("input")?.placeholder).toBe("搜索便签");
        const windowMenu = openMenu(card.target, "「Alpha」的便签操作");
        expect(windowMenu.isOpen).toBe(true);
        const dock = windowMenu.items.find((item) => item.label === copy["sticky.dock.collapse"])!.click!;
        card.instance.setInteractionBlocked?.(true);
        expect(windowMenu.isOpen).toBe(false);
        dock(); expect(test.ctx.sticky.windows.dockSurface).not.toHaveBeenCalled();
        card.instance.setInteractionBlocked?.(false); flushSync();
        const filterMenu = openMenu(card.target, t("manager.filterTitle"));
        expect(filterMenu.isOpen).toBe(true);
        card.instance.setInteractionBlocked?.(true); expect(filterMenu.isOpen).toBe(false);
        card.instance.setInteractionBlocked?.(false); flushSync();
        const moreMenu = openMenu(card.target, t("homeProvider.more"));
        expect(moreMenu.isOpen).toBe(true);
        card.abort.abort(); expect(moreMenu.isOpen).toBe(false);
        expect(test.stop).toHaveBeenCalledOnce(); expect(test.windowListeners.size).toBe(0);
        test.emit([note("later", "Ignored")]); await settle(); card.instance.dispose();
        expect(card.target.querySelector(".sn-home-card")).toBeNull(); expect(test.ctx.sticky.windows.closeSurface).not.toHaveBeenCalled();
    });

    it("shares exactly one foreground read and does not broadcast card refreshes across windows", async () => {
        vi.useFakeTimers();
        const descriptor = Object.getOwnPropertyDescriptor(document, "visibilityState");
        Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
        const read = vi.fn().mockResolvedValue([note("one", "Alpha")]), broadcast = vi.fn();
        const resources = new StickyResources();
        const service = new StickyService({} as never, {} as never, { list: read } as never, broadcast);
        const ctx = { resources, sticky: { service, windows: { supported: false, surfaces: () => [], subscribe: () => () => {} } } } as unknown as PluginContext;
        const first = new StickyHomeCardModel(ctx, {}), second = new StickyHomeCardModel(ctx, {});
        try {
            first.refresh("initial"); second.refresh("initial"); await vi.runAllTimersAsync(); expect(read).toHaveBeenCalledTimes(1);
            document.dispatchEvent(new Event("visibilitychange")); first.refresh("visible"); second.refresh("visible");
            await vi.runAllTimersAsync(); expect(read).toHaveBeenCalledTimes(2); expect(broadcast).not.toHaveBeenCalled();
            first.refresh("retry"); second.refresh("day"); await vi.runAllTimersAsync();
            expect(read).toHaveBeenCalledTimes(3); expect(broadcast).not.toHaveBeenCalled();
        } finally {
            first.dispose(); second.dispose(); resources.dispose(); service.dispose(); vi.useRealTimers();
            if (descriptor) Object.defineProperty(document, "visibilityState", descriptor); else Reflect.deleteProperty(document, "visibilityState");
        }
    });
    it("does not expose desktop view or pinning in browser-only cards", () => {
        const test = fixture(false), card = test.mountCard({ view: "desktop", state: "pinned" });
        const labels = menuLabels(openMenu(card.target, t("manager.filterTitle")).items);
        expect(labels).toContain(t("sticky.scope.active"));
        expect(labels).not.toContain(t("manager.view.desktop"));
        expect(labels).not.toContain(t("manager.filter.pinned"));
        button(card.target, t("sticky.createInApp")).click(); expect(test.ctx.sticky.create).toHaveBeenCalledWith("in-app");
    });
});
