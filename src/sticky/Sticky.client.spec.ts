import { afterEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import type { PluginContext } from "@/context";
import type { QueryState } from "@/data/query-runtime";
import { DeviceSettingsStore } from "@/settings";
import { setI18n, t } from "@/i18n";
import { promptDialogSync } from "@/ui/prompt";
import zh from "../../public/i18n/zh-CN.json";
import { documentClickHint } from "./action-hints";
import { DOCK_ENTER_DELAY, DOCK_LEAVE_DELAY } from "./edge-dock";
import { PAPER_COLORS, type StickyNote } from "./model";
import StickyList from "./StickyList.svelte";
import StickyNoteView from "./StickyNote.svelte";
import StickyPicker from "./StickyPicker.svelte";
import { StickyPanels } from "./panels";
import { StickyNoteUnavailableError } from "./repository";

const editors = vi.hoisted(() => [] as { destroy: ReturnType<typeof vi.fn>; focus: ReturnType<typeof vi.fn> }[]);
interface TestMenuItem {
    type?: string; label?: string; disabled?: boolean; checked?: boolean; submenu?: TestMenuItem[];
    click?: (element: HTMLElement, event: MouseEvent) => boolean | void;
    bind?: (element: HTMLElement) => void;
}
vi.mock("siyuan", () => ({
    Constants: { CB_GET_ALL: "all" },
    Menu: class {
        element = document.createElement("div"); isOpen = false;
        constructor(_id?: string, private callback?: () => void) { this.element.className = "test-sticky-menu"; }
        addItem(item: TestMenuItem, parent = this.element) {
            if (item.type === "separator") { parent.append(document.createElement("hr")); return; }
            const button = document.createElement("button"); button.className = "b3-menu__item"; button.disabled = !!item.disabled;
            const label = document.createElement("span"); label.className = "b3-menu__label"; label.textContent = item.label ?? ""; button.append(label);
            if (item.checked) {
                const mark = document.createElementNS("http://www.w3.org/2000/svg", "svg");
                mark.classList.add("b3-menu__checked"); button.append(mark);
            }
            if (item.submenu) {
                const panel = document.createElement("div"); panel.className = "b3-menu__submenu";
                item.submenu.forEach((child) => this.addItem(child, panel)); button.append(panel);
            }
            button.onclick = (event) => { event.stopPropagation(); if (!item.submenu && !item.click?.(button, event)) this.close(); };
            item.bind?.(button); parent.append(button);
        }
        showSubMenu() {}
        open() { this.isOpen = true; document.body.append(this.element); }
        close() { this.isOpen = false; this.element.remove(); this.callback?.(); }
    },
    Protyle: class {
        destroy = vi.fn(); focus = vi.fn(); resize = vi.fn();
        constructor() { editors.push(this); }
    },
}));
vi.mock("@/libs/dialog", () => ({ confirmDialog: vi.fn() }));
vi.mock("@/ui/prompt", () => ({ promptDialogSync: vi.fn() }));
const instances: ReturnType<typeof mount>[] = [];
const initialUrl = location.href;
const initialTheme = document.documentElement.getAttribute("data-theme-mode");
const settingsPlugin = "sticky-component-test";
const first = "20261117000000-aaaaaaa", second = "20261117000000-bbbbbbb";
const note = (id: string, title: string, updated: string): StickyNote => ({ id, title, updated, hpath: "/Notes", summary: "Body text",
    color: "theme", archived: false, fontSize: null, tags: [], isSticky: true, notebookName: "Notebook" });
async function settle() { for (let i = 0; i < 5; i++) { await Promise.resolve(); flushSync(); } }
async function nextFrame() { await new Promise<void>((resolve) => requestAnimationFrame(() => resolve())); await settle(); }
function menuAction(root: ParentNode, key: string): HTMLButtonElement {
    const label = [...root.querySelectorAll(".b3-menu__label")].find((element) => element.textContent === t(key));
    const button = label?.closest("button");
    if (!button) throw new Error(`Missing note menu item ${key}`);
    return button;
}
function openSubmenu(menu: ParentNode, key: string) {
    const trigger = menuAction(menu, key);
    trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
    const submenu = trigger.querySelector<HTMLElement>(".b3-menu__submenu")!;
    expect(submenu.style.display).toBe("block");
    return submenu;
}
afterEach(async () => { for (const instance of instances.splice(0)) await unmount(instance); document.body.replaceChildren(); document.body.className = ""; history.replaceState(null, "", initialUrl); if (initialTheme === null) document.documentElement.removeAttribute("data-theme-mode"); else document.documentElement.setAttribute("data-theme-mode", initialTheme); localStorage.removeItem(`${settingsPlugin}:device-settings`); editors.length = 0; vi.mocked(promptDialogSync).mockReset(); });

function fixture() {
    setI18n(zh);
    let receive: (state: QueryState<StickyNote[]>) => void;
    const stop = vi.fn();
    const notes = [note(first, "First", "20261117200000"), note(second, "Second", "20261117210000")];
    const listeners = new Set<() => void>();
    const settings = new DeviceSettingsStore(settingsPlugin);
    const windows = { supported: true, dockSupported: false, open: vi.fn().mockResolvedValue(undefined), openPanel: vi.fn().mockResolvedValue(undefined), openInApp: vi.fn().mockResolvedValue(undefined), locate: vi.fn().mockResolvedValue(undefined), maximize: vi.fn(), dockSurface: vi.fn().mockResolvedValue(undefined),
        openDocument: vi.fn().mockResolvedValue(undefined),
        close: vi.fn(), closeNative: vi.fn(), pin: vi.fn(), resetSize: vi.fn(), surfaceColor: vi.fn(), surfaceCompanion: vi.fn(), restoreOverride: vi.fn(), attach: vi.fn(() => stop),
        claimDockCaption: vi.fn<() => (() => void) | undefined>(),
        state: () => ({ open: true, pinned: false, restore: "follow" }), storage: { prefix: "sticky:" } };
    const service = { source: {}, readFloating: vi.fn().mockResolvedValue(notes[0]), invalidate: vi.fn(), update: vi.fn().mockResolvedValue(undefined), rename: vi.fn().mockResolvedValue(undefined),
        subscribe(listener: () => void) { listeners.add(listener); return () => listeners.delete(listener); } };
    const ctx = { app: {}, sticky: { windows, service, create: vi.fn().mockResolvedValue(undefined) }, openSettings: vi.fn(),
        settings,
        resources: { watch: (_source: unknown, _query: unknown, listener: typeof receive) => { receive = listener;
            listener({ status: "ready", data: notes, refreshing: false, stale: false }); return stop; } },
    } as unknown as PluginContext;
    const target = document.createElement("div"); document.body.append(target);
    return { ctx, target, notes, windows, service, settings, stop,
        emit() { for (const listener of listeners) listener(); },
        publish(data: StickyNote[]) { receive({ status: "ready", data, refreshing: false, stale: false }); flushSync(); } };
}
describe("sticky components", () => {
    it("keeps a restored in-app dock dormant, then reuses the editor after its first peek", async () => {
        const view = fixture();
        const panels = new StickyPanels(view.ctx, new Set(), { read: () => ({ x: 80, y: 80, width: 360, height: 420 }),
            readDock: () => ({ displayId: 0, side: "left", offset: .25 }), write: vi.fn() });
        vi.useFakeTimers();
        try {
            panels.open(first, { focus: false, deferDockedEditor: true });
            await settle();
            const host = document.querySelector<HTMLElement>(".sn-sticky-panel-host")!;
            expect(host.querySelector(".sn-sticky-edge-tab")?.textContent).toContain("First");
            expect(panels.surface(first).state).toBe("docked");
            expect(editors).toHaveLength(0);

            host.dispatchEvent(new Event("pointerenter"));
            await vi.advanceTimersByTimeAsync(DOCK_ENTER_DELAY);
            await settle();
            expect(editors).toHaveLength(1);
            expect(host.hasAttribute("data-dock-collapsed")).toBe(false);
            host.dispatchEvent(new Event("pointerleave"));
            await vi.advanceTimersByTimeAsync(DOCK_LEAVE_DELAY);
            expect(host.hasAttribute("data-dock-collapsed")).toBe(true);
            expect(editors[0].destroy).not.toHaveBeenCalled();

            panels.locate(first);
            await settle();
            expect(panels.surface(first).state).toBe("visible");
            expect(editors).toHaveLength(1);
        } finally { panels.dispose(); vi.useRealTimers(); }
    });

    it.each([false, true])("highlights only its matching located view and clears feedback after 900ms: desktop=%s", async (floating) => {
        const view = fixture();
        instances.push(mount(StickyNoteView, { target: view.target, props: { ctx: view.ctx, id: first, floating, onTitleChange: vi.fn(), onClose: vi.fn() } }));
        await settle();
        const section = view.target.querySelector("section")!;
        vi.useFakeTimers();
        try {
            window.dispatchEvent(new CustomEvent("sticky-note-locate", { detail: { id: second, surface: floating ? "desktop" : "in-app" } }));
            window.dispatchEvent(new CustomEvent("sticky-note-locate", { detail: { id: first, surface: floating ? "in-app" : "desktop" } }));
            expect(section.classList.contains("sn-sticky--located")).toBe(false);
            window.dispatchEvent(new CustomEvent("sticky-note-locate", { detail: { id: first, surface: floating ? "desktop" : "in-app" } }));
            expect(section.classList.contains("sn-sticky--located")).toBe(true);
            vi.advanceTimersByTime(900); expect(section.classList.contains("sn-sticky--located")).toBe(false);
            await unmount(instances.pop()!);
            window.dispatchEvent(new CustomEvent("sticky-note-locate", { detail: { id: first, surface: floating ? "desktop" : "in-app" } }));
            expect(section.classList.contains("sn-sticky--located")).toBe(false);
        } finally { vi.useRealTimers(); }
    });
    it("filters title and content and opens the keyboard selection without handling composition input", async () => {
        const view = fixture(), close = vi.fn();
        instances.push(mount(StickyList, { target: view.target, props: { ctx: view.ctx, chooser: true, onClose: close } }));
        flushSync();
        const input = view.target.querySelector("input")!;
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", isComposing: true, bubbles: true }));
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true }));
        expect(view.windows.open).not.toHaveBeenCalled();
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        await settle(); expect(view.windows.open).toHaveBeenCalledWith(first); expect(close).toHaveBeenCalledTimes(1);
        input.value = "second body"; input.dispatchEvent(new InputEvent("input", { bubbles: true })); flushSync();
        expect(view.target.querySelectorAll("article")).toHaveLength(1);
        expect(view.target.querySelector("strong")?.textContent).toBe("Second");
    });
    it("closes a picker on Escape", () => {
        const view = fixture(), close = vi.fn();
        instances.push(mount(StickyList, { target: view.target, props: { ctx: view.ctx, chooser: true, onClose: close } })); flushSync();
        view.target.querySelector("input")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        expect(close).toHaveBeenCalledTimes(1);
    });
    it("keeps the native editor across font, color and title changes and destroys it on unmount", async () => {
        const view = fixture();
        const instance = mount(StickyNoteView, { target: view.target, props: { ctx: view.ctx, id: first, floating: true, onTitleChange: vi.fn(), onClose: vi.fn() } });
        instances.push(instance); await settle();
        expect(editors).toHaveLength(1);
        view.settings.update({ stickyFontSize: 18 }); flushSync();
        expect(view.target.querySelector("section")?.style.getPropertyValue("--sticky-font-size")).toBe("18px");
        view.service.readFloating.mockResolvedValue({ ...view.notes[0], title: "Changed", color: "pink", fontSize: 12 });
        view.emit(); await settle();
        expect(view.target.querySelector("section")?.dataset.color).toBe("pink");
        expect(view.target.querySelector("section")?.style.getPropertyValue("--sticky-font-size")).toBe("12px");
        expect(editors).toHaveLength(1); expect(editors[0].destroy).not.toHaveBeenCalled();
        const editor = editors[0]; await unmount(instances.pop()!);
        expect(editor.destroy).toHaveBeenCalledTimes(1);
    });
    it("previews every companion on the current paper and clears only its own attribute", async () => {
        const view = fixture();
        view.service.readFloating.mockResolvedValue({ ...view.notes[0], companion: "gpt", color: "teal" });
        instances.push(mount(StickyNoteView, { target: view.target, props: { ctx: view.ctx, id: first,
            floating: true, onTitleChange: vi.fn(), onClose: vi.fn() } }));
        await settle();
        expect(view.windows.surfaceCompanion).toHaveBeenCalledWith(first, "gpt");
        view.target.querySelector<HTMLButtonElement>('[data-note-tool="companion"]')!.click(); await settle();
        const picker = view.target.querySelector(".sn-note__companion-popup")!;
        expect(view.target.querySelector(".sn-note__canvas .sn-note__watermark")).toBeTruthy();
        expect(picker.querySelector('[data-color="teal"]')).toBeTruthy();
        const options = () => [...picker.querySelectorAll<HTMLButtonElement>("button.choice")].map(b => b.getAttribute("aria-label"));
        expect(options()).toEqual(["whale","whalePot","amber","claude","gpt"].map(id => t(`sticky.companion.${id}`)));
        picker.querySelector<HTMLButtonElement>(".tabs button")!.click(); await settle();
        expect(options()).toEqual(["bear","dragon","cat","bunny","fox"].map(id => t(`sticky.companion.${id}`)));
        picker.querySelector<HTMLButtonElement>("button.none")!.click(); await settle();
        expect(view.service.update).not.toHaveBeenCalled();
        picker.querySelector<HTMLButtonElement>("button.apply")!.click(); await settle();
        expect(view.service.update).toHaveBeenCalledWith(first, { companion: undefined });
        expect(view.target.querySelector(".sn-sticky")?.getAttribute("data-color")).toBe("teal");
    });
    it("reserves desktop drag space and places the ordered document and window actions in the toolbar", async () => {
        history.replaceState(null, "", "/stage/build/app/window.html"); document.body.classList.add("body--window");
        const view = fixture();
        view.windows.dockSupported = true;
        instances.push(mount(StickyNoteView, { target: view.target, props: { ctx: view.ctx, id: first, floating: true, onTitleChange: vi.fn(), onClose: vi.fn() } }));
        await settle();
        expect(view.target.querySelector("section")?.dataset.windowChrome).toBe("true");
        const dragArea = view.target.querySelector(".sn-note__drag-area")!;
        const caption = dragArea.closest(".sn-note__system-row")!;
        const heading = view.target.querySelector(".sn-note__chrome")!;
        expect(caption.nextElementSibling).toBe(heading);
        expect(view.windows.claimDockCaption).not.toHaveBeenCalled();
        expect(heading.querySelector(".sn-sticky__title")?.textContent).toBe("First");
        expect(heading.querySelector(".sn-sticky__actions")).toBeNull();
        const toolbar = view.target.querySelector<HTMLElement>(".sn-note__toolbar")!;
        expect(caption.contains(toolbar)).toBe(true);
        expect(toolbar.compareDocumentPosition(dragArea) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        const labels = [...toolbar.querySelectorAll("button")].map((button) => button.getAttribute("aria-label"));
        expect(labels).toEqual([zh["sticky.star"], zh["sticky.appearance"], zh["sticky.companion"], zh["sticky.pin"], zh["sticky.resetSize"], documentClickHint(), zh["manager.more"]]);
        expect(toolbar.querySelector('[data-note-tool="appearance"] use')?.getAttribute("href")).toBe("#iconStickyAppearance");
        expect(toolbar.querySelectorAll("button.ariaLabel")).toHaveLength(7);
        expect(view.target.querySelector("section [title]")).toBeNull();
        const editor = view.target.querySelector(".sn-sticky__editor");
        const divider = toolbar.querySelector(".sn-note__tools-divider")!;
        expect(toolbar.querySelector('[data-note-tool="appearance"]')!.compareDocumentPosition(divider) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(divider.compareDocumentPosition(toolbar.querySelector('[data-note-tool="pin"]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(heading.querySelector(".sn-note__reset")).toBeNull();
        const reset = toolbar.querySelector<HTMLButtonElement>(`button[aria-label="${zh["sticky.resetSize"]}"]`)!;
        reset.click(); await settle();
        expect(view.windows.resetSize).toHaveBeenCalledExactlyOnceWith(first);
        view.target.querySelector<HTMLButtonElement>(".sn-note__path")!.click(); flushSync();
        const details = view.target.querySelector(".sn-note__details-popup")!;
        expect([...details.querySelectorAll("dt")].map((item) => item.textContent)).toEqual([
            t("sticky.noteMenu.location"), t("sticky.created"), t("sticky.updated"),
        ]);
        expect(details.querySelector("button, input, select")).toBeNull();
        const more = toolbar.querySelector<HTMLButtonElement>(`button[aria-label="${t("manager.more")}"]`)!;
        const restoreMenu = () => {
            more.click(); flushSync();
            return openSubmenu(document.querySelector(".test-sticky-menu")!, "sticky.restoreNote");
        };
        const restore = restoreMenu();
        expect(details.isConnected).toBe(false);
        expect(menuAction(restore, "sticky.restore.follow").querySelector(".b3-menu__checked")).not.toBeNull();
        expect(menuAction(restore, "sticky.restore.always").querySelector(".b3-menu__checked")).toBeNull();
        menuAction(restore, "sticky.restore.never").click(); await settle();
        expect(view.windows.restoreOverride).toHaveBeenCalledExactlyOnceWith(first, "never");
        expect(menuAction(restoreMenu(), "sticky.restore.never").querySelector(".b3-menu__checked")).not.toBeNull();
        more.click(); flushSync();
        caption.querySelector<HTMLButtonElement>(`button[aria-label="${zh["sticky.dock.collapse"]}"]`)!.click();
        await settle();
        expect(view.windows.dockSurface).toHaveBeenCalledExactlyOnceWith(first, "desktop");
        expect(view.service.readFloating).toHaveBeenCalledTimes(1);
        expect(view.target.querySelector(".sn-sticky__editor")).toBe(editor);
        expect(view.windows.attach).not.toHaveBeenCalled();
    });
    it("keeps display submenus open, saves choices and runs tools from More after their icons are hidden", async () => {
        history.replaceState(null, "", "/stage/build/app/window.html"); document.body.classList.add("body--window");
        const view = fixture();
        instances.push(mount(StickyNoteView, { target: view.target, props: { ctx: view.ctx, id: first, floating: true, onTitleChange: vi.fn(), onClose: vi.fn() } }));
        await settle();
        const editor = view.target.querySelector(".sn-sticky__editor");
        const more = view.target.querySelector<HTMLButtonElement>(`.sn-note__toolbar button[aria-label="${zh["manager.more"]}"]`)!;
        const menu = () => document.querySelector<HTMLElement>(".test-sticky-menu")!;
        more.click(); flushSync();
        expect([...menu().querySelectorAll(":scope > .b3-menu__item > .b3-menu__label")].map((element) => element.textContent)).toEqual([
            t("sticky.noteMenu.favorite"), t("sticky.appearance"), t("sticky.companion"), t("sticky.noteMenu.pin"), t("sticky.resetSize"), t("sticky.noteMenu.open"),
            t("sticky.archive"), t("sticky.noteMenu.detach"), t("sticky.deleteDocument"), t("sticky.restoreNote"), t("sticky.noteMenu.toolbar"), t("sticky.noteMenu.info"),
        ]);
        const toolbar = openSubmenu(menu(), "sticky.noteMenu.toolbar");
        const appearance = menuAction(toolbar, "sticky.appearance");
        expect(appearance.getAttribute("role")).toBe("menuitemcheckbox");
        expect(appearance.getAttribute("aria-checked")).toBe("true");
        appearance.click(); flushSync();
        expect(appearance.getAttribute("aria-checked")).toBe("false");
        for (const item of toolbar.querySelectorAll<HTMLButtonElement>('button[aria-checked="true"]')) { item.click(); flushSync(); }
        expect(toolbar.isConnected).toBe(true);
        expect(toolbar.style.display).toBe("block");
        expect(view.target.querySelector("[data-note-tool]:not([hidden])")).toBeNull();
        expect(more.isConnected).toBe(true);
        more.click(); flushSync(); more.click(); flushSync();
        const reopened = openSubmenu(menu(), "sticky.noteMenu.toolbar");
        expect(menuAction(reopened, "sticky.appearance").getAttribute("aria-checked")).toBe("false");
        expect(new DeviceSettingsStore(settingsPlugin).get().stickyToolbarDisplay).toMatchObject({ appearance: false });
        more.click(); flushSync(); more.click(); flushSync();
        menuAction(menu(), "sticky.appearance").click(); await settle();
        expect(view.target.querySelector(".sn-note__appearance-popup")).not.toBeNull();

        more.click(); flushSync();
        const info = openSubmenu(menu(), "sticky.noteMenu.info");
        const created = menuAction(info, "sticky.noteMenu.created");
        const updated = menuAction(info, "sticky.noteMenu.updated");
        expect(created.getAttribute("aria-checked")).toBe("false");
        expect(updated.getAttribute("aria-checked")).toBe("false");
        expect(view.target.querySelectorAll("footer time")).toHaveLength(0);
        created.click(); flushSync();
        expect(view.target.querySelectorAll("footer time")).toHaveLength(1);
        updated.click(); flushSync();
        expect(view.target.querySelectorAll("footer time")).toHaveLength(2);
        expect(info.isConnected).toBe(true);
        expect(info.style.display).toBe("block");
        expect(view.service.readFloating).toHaveBeenCalledTimes(1);
        expect(view.target.querySelector(".sn-sticky__editor")).toBe(editor);
    });
    it("places the dock action beside visible native controls and releases the caption on unmount", async () => {
        history.replaceState(null, "", "/stage/build/app/window.html");
        document.body.classList.add("body--window");
        const overlay = Object.assign(new EventTarget(), { visible: true });
        const previous = Object.getOwnPropertyDescriptor(navigator, "windowControlsOverlay");
        Object.defineProperty(navigator, "windowControlsOverlay", { value: overlay, configurable: true });
        try {
            const view = fixture(), release = vi.fn();
            view.windows.dockSupported = true;
            view.windows.claimDockCaption.mockReturnValue(release);
            instances.push(mount(StickyNoteView, { target: view.target, props: { ctx: view.ctx, id: first, floating: true, onTitleChange: vi.fn(), onClose: vi.fn() } }));
            await settle();
            const row = view.target.querySelector(".sn-note__system-row")!;
            expect(view.windows.claimDockCaption).toHaveBeenCalledExactlyOnceWith(first);
            expect(row.querySelector(".sn-note__drag-area")).not.toBeNull();
            const buttons = row.querySelectorAll<HTMLButtonElement>("button[data-caption-dock]");
            expect(buttons).toHaveLength(1);
            expect(buttons[0].getAttribute("aria-label")).toBe(zh["sticky.dock.collapse"]);
            buttons[0].click(); await settle();
            expect(view.windows.dockSurface).toHaveBeenCalledExactlyOnceWith(first, "desktop");
            expect(view.service.readFloating).toHaveBeenCalledTimes(1);

            overlay.visible = false;
            overlay.dispatchEvent(new Event("geometrychange")); flushSync();
            expect(row.querySelector("[data-caption-dock]")).toBeNull();
            expect(release).not.toHaveBeenCalled();
            await unmount(instances.pop()!);
            expect(release).toHaveBeenCalledOnce();
        } finally {
            if (previous) Object.defineProperty(navigator, "windowControlsOverlay", previous);
            else Reflect.deleteProperty(navigator, "windowControlsOverlay");
        }
    });
    it("leaves native picker window controls to its host", async () => {
        history.replaceState(null, "", "/stage/build/app/window.html"); document.body.classList.add("body--window");
        const view = fixture();
        instances.push(mount(StickyPicker, { target: view.target, props: { ctx: view.ctx, floating: true, onClose: vi.fn() } }));
        await settle();
        const caption = view.target.querySelector(".sn-sticky__caption");
        expect(caption?.textContent).toBe(zh["sticky.label"]); expect(caption?.querySelector("button")).toBeNull();
        expect(view.windows.attach).not.toHaveBeenCalled();
    });
    it.each(["note", "picker"])("keeps normal child-window %s tabs outside the native chrome scope", async (type) => {
        history.replaceState(null, "", "/stage/build/app/window.html"); document.body.classList.add("body--window");
        const view = fixture(), onClose = vi.fn();
        if (type === "note") instances.push(mount(StickyNoteView, { target: view.target, props: { ctx: view.ctx, id: first, onTitleChange: vi.fn(), onClose } }));
        else instances.push(mount(StickyPicker, { target: view.target, props: { ctx: view.ctx, onClose } }));
        await settle();
        expect(view.target.querySelector<HTMLElement>("[data-window-chrome]")?.dataset.windowChrome).toBe("false");
        expect(view.target.querySelector(".sn-sticky__caption")).toBeNull();
        expect(view.target.querySelector(".sn-note__drag-area, .sn-note__reset")).toBeNull();
        if (type === "note") {
            view.target.querySelector<HTMLButtonElement>(".sn-note__path")!.click(); flushSync();
            expect(view.target.querySelector(".sn-note__details-popup button")).toBeNull();
            view.target.querySelector<HTMLButtonElement>(`.sn-note__toolbar button[aria-label="${t("manager.more")}"]`)!.click(); flushSync();
            menuAction(document.querySelector(".test-sticky-menu")!, "sticky.openFloating").click(); await settle();
            expect(view.windows.open).toHaveBeenCalledExactlyOnceWith(first);
        }
        const close = [...view.target.querySelectorAll("button")].find((button) => button.getAttribute("aria-label") === zh["sticky.close"] || button.textContent === zh["sticky.close"]);
        expect(close).toBeDefined(); close!.click();
        expect(onClose).toHaveBeenCalledTimes(1); expect(view.windows.closeNative).not.toHaveBeenCalled();
        await nextFrame(); expect(view.windows.surfaceColor).not.toHaveBeenCalled();
    });
    it("synchronizes native note surface colors after palette and theme changes and stops on unmount", async () => {
        history.replaceState(null, "", "/stage/build/app/window.html"); document.body.classList.add("body--window");
        const view = fixture();
        instances.push(mount(StickyNoteView, { target: view.target, props: { ctx: view.ctx, id: first, floating: true, onTitleChange: vi.fn(), onClose: vi.fn() } }));
        await settle();
        const section = view.target.querySelector("section")!;
        section.style.backgroundColor = "rgb(10, 20, 30)"; await nextFrame();
        expect(view.windows.surfaceColor).toHaveBeenLastCalledWith(first, "rgb(10, 20, 30)");
        section.style.backgroundColor = "rgb(40, 50, 60)";
        view.service.readFloating.mockResolvedValue({ ...view.notes[0], color: "pink" }); view.emit(); await settle(); await nextFrame();
        expect(view.windows.surfaceColor).toHaveBeenLastCalledWith(first, "rgb(40, 50, 60)");
        const count = view.windows.surfaceColor.mock.calls.length;
        document.documentElement.setAttribute("data-theme-mode", "dark"); await nextFrame();
        expect(view.windows.surfaceColor).toHaveBeenCalledTimes(count);
        section.style.backgroundColor = "rgb(70, 80, 90)";
        document.documentElement.setAttribute("data-theme-mode", "light"); await nextFrame();
        expect(view.windows.surfaceColor).toHaveBeenLastCalledWith(first, "rgb(70, 80, 90)");
        await unmount(instances.pop()!);
        section.style.backgroundColor = "rgb(90, 80, 70)";
        document.documentElement.setAttribute("data-theme-mode", "dark"); await nextFrame();
        expect(view.windows.surfaceColor).toHaveBeenCalledTimes(count + 1);
    });
    it("synchronizes the native picker surface with its rendered theme color", async () => {
        history.replaceState(null, "", "/stage/build/app/window.html"); document.body.classList.add("body--window");
        const view = fixture();
        instances.push(mount(StickyPicker, { target: view.target, props: { ctx: view.ctx, floating: true, onClose: vi.fn() } }));
        await settle();
        view.target.querySelector<HTMLElement>(".sn-sticky-picker")!.style.backgroundColor = "rgb(23, 32, 41)";
        await nextFrame(); expect(view.windows.surfaceColor).toHaveBeenCalledWith("picker", "rgb(23, 32, 41)");
    });
    it("delegates floating note closure to its lifecycle owner", async () => {
        const view = fixture(), onClose = vi.fn();
        instances.push(mount(StickyNoteView, { target: view.target, props: { ctx: view.ctx, id: first, floating: true, onTitleChange: vi.fn(), onClose } }));
        await settle();
        view.target.querySelector<HTMLButtonElement>(`button[aria-label="${zh["sticky.close"]}"]`)!.click();
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(view.windows.closeNative).not.toHaveBeenCalled();
    });
    it("renames the document from its visible heading action without replacing its editor", async () => {
        const view = fixture(), titleChanged = vi.fn();
        vi.mocked(promptDialogSync).mockResolvedValue("Renamed note");
        view.service.rename.mockImplementation(async (_id: string, title: string) => {
            view.service.readFloating.mockResolvedValue({ ...view.notes[0], title }); view.emit();
        });
        instances.push(mount(StickyNoteView, { target: view.target, props: { ctx: view.ctx, id: first, onTitleChange: titleChanged, onClose: vi.fn() } }));
        await settle();
        expect(view.target.querySelector(".sn-note__appearance-popup")).toBeNull();
        view.target.querySelector<HTMLButtonElement>("button.sn-sticky__title")!.click();
        await settle();
        expect(view.service.rename).toHaveBeenCalledWith(first, "Renamed note");
        expect(view.target.querySelector(".sn-sticky__title")?.textContent).toBe("Renamed note");
        expect(titleChanged).toHaveBeenLastCalledWith("Renamed note", ""); expect(editors).toHaveLength(1);
    });
    it("changes the whole-note color from the toolbar palette and retains its editor", async () => {
        const view = fixture();
        view.service.update.mockImplementation(async (_id: string, patch: Partial<StickyNote>) => {
            view.service.readFloating.mockResolvedValue({ ...view.notes[0], ...patch }); view.emit();
        });
        instances.push(mount(StickyNoteView, { target: view.target, props: { ctx: view.ctx, id: first, onTitleChange: vi.fn(), onClose: vi.fn() } }));
        await settle();
        view.target.querySelector<HTMLButtonElement>(`button[aria-label="${zh["sticky.appearance"]}"]`)!.click(); flushSync();
        const options = [...view.target.querySelectorAll<HTMLButtonElement>(".sn-note__appearance-popup button.swatch")];
        expect(options.map((button) => [button.dataset.color, button.getAttribute("aria-label")]))
            .toEqual(PAPER_COLORS.map((color) => [color, zh[`sticky.color.${color}`]]));
        expect(view.target.querySelector(".sn-note__appearance-popup button.theme")?.getAttribute("aria-pressed")).toBe("true");
        view.target.querySelector<HTMLButtonElement>(`.sn-note__appearance-popup button[aria-label="${zh["sticky.color.rain-gray"]}"]`)!.click();
        await settle();
        expect(view.service.update).toHaveBeenCalledWith(first, { color: "rain-gray" });
        expect(view.target.querySelector("section")?.dataset.color).toBe("rain-gray");
        const panel = view.target.querySelector<HTMLElement>(".sn-note__appearance-popup")!;
        expect(panel.querySelector('[data-color="rain-gray"]')?.getAttribute("aria-pressed")).toBe("true");
        const tabs = panel.querySelectorAll<HTMLButtonElement>('[role="tab"]');
        tabs[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); await settle();
        expect(document.activeElement).toBe(tabs[1]);
        panel.querySelector<HTMLButtonElement>('[aria-label="14 px"]')!.click(); await settle();
        expect(view.service.update).toHaveBeenLastCalledWith(first, { fontSize: 14 });
        panel.querySelector<HTMLButtonElement>(`[aria-label="${t("sticky.increaseSize")}"]`)!.click(); await settle();
        expect(view.service.update).toHaveBeenLastCalledWith(first, { fontSize: 15 });
        panel.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click(); await settle();
        expect(view.service.update).toHaveBeenLastCalledWith(first, { fontSize: null });
        tabs[1].dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); await settle();
        const trigger = view.target.querySelector<HTMLButtonElement>('[data-note-tool="appearance"]')!;
        expect(document.activeElement).toBe(trigger);
        trigger.click(); await settle();
        expect(document.activeElement?.textContent?.trim()).toBe(t("sticky.noteMenu.font"));
        expect(editors).toHaveLength(1);
    });
    it("preserves the pin indicator and reports errors when the native pin request fails", async () => {
        const view = fixture(); view.windows.pin.mockImplementationOnce(() => { throw new Error("Pin failed"); });
        instances.push(mount(StickyNoteView, { target: view.target, props: { ctx: view.ctx, id: first, floating: true, onTitleChange: vi.fn(), onClose: vi.fn() } }));
        await settle();
        const pin = view.target.querySelector<HTMLButtonElement>(`.sn-note__toolbar button[aria-label="${zh["sticky.pin"]}"]`)!;
        pin.click(); await settle();
        expect(pin.getAttribute("aria-pressed")).toBe("false"); expect(view.target.querySelector('[role="alert"]')?.textContent).toContain("Pin failed");
        pin.click(); await settle(); expect(pin.getAttribute("aria-pressed")).toBe("true");
    });
    it.each([true, false])("closes an unavailable note while preserving a note with transient read errors: unavailable=%s", async (unavailable) => {
        const view = fixture(), onClose = vi.fn();
        view.service.readFloating.mockRejectedValue(unavailable ? new StickyNoteUnavailableError(first) : new Error("Network unavailable"));
        instances.push(mount(StickyNoteView, { target: view.target, props: { ctx: view.ctx, id: first, onTitleChange: vi.fn(), onClose } }));
        await settle();
        if (unavailable) { expect(view.windows.close).toHaveBeenCalledWith(first); expect(onClose).toHaveBeenCalledTimes(1); }
        else { expect(view.windows.close).not.toHaveBeenCalled(); expect(onClose).not.toHaveBeenCalled(); expect(view.target.querySelector('[role="alert"]')?.textContent).toContain("Network unavailable"); }
    });
    it("retains loaded results and exposes errors from failed create actions", async () => {
        const view = fixture();
        view.ctx.sticky.create = vi.fn().mockRejectedValue(new Error("Destination closed"));
        instances.push(mount(StickyList, { target: view.target, props: { ctx: view.ctx } })); flushSync();
        [...view.target.querySelectorAll("button")].find((button) => button.textContent === zh["manager.create"])!.click();
        await settle();
        expect(view.target.textContent).toContain("Destination closed"); expect(view.target.querySelectorAll("article")).toHaveLength(2);
    });
    it("opens the desktop note from its title and the source document from its footer", async () => {
        const view = fixture();
        instances.push(mount(StickyList, { target: view.target, props: { ctx: view.ctx } })); flushSync();
        view.target.querySelector<HTMLButtonElement>(".sn-sticky-list__open")!.click();
        await settle();
        expect(view.windows.locate).toHaveBeenCalledExactlyOnceWith(second, "desktop");
        expect(view.windows.openDocument).not.toHaveBeenCalled();
        view.target.querySelector<HTMLButtonElement>(".sn-manager-sticky-button")!.click();
        await settle();
        expect(view.windows.openDocument).toHaveBeenCalledExactlyOnceWith(second, expect.any(MouseEvent));
    });
    it("keeps floating window state independent when an in-app note is opened or closed", async () => {
        const view = fixture(), onClose = vi.fn();
        instances.push(mount(StickyNoteView, { target: view.target, props: { ctx: view.ctx, id: first, onTitleChange: vi.fn(), onClose } }));
        await settle();
        expect(view.windows.attach).not.toHaveBeenCalled();
        expect(view.target.querySelector(`[aria-label="${zh["sticky.dock.collapse"]}"]`)).toBeNull();
        expect(view.target.textContent).not.toContain(zh["sticky.pin"]);
        const appearance = view.target.querySelector<HTMLButtonElement>('[data-note-tool="appearance"]')!;
        appearance.click(); await settle();
        const preferences = view.target.querySelector(".sn-note__appearance-popup")!;
        preferences.querySelectorAll<HTMLButtonElement>('[role="tab"]')[1].click(); flushSync();
        expect(preferences.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(true);
        expect(preferences.querySelector<HTMLInputElement>('input[type="number"]')?.value).toBe(String(view.settings.get().stickyFontSize));
        view.target.querySelector<HTMLButtonElement>(`button[aria-label="${zh["manager.more"]}"]`)!.click(); flushSync();
        expect(view.target.querySelector(".sn-note__appearance-popup")).toBeNull();
        menuAction(document.querySelector(".test-sticky-menu")!, "sticky.noteMenu.open")
            .dispatchEvent(new MouseEvent("click", { bubbles: true, altKey: true }));
        await settle(); expect(view.windows.openDocument).toHaveBeenCalledWith(first, expect.objectContaining({ altKey: true }));
        [...view.target.querySelectorAll("button")].find((button) => button.getAttribute("aria-label") === zh["sticky.close"])!.click();
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(view.windows.close).not.toHaveBeenCalled();
    });
    it("routes the browser manager's window actions only to in-app panels", async () => {
        const view = fixture(); view.windows.supported = false;
        view.ctx.sticky.windows.surfaces = (id) => [{ kind: "in-app", state: id === first ? "visible" : "closed", pinned: false }];
        instances.push(mount(StickyList, { target: view.target, props: { ctx: view.ctx } })); flushSync();
        expect(view.target.textContent).not.toContain(zh["sticky.createFloating"]);
        expect(view.target.textContent).not.toContain(zh["sticky.openFloating"]);
        view.target.querySelector<HTMLButtonElement>(".sn-window-drawer-trigger")!.click(); flushSync();
        const locations = [...view.target.querySelectorAll(".sn-manager-location button")];
        expect(locations).toHaveLength(1);
        expect(locations[0].textContent?.trim()).toContain(zh["manager.view.in-app"]);
        expect(view.target.querySelector('option[value="pinned"]')).toBeNull();
        view.target.querySelector<HTMLButtonElement>('.sn-manager-window-batch [data-window-action="dock"]')!.click();
        await settle(); expect(view.windows.dockSurface).toHaveBeenCalledExactlyOnceWith(first, "in-app");
        expect(view.windows.open).not.toHaveBeenCalled(); expect(view.windows.pin).not.toHaveBeenCalled();
    });
    it("keeps the in-app drag strip separate from the title and restores the same editor after hiding", async () => {
        const view = fixture();
        const views = new Set<ReturnType<typeof mount>>();
        const panels = new StickyPanels(view.ctx, views);
        try {
            panels.open(first); await settle(); panels.open(first);
            const [panel, ...others] = document.querySelectorAll<HTMLElement>(".sn-sticky-panel");
            expect(others).toHaveLength(0);
            expect([panel.style.width, panel.style.height]).toEqual(["370px", "380px"]);
            const strip = panel.querySelector<HTMLElement>(".sn-note__system-row")!;
            expect(strip.querySelector(".sn-note__drag-area[data-sticky-drag]")).toBeTruthy();
            expect(strip.nextElementSibling?.querySelector("button.sn-sticky__title")?.textContent).toBe("First");
            expect(strip.nextElementSibling?.querySelector(".sn-sticky__actions")).toBeNull();
            const actions = [...panel.querySelectorAll<HTMLButtonElement>(".sn-note__toolbar button")];
            expect(actions.map((action) => action.getAttribute("aria-label"))).toEqual([
                zh["sticky.star"], zh["sticky.appearance"], zh["sticky.companion"], zh["sticky.resetSize"], documentClickHint(), zh["manager.more"],
            ]);
            panel.style.width = "360px";
            panel.style.height = "420px";
            actions.find((action) => action.getAttribute("aria-label") === zh["sticky.resetSize"])!.click(); await settle();
            expect([panel.style.width, panel.style.height]).toEqual(["370px", "380px"]);
            expect(view.windows.resetSize).not.toHaveBeenCalled();
            expect(views.size).toBe(1); expect(editors).toHaveLength(1);
            vi.spyOn(panel, "getBoundingClientRect").mockReturnValue(new DOMRect(72, 96, 370, 380));
            strip.querySelector<HTMLButtonElement>(`[aria-label="${zh["sticky.dock.collapse"]}"]`)!.click(); await settle();
            expect(panels.surface(first).state).toBe("docked");
            expect(panel.closest("[data-dock-collapsed]")).toBeTruthy();
            panels.locate(first); await settle();
            expect(panels.surface(first).state).toBe("visible");
            expect(editors).toHaveLength(1);
            strip.querySelector<HTMLButtonElement>(`[aria-label="${zh["sticky.close"]}"]`)!.click(); await settle();
            expect(document.querySelector(".sn-sticky-panel")).toBeNull();
            expect(views.size).toBe(0); expect(editors[0].destroy).toHaveBeenCalledTimes(1);
        } finally { panels.dispose(); }
    });

    it("recovers saved panel geometry after a temporary viewport fit and persists a later drag", async () => {
        const view = fixture();
        const original = { x: 640, y: 320, width: 400, height: 460 };
        const write = vi.fn();
        const panels = new StickyPanels(view.ctx, new Set(), { read: () => original, write });
        vi.stubGlobal("innerWidth", 320); vi.stubGlobal("innerHeight", 300);
        try {
            panels.open(first); await settle();
            const panel = document.querySelector<HTMLElement>(".sn-sticky-panel")!;
            const { style } = panel;
            expect([style.left, style.top, style.width, style.height]).toEqual(["8px", "48px", "304px", "244px"]);
            vi.stubGlobal("innerWidth", 1200); vi.stubGlobal("innerHeight", 900);
            window.dispatchEvent(new Event("resize")); await settle();
            expect([style.left, style.top, style.width, style.height]).toEqual(["640px", "320px", "400px", "460px"]);
            window.dispatchEvent(new Event("pagehide"));
            expect(write).not.toHaveBeenCalled();
            const grip = panel.querySelector("[data-sticky-drag]")!;
            grip.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 1, clientX: 660, clientY: 330, bubbles: true }));
            panel.dispatchEvent(new PointerEvent("pointermove", { pointerId: 1, clientX: 620, clientY: 400 }));
            panel.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1 }));
            await settle();
            panels.close(first);
            expect(write).toHaveBeenCalledExactlyOnceWith(first, { ...original, x: 600, y: 390 });
        } finally { panels.dispose(); vi.unstubAllGlobals(); }
    });

    it("docks a dragged panel at the app edge and peeks, pins, or detaches without reopening the editor", async () => {
        const view = fixture();
        view.service.readFloating.mockResolvedValue({ ...view.notes[0], color: "green" });
        const writeDock = vi.fn();
        const saved = { x: 72, y: 96, width: 360, height: 420 };
        const panels = new StickyPanels(view.ctx, new Set(), { read: () => saved, write: vi.fn(), writeDock });
        vi.stubGlobal("innerWidth", 1200); vi.stubGlobal("innerHeight", 900);
        vi.useFakeTimers();
        try {
            panels.open(first); await settle();
            const host = document.querySelector<HTMLElement>(".sn-sticky-panel-host")!;
            const panel = host.querySelector<HTMLElement>(".sn-sticky-panel")!;
            const grip = panel.querySelector("[data-sticky-drag]")!;
            const start = (x: number, y: number) =>
                grip.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 1, clientX: x, clientY: y, bubbles: true }));
            const move = (x: number, y: number) =>
                document.body.dispatchEvent(new PointerEvent("pointermove", { pointerId: 1, pointerType: "mouse", buttons: 1, clientX: x, clientY: y }));
            const release = () => document.body.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1 }));
            const drag = (x: number, y: number, endX: number, endY: number) => {
                start(x, y); move(endX, endY); release();
            };
            const changed = vi.fn(); panels.subscribe(changed);
            start(86, 106);
            move(843, 205); await settle();
            expect(panel.style.left).toBe("829px");
            expect(host.querySelector(".sn-sticky-dock-preview")).toBeNull();
            move(844, 205); await settle();
            expect(host.querySelector<HTMLElement>(".sn-sticky-dock-preview")?.dataset).toMatchObject({ dockSide: "right", color: "green" });
            move(843, 205);
            expect(host.querySelector(".sn-sticky-dock-preview")).toBeNull();
            move(1193, 205); release(); await settle();
            expect(host.querySelector(".sn-sticky-dock-preview")).toBeNull();
            const tab = host.querySelector<HTMLButtonElement>(".sn-sticky-edge-tab")!;
            expect(tab.dataset).toMatchObject({ dockSide: "right", color: "green" });
            expect(tab.textContent).toBe("First"); expect(tab.style.left).toBe("1156px");
            expect(host.hasAttribute("data-dock-collapsed")).toBe(true);
            expect(panel.isConnected).toBe(true);
            expect(panel.inert).toBe(true);
            expect(writeDock).toHaveBeenCalledExactlyOnceWith(first, { side: "right", displayId: 0, offset: (205 - 48) / (900 - 48) });
            expect(panels.surface(first).state).toBe("docked");

            host.dispatchEvent(new PointerEvent("pointerenter", { pointerType: "mouse" }));
            vi.advanceTimersByTime(DOCK_ENTER_DELAY);
            expect(host.hasAttribute("data-dock-collapsed")).toBe(true);
            host.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse" }));
            host.dispatchEvent(new PointerEvent("pointerenter", { pointerType: "mouse" }));
            vi.advanceTimersByTime(DOCK_ENTER_DELAY); await settle();
            expect(host.hasAttribute("data-dock-collapsed")).toBe(false);
            expect(tab.hidden).toBe(true);
            expect(panel.inert).toBe(false);
            expect(panel.style.left).toBe("840px");
            host.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse" }));
            vi.advanceTimersByTime(DOCK_LEAVE_DELAY);
            expect(host.hasAttribute("data-dock-collapsed")).toBe(true);

            tab.click(); await settle();
            host.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse" }));
            vi.advanceTimersByTime(DOCK_LEAVE_DELAY);
            expect(host.hasAttribute("data-dock-collapsed")).toBe(false);
            panel.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true }));
            expect(host.hasAttribute("data-dock-collapsed")).toBe(false);
            panel.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
            expect(host.hasAttribute("data-dock-collapsed")).toBe(true);
            expect(document.activeElement).toBe(tab);

            tab.click(); await settle();
            drag(850, 68, 650, 155); await settle();
            expect(host.querySelector(".sn-sticky-edge-tab")).toBeNull();
            expect(host.querySelector(".sn-sticky-panel")).toBe(panel);
            expect(writeDock).toHaveBeenLastCalledWith(first, undefined);
            expect(editors).toHaveLength(1); expect(editors[0].destroy).not.toHaveBeenCalled();
            expect(view.service.readFloating).toHaveBeenCalledTimes(1);
            expect(changed).toHaveBeenCalledTimes(4);
        } finally { panels.dispose(); vi.useRealTimers(); vi.unstubAllGlobals(); }
    });

    it.each([
        { side: "top", outsideSnap: 51, insideSnap: 50, tabTop: "48px", expandedTop: "48px" },
        { side: "bottom", outsideSnap: 469, insideSnap: 470, tabTop: "856px", expandedTop: "480px" },
    ])("docks at the $side edge on release and preserves the horizontal position at a corner", async ({
        side, outsideSnap, insideSnap, tabTop, expandedTop,
    }) => {
        const view = fixture();
        const writeDock = vi.fn();
        const saved = { x: 72, y: 96, width: 360, height: 420 };
        const panels = new StickyPanels(view.ctx, new Set(), { read: () => saved, write: vi.fn(), writeDock });
        vi.stubGlobal("innerWidth", 1200); vi.stubGlobal("innerHeight", 900);
        try {
            panels.open(first); await settle();
            const host = document.querySelector<HTMLElement>(".sn-sticky-panel-host")!;
            const panel = host.querySelector<HTMLElement>(".sn-sticky-panel")!;
            const grip = panel.querySelector("[data-sticky-drag]")!;
            // Start 14px from the left and 10px from the top of the panel.
            grip.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 1, clientX: 86, clientY: 106, bubbles: true }));
            const movePanel = (left: number, top: number) => document.body.dispatchEvent(new PointerEvent("pointermove", {
                pointerId: 1, pointerType: "mouse", buttons: 1, clientX: left + 14, clientY: top + 10,
            }));
            const preview = () => host.querySelector<HTMLElement>(".sn-sticky-dock-preview");
            movePanel(430, outsideSnap);
            expect(preview()).toBeNull();
            movePanel(830, outsideSnap);
            expect(preview()?.dataset.dockSide).toBe("right");
            movePanel(830, insideSnap);
            expect(preview()?.dataset.dockSide).toBe(side);
            expect(panels.surface(first).state).toBe("visible");
            document.body.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1, clientX: 844, clientY: insideSnap + 10 }));
            await settle();

            const tab = host.querySelector<HTMLButtonElement>(".sn-sticky-edge-tab")!;
            expect(preview()).toBeNull();
            expect(tab.dataset.dockSide).toBe(side);
            expect(tab.style.top).toBe(tabTop);
            expect(parseFloat(tab.style.left) + parseFloat(tab.style.width) / 2).toBe(830 + 360 / 2);
            expect(writeDock).toHaveBeenCalledExactlyOnceWith(first, { side, displayId: 0, offset: (830 + 360 / 2) / 1200 });
            expect(panels.surface(first).state).toBe("docked");

            tab.click(); await settle();
            expect(panel.style.left).toBe("830px");
            expect(panel.style.top).toBe(expandedTop);
            expect(editors).toHaveLength(1);
            expect(editors[0].destroy).not.toHaveBeenCalled();
        } finally { panels.dispose(); vi.unstubAllGlobals(); }
    });
});
