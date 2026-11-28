import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Window } from "happy-dom";
import { showMessage, type Config, type Custom, type ICommand, type IProtyle, type Plugin } from "siyuan";
import type { mount } from "svelte";
import type { PluginContext } from "@/context";
import { installSticky } from "./install";
import { PICKER_TAB, STICKY_TAB } from "./windows";
const frontend = vi.hoisted(() => ({ value: "desktop" }));
interface RestoredTab { model?: object; headElement: object; parent: { switchTab: ReturnType<typeof vi.fn> } }
const mocks = vi.hoisted(() => ({ mount: vi.fn(), unmount: vi.fn(), getAllTabs: vi.fn<(type: string) => RestoredTab[]>(() => []),
    getActiveEditor: vi.fn<(wndActive?: boolean) => { protyle: IProtyle } | undefined>(), installDailyNote: vi.fn(), stopDailyNote: vi.fn() }));
vi.mock("svelte", async (original) => ({ ...await original<object>(), mount: mocks.mount, unmount: mocks.unmount }));
vi.mock("siyuan", () => ({ getFrontend: () => frontend.value, showMessage: vi.fn(), getAllTabs: mocks.getAllTabs, getActiveEditor: mocks.getActiveEditor }));
vi.mock("./daily-note-command", () => ({ installDailyNoteCommand: mocks.installDailyNote }));

beforeEach(() => {
    frontend.value = "desktop";
    mocks.mount.mockReset(); mocks.unmount.mockReset(); mocks.getAllTabs.mockReset().mockReturnValue([]);
    mocks.getActiveEditor.mockReset(); vi.mocked(showMessage).mockClear();
    mocks.installDailyNote.mockReset().mockReturnValue(mocks.stopDailyNote); mocks.stopDailyNote.mockClear();
});
afterEach(() => vi.unstubAllGlobals());

function fixture(mobile = false) {
    const commands: ICommand[] = [];
    const plugin = { name: "syplugin-peek-sticky-notes", commands, addTab: vi.fn(), addCommand: vi.fn((command) => { commands.push(command); }), addTopBar: vi.fn(), eventBus: { on: vi.fn(), off: vi.fn() } };
    const views = new Set<ReturnType<typeof mount>>();
    const ctx = { sticky: { create: vi.fn().mockResolvedValue(undefined),
            windows: { mobile, supported: !mobile, setPanels: vi.fn(), managesCurrent: vi.fn().mockReturnValue(false), editorActivation: vi.fn(), attach: vi.fn(), closeAttached: vi.fn().mockReturnValue(false), picker: vi.fn(), open: vi.fn().mockResolvedValue(undefined), openPanel: vi.fn().mockResolvedValue(undefined) }, service: { useEvents: vi.fn(), invalidate: vi.fn(), makeSticky: vi.fn().mockResolvedValue(undefined) } }, openSettings: vi.fn(), openManager: vi.fn() } as unknown as PluginContext;
    return { plugin, ctx, views, runtime: installSticky(plugin as unknown as Plugin, ctx, views) };
}
describe("sticky registration", () => {
    it("registers a touch picker and document marking without window commands on mobile", async () => {
        frontend.value = "mobile";
        const { plugin, ctx, runtime } = fixture(true);
        runtime.ready();
        const keys = plugin.commands.map(({ langKey }) => langKey);
        expect(keys).toContain("stickyPicker");
        expect(keys).not.toContain("stickyCreateInApp");
        expect(keys).not.toContain("stickyFloatCurrentInApp");
        expect(ctx.sticky.windows.setPanels).not.toHaveBeenCalled();
        const documentMenu = plugin.eventBus.on.mock.calls.find(([name]) => name === "click-editortitleicon")![1];
        const menu = { addItem: vi.fn() };
        documentMenu({ detail: { menu, protyle: { block: { rootID: "20261117000000-aaaaaaa" } } } });
        const items = menu.addItem.mock.calls[0][0].submenu;
        expect(items).toHaveLength(1);
        items[0].click();
        await vi.waitFor(() => expect(ctx.sticky.service.makeSticky).toHaveBeenCalledWith("20261117000000-aaaaaaa"));
        runtime.dispose();
    });
    it("coalesces transaction roots and refreshes the list broadly for incomplete or structural messages", async () => {
        vi.useFakeTimers();
        const { plugin, ctx, runtime } = fixture();
        const start = vi.mocked(ctx.sticky.service.useEvents).mock.calls[0][0];
        const stop = start();
        try {
            const receive = plugin.eventBus.on.mock.calls.find(([name]) => name === "ws-main")![1];
            const emit = (cmd: string, rootIDs?: unknown) => receive({ detail: { cmd, context: { rootIDs } } });
            const a = "20261117000000-aaaaaaa", b = "20261117000000-bbbbbbb";
            emit("transactions", [a]);
            emit("transactions", [a, b]);
            await vi.advanceTimersByTimeAsync(349);
            expect(ctx.sticky.service.invalidate).not.toHaveBeenCalled();
            await vi.advanceTimersByTimeAsync(1);
            expect(ctx.sticky.service.invalidate).toHaveBeenCalledExactlyOnceWith(false, new Set([a, b]));
            emit("transactions", [a, "invalid"]);
            emit("transactions", [b]);
            await vi.advanceTimersByTimeAsync(350);
            expect(ctx.sticky.service.invalidate).toHaveBeenLastCalledWith(false, undefined);
            emit("removeDoc", [b]);
            await vi.advanceTimersByTimeAsync(350);
            expect(ctx.sticky.service.invalidate).toHaveBeenLastCalledWith(false, undefined);
            emit("transactions", [b]);
            stop();
            await vi.advanceTimersByTimeAsync(350);
            expect(ctx.sticky.service.invalidate).toHaveBeenCalledTimes(3);
        } finally {
            stop();
            runtime.dispose();
            vi.useRealTimers();
        }
    });
    it.each(["click-blockicon", "click-editortitleicon"])("exposes independent document actions in %s and releases the listener", async (eventName) => {
        frontend.value = "desktop";
        const { plugin, ctx, runtime } = fixture();
        const id = "20261117000000-aaaaaaa";
        const addItem = vi.fn();
        const listener = plugin.eventBus.on.mock.calls.find(([name]) => name === eventName)![1];
        listener({ detail: { menu: { addItem }, protyle: { block: { rootID: id, id: "20261117000000-bbbbbbb" } } } });
        const submenu = addItem.mock.calls[0][0].submenu;
        expect(submenu.map((item: { label: string }) => item.label)).toEqual(["sticky.makeSticky", "sticky.openPanel", "sticky.openFloating"]);
        submenu[1].click(); submenu[2].click();
        for (let i = 0; i < 4; i++) await Promise.resolve();
        expect(ctx.sticky.windows.openPanel).toHaveBeenCalledWith(id);
        expect(ctx.sticky.windows.open).toHaveBeenCalledWith(id);
        expect(ctx.sticky.service.makeSticky).not.toHaveBeenCalled();
        submenu[0].click(); for (let i = 0; i < 4; i++) await Promise.resolve();
        expect(ctx.sticky.service.makeSticky).toHaveBeenCalledExactlyOnceWith(id);
        runtime.dispose();
        expect(plugin.eventBus.off).toHaveBeenCalledWith(eventName, listener);
        submenu[0].click(); for (let i = 0; i < 4; i++) await Promise.resolve();
        expect(ctx.sticky.service.makeSticky).toHaveBeenCalledTimes(1);
    });

    it("ignores invalid document menu IDs without falling back to a selected block", () => {
        const { plugin, runtime } = fixture(), addItem = vi.fn();
        const listener = plugin.eventBus.on.mock.calls.find(([name]) => name === "click-blockicon")![1];
        listener({ detail: { menu: { addItem }, protyle: { block: { rootID: "invalid", id: "20261117000000-aaaaaaa" } } } });
        expect(addItem).not.toHaveBeenCalled(); runtime.dispose();
    });

    it("opens the context document or active document at the requested location", async () => {
        const { plugin, ctx, runtime } = fixture(); runtime.ready();
        const first = "20261117000000-aaaaaaa", second = "20261117000000-bbbbbbb";
        mocks.getActiveEditor.mockReturnValue({ protyle: { block: { rootID: first } } as IProtyle });
        const inApp = plugin.addCommand.mock.calls.find(([command]) => command.langKey === "stickyFloatCurrentInApp")![0];
        const desktop = plugin.addCommand.mock.calls.find(([command]) => command.langKey === "stickyFloatCurrentDesktop")![0];
        expect(inApp.editorCallback).toBeUndefined(); expect(desktop.editorCallback).toBeUndefined();
        inApp.callback({ source: "shortcut", focus: "editor", protyle: { block: { rootID: second } } });
        desktop.callback({ source: "shortcut", focus: "global" });
        await Promise.resolve();
        expect(ctx.sticky.windows.openPanel).toHaveBeenCalledExactlyOnceWith(second);
        expect(ctx.sticky.windows.open).toHaveBeenCalledExactlyOnceWith(first);
        expect(ctx.sticky.service.makeSticky).not.toHaveBeenCalled();
        runtime.dispose();
    });

    it("floats the restored document when its tab is selected but no editor pane is active after reload", async () => {
        const { runtime: previous } = fixture(); previous.ready(); previous.dispose();
        const { plugin, ctx, runtime } = fixture(); runtime.ready();
        const id = "20261117000000-aaaaaaa";
        mocks.getActiveEditor.mockImplementation((wndActive = true) => wndActive ? undefined : { protyle: { block: { rootID: id } } as IProtyle });
        const commands = plugin.addCommand.mock.calls.map(([command]) => command);
        for (const langKey of ["stickyFloatCurrentDesktop", "stickyFloatCurrentInApp"]) {
            commands.find((command) => command.langKey === langKey)!.callback({ source: "shortcut", focus: "global" });
        }
        await Promise.resolve();
        expect(ctx.sticky.windows.open).toHaveBeenCalledExactlyOnceWith(id);
        expect(ctx.sticky.windows.openPanel).toHaveBeenCalledExactlyOnceWith(id);
        expect(showMessage).not.toHaveBeenCalled();
        runtime.dispose();
    });

    it.each([undefined, "invalid"])("does not modify a document when no valid active root exists: %s", async (id) => {
        frontend.value = "desktop";
        const { plugin, ctx, runtime } = fixture(); runtime.ready();
        mocks.getActiveEditor.mockReturnValue(id === undefined ? undefined : { protyle: { block: { rootID: id } } as IProtyle });
        for (const langKey of ["stickyFloatCurrentInApp", "stickyFloatCurrentDesktop"]) {
            plugin.addCommand.mock.calls.find(([command]) => command.langKey === langKey)![0].callback();
        }
        await Promise.resolve();
        expect(ctx.sticky.service.makeSticky).not.toHaveBeenCalled();
        expect(ctx.sticky.windows.open).not.toHaveBeenCalled();
        expect(ctx.sticky.windows.openPanel).not.toHaveBeenCalled();
        expect(showMessage).toHaveBeenCalledWith("sticky.noActiveDocument");
        expect(showMessage).toHaveBeenCalledTimes(2); runtime.dispose();
    });

    it.each([STICKY_TAB, PICKER_TAB])("keeps temporary desktop %s tabs as serializable placeholders without creating a view", (type) => {
        frontend.value = "desktop";
        const { plugin, ctx, views, runtime } = fixture();
        const data = { docId: "20261117000000-aaaaaaa", detached: true, windowToken: "window-request" };
        const custom = { data, element: { textContent: "", classList: { add: vi.fn() } } } as unknown as Custom;
        const factory = plugin.addTab.mock.calls.find(([options]) => options.type === type)![0];
        factory.init.call(custom);
        expect(custom.element.textContent).toBe("common.loading");
        expect(custom.data).toBe(data); expect(mocks.mount).not.toHaveBeenCalled(); expect(views.size).toBe(0);
        expect(ctx.sticky.windows.managesCurrent).not.toHaveBeenCalled(); expect(ctx.sticky.windows.attach).not.toHaveBeenCalled();
        runtime.dispose();
    });
    it.each([true, false])("closes the host window only when native ownership is confirmed: %s", (owned) => {
        frontend.value = "desktop-window";
        const { plugin, ctx, runtime } = fixture();
        vi.mocked(ctx.sticky.windows.closeAttached).mockReturnValue(owned);
        mocks.mount.mockReturnValue({});
        const removeTab = vi.fn();
        const custom = { data: { docId: "20261117000000-aaaaaaa", detached: true, windowToken: "window-request" },
            tab: { id: "tab", parent: { removeTab } }, element: { classList: { add: vi.fn() } } } as unknown as Custom;
        const factory = plugin.addTab.mock.calls.find(([options]) => options.type === STICKY_TAB)![0];
        factory.init.call(custom);
        mocks.mount.mock.calls[0][1].props.onClose();
        expect(ctx.sticky.windows.closeAttached).toHaveBeenCalledWith(custom.data.docId, "window-request");
        expect(removeTab).toHaveBeenCalledTimes(owned ? 0 : 1);
        runtime.dispose();
    });
    it("keeps the sticky tab icon in sync when the document title is unchanged", () => {
        const { plugin, runtime } = fixture();
        const { document } = new Window();
        const element = document.createElement("div"), headElement = document.createElement("li");
        headElement.innerHTML = '<svg class="item__graphic"></svg><span class="item__text">Note</span>';
        const tab = { title: "Note", headElement, updateTitle: vi.fn() };
        const custom = { data: { docId: "20261117000000-aaaaaaa" }, element, tab } as unknown as Custom;
        const factory = plugin.addTab.mock.calls.find(([options]) => options.type === STICKY_TAB)![0];
        factory.init.call(custom);
        const { onTitleChange } = mocks.mount.mock.lastCall![1].props;

        onTitleChange("Note", "1f4cc");
        const icon = headElement.querySelector(".item__icon")!;
        expect(icon.textContent).toBe("📌");
        onTitleChange("Note", "");
        expect(icon.textContent).toBe("");
        expect(icon.querySelector("use")?.getAttribute("href")).toBe("#iconFile");
        expect(tab.updateTitle).not.toHaveBeenCalled();
        expect(headElement.querySelectorAll(".item__icon, .item__graphic")).toHaveLength(1);
        runtime.dispose();
    });
    it.each([STICKY_TAB, PICKER_TAB])("acknowledges the %s window only after its component has mounted", (type) => {
        frontend.value = "desktop-window";
        const { plugin, ctx, views, runtime } = fixture();
        const view = {};
        const stop = vi.fn();
        mocks.mount.mockReturnValue(view);
        vi.mocked(ctx.sticky.windows.managesCurrent).mockReturnValue(true);
        vi.mocked(ctx.sticky.windows.attach).mockImplementation(() => {
            expect(mocks.mount).toHaveReturnedWith(view);
            expect(views.has(view)).toBe(true);
            return stop;
        });
        const custom = { data: { docId: "20261117000000-aaaaaaa", detached: true, windowToken: "window-request" },
            element: { classList: { add: vi.fn() } } } as unknown as Custom;
        const factory = plugin.addTab.mock.calls.find(([options]) => options.type === type)![0];
        factory.init.call(custom);
        expect(mocks.mount.mock.calls[0][1].props.floating).toBe(true);
        expect(ctx.sticky.windows.attach).toHaveBeenCalledWith(type === PICKER_TAB ? "picker" : custom.data.docId, "window-request");
        factory.destroy.call(custom);
        expect(stop).toHaveBeenCalledTimes(1);
        expect(mocks.unmount).toHaveBeenCalledWith(view);
        expect(views.size).toBe(0);
        runtime.dispose();
    });

    it("keeps native chrome styles exclusive to managed detached tabs and releases them with the last tab", () => {
        const child = new Window({ url: "http://localhost/stage/build/app/window.html" });
        vi.stubGlobal("location", child.location);
        frontend.value = "desktop-window";
        const { plugin, ctx, runtime } = fixture();
        vi.mocked(ctx.sticky.windows.attach).mockReturnValue(() => {});
        mocks.mount.mockImplementation(() => ({}));
        const styles = () => child.document.querySelectorAll("style[data-sn-sticky-window-chrome]");
        const open = (type: string) => {
            const custom = { data: { docId: "20261117000000-aaaaaaa", detached: true, windowToken: "window-request" },
                element: child.document.createElement("div") } as unknown as Custom;
            const factory = plugin.addTab.mock.calls.find(([options]) => options.type === type)![0];
            factory.init.call(custom);
            return () => factory.destroy.call(custom);
        };
        const unowned = open(STICKY_TAB);
        expect(styles()).toHaveLength(0);
        unowned();

        vi.mocked(ctx.sticky.windows.managesCurrent).mockReturnValue(true);
        const closeNote = open(STICKY_TAB);
        const closePicker = open(PICKER_TAB);
        expect(styles()).toHaveLength(1);
        closeNote();
        expect(styles()).toHaveLength(1);
        closePicker();
        expect(styles()).toHaveLength(0);

        open(STICKY_TAB);
        runtime.dispose();
        expect(styles()).toHaveLength(0);
    });

    it.each([STICKY_TAB, PICKER_TAB])("keeps unowned detached %s tabs inside their normal host layout", (type) => {
        frontend.value = "desktop-window";
        const { plugin, ctx, runtime } = fixture();
        mocks.mount.mockReturnValue({});
        const custom = { data: { docId: "20261117000000-aaaaaaa", detached: true, windowToken: "stale-or-moved-request" },
            element: { classList: { add: vi.fn() } } } as unknown as Custom;
        const factory = plugin.addTab.mock.calls.find(([options]) => options.type === type)![0];
        factory.init.call(custom);
        const id = type === PICKER_TAB ? "picker" : custom.data.docId;
        expect(ctx.sticky.windows.managesCurrent).toHaveBeenCalledWith(id, "stale-or-moved-request");
        expect(mocks.mount.mock.calls[0][1].props.floating).toBe(false);
        expect(ctx.sticky.windows.attach).toHaveBeenCalledWith(id, "stale-or-moved-request");
        runtime.dispose();
    });

    it.each([STICKY_TAB, PICKER_TAB])("does not grant window chrome to ordinary %s tabs in a child window", (type) => {
        frontend.value = "desktop-window";
        const { plugin, ctx, runtime } = fixture();
        vi.mocked(ctx.sticky.windows.managesCurrent).mockReturnValue(true);
        mocks.mount.mockReturnValue({});
        const custom = { data: { docId: "20261117000000-aaaaaaa", detached: false },
            element: { classList: { add: vi.fn() } } } as unknown as Custom;
        const factory = plugin.addTab.mock.calls.find(([options]) => options.type === type)![0];
        factory.init.call(custom);
        expect(mocks.mount.mock.calls[0][1].props.floating).toBe(false);
        expect(ctx.sticky.windows.managesCurrent).not.toHaveBeenCalled();
        expect(ctx.sticky.windows.attach).not.toHaveBeenCalled();
        runtime.dispose();
    });

    it.each([STICKY_TAB, PICKER_TAB])("does not acknowledge %s when component mounting fails", (type) => {
        frontend.value = "desktop-window";
        const { plugin, ctx, views, runtime } = fixture();
        mocks.mount.mockImplementation(() => { throw new Error("mount failed"); });
        const custom = { data: { docId: "20261117000000-aaaaaaa", detached: true, windowToken: "window-request" },
            element: { classList: { add: vi.fn() } } } as unknown as Custom;
        const factory = plugin.addTab.mock.calls.find(([options]) => options.type === type)![0];
        expect(() => factory.init.call(custom)).toThrow("mount failed");
        expect(ctx.sticky.windows.attach).not.toHaveBeenCalled();
        expect(views.size).toBe(0);
        runtime.dispose();
    });

    it("retries only uninitialized restored note and picker tabs once at layout readiness", () => {
        frontend.value = "desktop-window";
        const makeTab = (initialized: boolean): RestoredTab => ({ model: initialized ? {} : undefined,
            headElement: {}, parent: { switchTab: vi.fn() } });
        const note = makeTab(false), picker = makeTab(false), readyNote = makeTab(true), readyPicker = makeTab(true);
        mocks.getAllTabs.mockImplementation((type) => type === "syplugin-peek-sticky-notes" + STICKY_TAB ? [note, readyNote] : [picker, readyPicker]);
        const { runtime } = fixture();
        runtime.ready(); runtime.ready();
        expect(mocks.getAllTabs.mock.calls).toEqual([["syplugin-peek-sticky-notes" + STICKY_TAB], ["syplugin-peek-sticky-notes" + PICKER_TAB]]);
        expect(note.parent.switchTab).toHaveBeenCalledExactlyOnceWith(note.headElement);
        expect(picker.parent.switchTab).toHaveBeenCalledExactlyOnceWith(picker.headElement);
        expect(readyNote.parent.switchTab).not.toHaveBeenCalled();
        expect(readyPicker.parent.switchTab).not.toHaveBeenCalled();
        runtime.dispose();
    });

    it("defers system commands until layout readiness and registers each command once", () => {
        const { plugin, ctx, runtime } = fixture();
        expect(plugin.addCommand).not.toHaveBeenCalled(); expect(mocks.installDailyNote).not.toHaveBeenCalled();
        runtime.ready(); runtime.ready();
        expect(plugin.addTopBar).toHaveBeenCalledTimes(1);
        const commands = plugin.addCommand.mock.calls.map(([command]) => command);
        expect(commands.map(({ langKey, hotkey }) => [langKey, hotkey])).toEqual([
            ["stickyCreate", "⌥⇧⌘G"], ["stickyCreateInApp", "⌥⇧G"], ["stickyManager", "⌥⇧⌘L"],
            ["stickyFloatCurrentInApp", "⌥⇧H"], ["stickyFloatCurrentDesktop", "⌥⇧⌘H"],
        ]);
        expect(commands.filter((command) => typeof command.globalCallback === "function").map((command) => command.langKey))
            .toEqual(["stickyCreate", "stickyManager"]);
        expect(mocks.installDailyNote).toHaveBeenCalledExactlyOnceWith(plugin, ctx, expect.any(Function));
        runtime.dispose(); expect(plugin.eventBus.off).toHaveBeenCalledTimes(3);
        expect(mocks.stopDailyNote).toHaveBeenCalledTimes(1);
    });

    it("adds the library default to a legacy empty binding and keeps defaults through host keymap refreshes", () => {
        const { plugin, runtime } = fixture();
        const keymap = { plugin: { [plugin.name]: { stickyManager: { default: "", custom: "" } } as Record<string, Config.IKey> } };
        const config = { keymap };
        vi.stubGlobal("window", { siyuan: { config } });
        plugin.addCommand.mockImplementation((command) => {
            plugin.commands.push(command);
            command.customHotkey = (config.keymap.plugin[plugin.name][command.langKey] ??= { custom: command.hotkey }).custom;
        });
        mocks.installDailyNote.mockImplementationOnce((owner: Plugin) => {
            owner.addCommand({ langKey: "stickyOpenTodayDailyNote", hotkey: "⌥⇧⌘5", globalCallback: vi.fn() });
            return mocks.stopDailyNote;
        });
        runtime.ready();
        expect(config.keymap.plugin[plugin.name].stickyManager).toEqual({ default: "⌥⇧⌘L", custom: "⌥⇧⌘L" });

        const refreshKeymap = (saved: Record<string, Config.IKey>) => {
            config.keymap = { plugin: { [plugin.name]: saved } };
            for (const command of plugin.commands) command.customHotkey = saved[command.langKey]?.custom ?? "";
        };
        const hotkeys = () => Object.fromEntries(plugin.commands.map(({ langKey, customHotkey }) => [langKey, customHotkey]));
        refreshKeymap({});
        expect(hotkeys()).toMatchObject({ stickyManager: "⌥⇧⌘L", stickyFloatCurrentDesktop: "⌥⇧⌘H", stickyOpenTodayDailyNote: "⌥⇧⌘5" });
        refreshKeymap({ stickyManager: { default: "", custom: "", bindings: { version: 1, keys: [] } } });
        expect(hotkeys().stickyManager).toBe("⌥⇧⌘L");
        expect(config.keymap.plugin[plugin.name].stickyManager.bindings?.keys).toEqual(["⌥⇧⌘L"]);
        refreshKeymap({ stickyManager: { default: "", custom: "⌥F8", bindings: { version: 1, keys: ["⌥F8"], defaults: [] } } });
        expect(hotkeys().stickyManager).toBe("⌥F8");
        expect(config.keymap.plugin[plugin.name].stickyManager).toEqual({
            default: "⌥⇧⌘L", custom: "⌥F8", bindings: { version: 1, keys: ["⌥F8"], defaults: ["⌥⇧⌘L"] },
        });
        refreshKeymap({ stickyManager: { default: "⌥⇧⌘L", custom: "" }, stickyFloatCurrentDesktop: { custom: "" }, stickyOpenTodayDailyNote: { custom: "⌥F9" } });
        expect(hotkeys()).toMatchObject({ stickyManager: "", stickyFloatCurrentDesktop: "", stickyOpenTodayDailyNote: "⌥F9" });
        runtime.dispose();
    });

    it("opens the library from both desktop callbacks and reports an opening failure", async () => {
        const { plugin, ctx, runtime } = fixture(); runtime.ready();
        const command = plugin.commands.find(({ langKey }) => langKey === "stickyManager")!;
        const openManager = vi.mocked(ctx.openManager);
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});
        try {
            openManager.mockRejectedValueOnce(new Error("Cannot open library"));
            command.callback();
            command.globalCallback();
            await vi.waitFor(() => expect(showMessage).toHaveBeenCalledWith("Cannot open library", 7000, "error"));
            expect(openManager).toHaveBeenCalledTimes(2);
        } finally {
            logged.mockRestore();
            runtime.dispose();
        }
    });

    it("routes the two creation bindings and ignores queued commands after disposal", async () => {
        const { plugin, ctx, runtime } = fixture(); runtime.ready();
        const desktop = plugin.addCommand.mock.calls.find(([command]) => command.langKey === "stickyCreate")![0];
        const inApp = plugin.addCommand.mock.calls.find(([command]) => command.langKey === "stickyCreateInApp")![0];
        desktop.globalCallback(); inApp.callback();
        await Promise.resolve();
        expect(ctx.sticky.create).toHaveBeenNthCalledWith(1, "floating");
        expect(ctx.sticky.create).toHaveBeenNthCalledWith(2, "in-app");
        desktop.globalCallback(); runtime.dispose(); inApp.callback();
        await Promise.resolve();
        expect(ctx.sticky.create).toHaveBeenCalledTimes(2);
    });

    it("does not register duplicate commands in independent note windows", () => {
        frontend.value = "desktop-window";
        const { plugin, runtime } = fixture(); runtime.ready();
        expect(plugin.addCommand).not.toHaveBeenCalled(); expect(plugin.addTopBar).not.toHaveBeenCalled();
        expect(mocks.installDailyNote).not.toHaveBeenCalled(); runtime.dispose();
    });
    it("opens the manager from the toolbar and offers creation, picker and settings in its menu", async () => {
        frontend.value = "desktop";
        const { plugin, ctx, runtime } = fixture(); runtime.ready();
        const entry = plugin.addTopBar.mock.calls[0][0];
        expect(entry).toMatchObject({ icon: "iconStickyNotesManager", title: "sticky.manager" });
        entry.callback(); await Promise.resolve();
        expect(ctx.openManager).toHaveBeenCalledTimes(1);
        expect(ctx.sticky.create).not.toHaveBeenCalled();
        const items: { label: string; click: () => void }[] = [];
        entry.contextMenu({ addItem: (item: typeof items[number]) => items.push(item), addSeparator: vi.fn() });
        expect(items.map((item) => item.label)).toEqual(["sticky.manager", "sticky.createInApp", "sticky.createFloating", "stickyPicker", "sticky.settings"]);
        items.find((item) => item.label === "sticky.createFloating")!.click();
        items.find((item) => item.label === "stickyPicker")!.click();
        items.find((item) => item.label === "sticky.settings")!.click();
        await Promise.resolve();
        expect(ctx.sticky.create).toHaveBeenLastCalledWith("floating");
        expect(ctx.sticky.windows.picker).toHaveBeenCalledTimes(1);
        expect(ctx.openSettings).toHaveBeenCalledWith("sticky");
        runtime.dispose();
    });
    it.each(["browser-desktop", "desktop"])("exposes only the in-app bindings when native windows are unavailable in %s", async (host) => {
        frontend.value = host;
        const { plugin, ctx, runtime } = fixture();
        Object.defineProperty(ctx.sticky.windows, "supported", { value: false });
        runtime.ready();
        const items: { label: string }[] = [];
        plugin.addTopBar.mock.calls[0][0].contextMenu({ addItem: (item: typeof items[number]) => items.push(item), addSeparator: vi.fn() });
        expect(items.map((item) => item.label)).toEqual(["sticky.manager", "sticky.createInApp", "stickyPicker", "sticky.settings"]);
        const commands = plugin.addCommand.mock.calls.map(([command]) => command);
        expect(commands.map(({ langKey, hotkey }) => [langKey, hotkey])).toEqual([
            ["stickyCreate", ""], ["stickyCreateInApp", "⌥⇧G"], ["stickyManager", "⌥⇧⌘L"],
            ["stickyFloatCurrentInApp", "⌥⇧H"],
        ]);
        expect(commands.every((command) => command.globalCallback === undefined)).toBe(true);
        expect(mocks.installDailyNote).not.toHaveBeenCalled();
        commands.find((command) => command.langKey === "stickyCreate")!.callback();
        commands.find((command) => command.langKey === "stickyManager")!.callback();
        await Promise.resolve();
        expect(ctx.sticky.create).toHaveBeenCalledExactlyOnceWith();
        expect(ctx.openManager).toHaveBeenCalledOnce();
        runtime.dispose();
    });
});
