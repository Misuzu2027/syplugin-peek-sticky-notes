import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { App, Plugin } from "siyuan";
import { get } from "svelte/store";
import { DEFAULT_DEVICE_SETTINGS, type DeviceSettingsStore } from "@/settings";
import type { StickyService } from "./service";
import type { NativeDesktop, NativeDockWindow, NativeDockWindowConstructor, NativeWindow } from "./native";
import { StickyWindows } from "./windows";
import * as windowsBorder from "./windows-border";
import { StickyNoteUnavailableError } from "./repository";
import { NATIVE_DOCK_MOTION_DURATION } from "./native-dock";

const mocks = vi.hoisted(() => ({ frontend: "desktop", native: undefined as NativeDesktop | undefined,
    openMobileFileById: vi.fn(), openTab: vi.fn(), openWindow: vi.fn(), startFullscreen: vi.fn() }));
vi.mock("siyuan", () => ({ getFrontend: () => mocks.frontend, openTab: mocks.openTab, openMobileFileById: mocks.openMobileFileById, openWindow: mocks.openWindow, showMessage: vi.fn() }));
vi.mock("./native", async (actual) => ({ ...await actual<object>(), nativeDesktop: () => mocks.native }));
vi.mock("./fullscreen", () => ({ watchDesktopFullscreen: (_native: NativeDesktop, changed: typeof fullscreenChanged) => {
    mocks.startFullscreen();
    fullscreenChanged = changed;
    changed(initialFullscreen);
    return stopFullscreen;
} }));
let fullscreenChanged: (ids: ReadonlySet<number> | undefined) => void;
let initialFullscreen: ReadonlySet<number> | undefined;
const stopFullscreen = vi.fn();
class MemoryStorage implements Storage {
    data = new Map<string, string>();
    get length() { return this.data.size; }
    key(index: number) { return [...this.data.keys()][index] ?? null; }
    getItem(key: string) { return this.data.get(key) ?? null; }
    setItem(key: string, value: string) { this.data.set(key, value); }
    removeItem(key: string) { this.data.delete(key); }
    clear() { this.data.clear(); }
}
function fakeWindow(id: number, url = "http://localhost/stage/build/app/") {
    const events = new Map<string, Set<(...args: unknown[]) => void>>();
    let destroyed = false, visible = true, maximized = false, minimized = false, minimizable = true, pinned = false, fullScreen = false;
    let bounds = { x: 12, y: 18, width: 1000, height: 800 }, normal = { ...bounds };
    let minimizedBounds: typeof bounds | undefined;
    const emit = (event: string, ...args: unknown[]) => { for (const listener of [...events.get(event) ?? []]) listener(...args); };
    const changeBounds = (next: typeof bounds, event?: string) => {
        bounds = { ...next }; normal = { ...next };
        if (event) emit(event);
    };
    const finishClose = () => { destroyed = true; emit("closed"); };
    const win = { id, webContents: { getURL: () => url }, delayedClose: false as boolean,
        isDestroyed: () => destroyed, isMinimized: () => minimized, isVisible: () => visible, isFocused: (): boolean => true, isAlwaysOnTop: () => pinned,
        getBackgroundColor: () => "#ffffff", setBackgroundColor: vi.fn(),
        show: vi.fn(() => { visible = true; emit("show"); }), showInactive: vi.fn(() => {
            if (minimized && minimizedBounds) changeBounds(minimizedBounds);
            minimized = false; visible = true; emit("show");
        }),
        hide: vi.fn(() => { visible = false; emit("hide"); }), focus: vi.fn(() => emit("focus")),
        moveTop: vi.fn(), restore: vi.fn(() => { minimized = false; visible = true; emit("restore"); }), setAlwaysOnTop: vi.fn((next: boolean) => { pinned = next; emit("always-on-top-changed"); }),
        setBounds: vi.fn((next) => changeBounds(next, "resized")), setMinimumSize: vi.fn(),
        isMaximized: () => maximized, isFullScreen: () => fullScreen,
        isMinimizable: () => minimizable, setMinimizable: vi.fn((enabled: boolean) => { minimizable = enabled; }),
        setFullScreen: vi.fn((next: boolean) => { fullScreen = next; emit(next ? "enter-full-screen" : "leave-full-screen"); }),
        maximize: vi.fn(() => { maximized = true; bounds = { x: 0, y: 0, width: 1920, height: 1080 }; emit("resized"); }),
        unmaximize: vi.fn(() => { maximized = false; bounds = normal; emit("unmaximize"); emit("resized"); }),
        getBounds: () => ({ ...bounds }), getNormalBounds: () => ({ ...normal }),
        on(event: string, listener: (...args: unknown[]) => void) { if (!events.has(event)) events.set(event, new Set()); events.get(event)!.add(listener); },
        prependListener(event: string, listener: (...args: unknown[]) => void) { events.set(event, new Set([listener, ...events.get(event) ?? []])); },
        removeListener(event: string, listener: (...args: unknown[]) => void) { events.get(event)?.delete(listener); },
        close: vi.fn(() => { emit("close"); if (!win.delayedClose) finishClose(); }),
    } satisfies NativeWindow & { delayedClose: boolean };
    return Object.assign(win, { emit, finishClose, changeBounds, moveNatively(next: typeof bounds, proposed = next) {
        // The native frame may already have moved when the renderer receives will-move.
        changeBounds(next);
        emit("will-move", {}, proposed);
        emit("move");
    }, minimize: () => {
        minimizedBounds = { ...bounds }; minimized = true; emit("minimize");
    }, clearListeners: () => events.clear() });
}
const first = "20261117000000-aaaaaaa", second = "20261117000000-bbbbbbb";
const managers: StickyWindows[] = [];
let current: ReturnType<typeof fakeWindow>, child: ReturnType<typeof fakeWindow>;
let nativeWindows: Map<number, ReturnType<typeof fakeWindow>>;
let appEvents: Map<string, () => void>;
let autoReady: boolean;
let detach: () => void;
let attach: (custom: { docId?: string; windowToken: string }) => void;
function fixture(settings = DEFAULT_DEVICE_SETTINGS) {
    const service = { read: vi.fn(), readFloating: vi.fn().mockResolvedValue({ id: first, title: "Note", archived: false, isSticky: true, tags: [] }),
        invalidate: vi.fn(), source: { label: "Notes" } };
    const manager = new StickyWindows({ name: "syplugin-peek-sticky-notes" } as Plugin, {} as App,
        { key: "settings", get: () => settings, reload: vi.fn() } as unknown as DeviceSettingsStore, service as unknown as StickyService);
    managers.push(manager);
    const panels = { open: vi.fn(), close: vi.fn(), dispose: vi.fn() };
    manager.setPanels(panels);
    attach = (data) => {
        const main = current;
        current = child; mocks.frontend = "desktop-window";
        detach = manager.attach(data.docId ?? "picker", data.windowToken);
        mocks.frontend = "desktop"; current = main;
    };
    return { manager, service, panels };
}
function restoredWindow(manager: StickyWindows, phase: "opening" | "ready", expiresIn = 15000) {
    const token = "restored-window-request";
    const url = new URL("http://localhost/stage/build/app/window.html");
    url.searchParams.set("json", JSON.stringify([{ instance: "Tab", children: { instance: "Custom", customModelType: "syplugin-peek-sticky-notessticky-note",
        customModelData: { docId: first, windowToken: token, detached: true } } }]));
    child = fakeWindow(2, url.href); nativeWindows.set(child.id, child);
    manager.storage.write(first, { open: true });
    localStorage.setItem(manager.storage.prefix + "runtime:42:" + first,
        JSON.stringify({ token, phase, windowId: child.id, expiresAt: Date.now() + expiresIn }));
    return { child, token };
}
function trackPanels(manager: StickyWindows) {
    const entries = new Map<string, boolean>();
    const listeners = new Set<() => void>();
    const changed = () => { for (const listener of listeners) listener(); };
    const panels = {
        open: vi.fn((id: string, _options?: { focus?: boolean }) => { entries.set(id, false); changed(); }),
        close: vi.fn((id: string) => { entries.delete(id); changed(); }),
        dock: vi.fn((id: string) => { if (entries.has(id)) { entries.set(id, true); changed(); } }),
        locate: vi.fn((id: string) => { if (entries.has(id)) { entries.set(id, false); changed(); } }),
        surface: (id: string) => ({ kind: "in-app", state: entries.has(id) ? entries.get(id) ? "docked" : "visible" : "closed", pinned: false }) as const,
        list: () => [...entries.keys()].map((id) => ({ id })),
        subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
        dispose: () => { entries.clear(); changed(); },
    };
    manager.setPanels(panels);
    return panels;
}
function fakeDockWindows(loadURL = vi.fn(async () => {})) {
    const desktop = mocks.native!;
    desktop.screen.getCursorScreenPoint ??= () => ({ x: 500, y: 350 });
    const surfaces: ReturnType<typeof fakeWindow>[] = [];
    const lookup = desktop.BrowserWindow;
    desktop.BrowserWindow = Object.assign(function ({ x, y, width, height }: ConstructorParameters<NativeDockWindowConstructor>[0]) {
        const window = fakeWindow(80 + surfaces.length, "data:text/html,dock");
        window.changeBounds({ x, y, width, height });
        window.hide();
        surfaces.push(window);
        return Object.assign(window, { destroy: window.finishClose, loadURL,
            setIgnoreMouseEvents: vi.fn(), webContents: { ...window.webContents, executeJavaScript: vi.fn(async () => {}) } });
    }, lookup) as unknown as NativeDockWindowConstructor;
    Object.assign(window, { matchMedia: () => ({ matches: true }) });
    return surfaces;
}
beforeEach(() => {
    vi.clearAllMocks(); mocks.frontend = "desktop"; autoReady = true;
    initialFullscreen = new Set();
    vi.stubGlobal("localStorage", new MemoryStorage());
    vi.stubGlobal("location", { origin: "http://localhost" }); vi.stubGlobal("navigator", {}); vi.stubGlobal("BroadcastChannel", undefined);
    vi.stubGlobal("window", { siyuan: { config: { system: { workspaceDir: "test" } } }, addEventListener: vi.fn(), removeEventListener: vi.fn() });
    current = fakeWindow(1); nativeWindows = new Map([[1, current]]); appEvents = new Map();
    mocks.native = { getCurrentWindow: () => current,
        BrowserWindow: { fromId: (id) => nativeWindows.get(id) ?? null, getAllWindows: () => [...nativeWindows.values()] }, process: { pid: 42, platform: "win32" },
        screen: { getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }] },
        app: { on: (event, callback) => { appEvents.set(event, callback); }, removeListener: (event) => { appEvents.delete(event); } } };
    mocks.openTab.mockImplementation(async (options) => ({ id: "tab", options, parent: { removeTab: vi.fn() } }));
    mocks.openWindow.mockImplementation(({ tab }) => {
        const custom = tab.options.custom;
        const url = new URL("http://localhost/stage/build/app/window.html");
        url.searchParams.set("json", JSON.stringify([{ instance: "Tab", children: { instance: "Custom", customModelType: custom.id, customModelData: custom.data } }]));
        child = fakeWindow(nativeWindows.size + 1, url.href); nativeWindows.set(child.id, child);
        if (autoReady) attach(custom.data);
    });
});

describe("sticky surface management", () => {
    it.each(["mobile", "browser-mobile"])("dismisses note and home sheets before opening a valid document on %s", async (frontend) => {
        mocks.frontend = frontend; mocks.native = undefined;
        const { manager } = fixture();
        const dialog = (home: boolean, notes: boolean) => ({
            element: { dataset: {}, classList: { contains: (name: string) => home && name === "home-mobile-sheet" },
                querySelector: (selector: string) => notes && selector === ".sn-mobile-page" },
            destroy: vi.fn(),
        });
        const home = dialog(true, false), library = dialog(false, true), other = dialog(false, false);
        Object.assign(window.siyuan, { dialogs: [other, home, library] });
        await manager.openDocument("invalid");
        expect(library.destroy).not.toHaveBeenCalled();
        await manager.openDocument(first, { shiftKey: true });
        expect(mocks.openMobileFileById).toHaveBeenCalledExactlyOnceWith({}, first);
        expect(library.destroy).toHaveBeenCalledBefore(mocks.openMobileFileById);
        expect(home.destroy).toHaveBeenCalledBefore(mocks.openMobileFileById);
        expect(other.destroy).not.toHaveBeenCalled();
        expect(mocks.openTab).not.toHaveBeenCalled();
    });
    it("only closes a panel after its own editor has saved", async () => {
        const { manager, panels } = fixture();
        let finish!: () => void;
        const flush = vi.fn<() => Promise<void>>().mockRejectedValueOnce(new Error("offline"))
            .mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
        const other = vi.fn();
        manager.registerEditorFlush(first, "in-app", flush);
        manager.registerEditorFlush(second, "in-app", other);
        await expect(manager.closeSurface(first, "in-app")).rejects.toThrow("sticky.flushEditsFailed");
        expect(panels.close).not.toHaveBeenCalled();
        const closing = manager.closeSurface(first, "in-app");
        await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
        expect(panels.close).not.toHaveBeenCalled();
        finish(); await closing;
        expect(panels.close).toHaveBeenCalledExactlyOnceWith(first);
        expect(other).not.toHaveBeenCalled();
    });

    it("waits for an owned desktop editor acknowledgement before closing its window", async () => {
        const channel = { postMessage: vi.fn(), close: vi.fn(), onmessage: undefined as ((event: { data: unknown }) => void) | undefined };
        vi.stubGlobal("BroadcastChannel", class { constructor() { return channel; } });
        const { manager } = fixture();
        const main = current;
        const { child, token } = restoredWindow(manager, "ready");
        const flush = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
        mocks.frontend = "desktop-window"; current = child;
        const unregister = manager.registerEditorFlush(first, "desktop", flush);
        mocks.frontend = "desktop"; current = main;
        const closing = manager.closeSurface(first, "desktop");
        expect(child.close).not.toHaveBeenCalled();
        const request = channel.postMessage.mock.lastCall?.[0];
        expect(request).toMatchObject({ type: "flush-native-editor", id: first, token });
        mocks.frontend = "desktop-window"; current = child;
        channel.onmessage!({ data: { ...request, token: "another-window" } });
        expect(flush).not.toHaveBeenCalled();
        channel.onmessage!({ data: request });
        await vi.waitFor(() => expect(channel.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ type: "surface-result", ok: true })));
        mocks.frontend = "desktop"; current = main;
        channel.onmessage!({ data: channel.postMessage.mock.lastCall?.[0] });
        await closing;
        expect(flush).toHaveBeenCalledOnce(); expect(child.close).toHaveBeenCalledOnce();
        unregister();
    });

    it("relays scoped document changes across renderers while accepting older full notifications", () => {
        const channel = { postMessage: vi.fn(), close: vi.fn(), onmessage: undefined as ((event: { data: unknown }) => void) | undefined };
        vi.stubGlobal("BroadcastChannel", class { constructor() { return channel; } });
        const { manager, service } = fixture();
        manager.changed(new Set([first]));
        expect(channel.postMessage).toHaveBeenLastCalledWith({ type: "documents-changed", ids: [first] });
        channel.onmessage!({ data: { type: "documents-changed", ids: [first] } });
        expect(service.invalidate).toHaveBeenLastCalledWith(false, new Set([first]));
        channel.onmessage!({ data: { type: "documents-changed", ids: [first, "invalid"] } });
        expect(service.invalidate).toHaveBeenLastCalledWith(false, undefined);
        channel.onmessage!({ data: "changed" });
        expect(service.invalidate).toHaveBeenLastCalledWith(false);
    });

    it("watches external fullscreen only while a dock-capable native note is managed", async () => {
        fakeDockWindows();
        const { manager, panels } = fixture();
        const setFullscreen = vi.fn();
        manager.setPanels({ ...panels, setFullscreen });
        current.setFullScreen(true);
        expect(setFullscreen).toHaveBeenLastCalledWith(true);
        current.setFullScreen(false);
        expect(setFullscreen).toHaveBeenLastCalledWith(false);
        await manager.openPanel(first);
        await manager.picker();
        expect(mocks.startFullscreen).not.toHaveBeenCalled();

        await manager.open(first);
        await manager.open(second);
        expect(mocks.startFullscreen).toHaveBeenCalledOnce();
        manager.closeNative(first);
        expect(stopFullscreen).not.toHaveBeenCalled();
        manager.closeNative(second);
        expect(stopFullscreen).toHaveBeenCalledOnce();
    });

    it("waits for a fresh snapshot before showing a dock after the probe restarts", async () => {
        const tabs = fakeDockWindows();
        const { manager } = fixture();
        await manager.open(first);
        const previousProbe = fullscreenChanged;
        manager.closeNative(first);

        initialFullscreen = undefined;
        await manager.open(first);
        expect(mocks.startFullscreen).toHaveBeenCalledTimes(2);
        await manager.dockSurface(first, "desktop");
        expect(tabs[0].isVisible()).toBe(false);

        previousProbe(new Set());
        expect(tabs[0].isVisible()).toBe(false);
        fullscreenChanged(new Set());
        expect(tabs[0].isVisible()).toBe(true);
    });

    it("coalesces native move previews without writing window bounds or committing a stale proposal", async () => {
        const tabs = fakeDockWindows();
        const readCursor = vi.fn(() => ({ x: 300, y: 250 }));
        mocks.native!.screen.getCursorScreenPoint = readCursor;
        const { manager } = fixture();
        await manager.open(first);
        vi.useFakeTimers();
        const initial = { x: 120, y: 110, width: 360, height: 420 };
        child.changeBounds(initial, "move");
        child.setBounds.mockClear();
        child.moveNatively({ ...initial, x: 170, y: 130 });
        child.moveNatively({ ...initial, x: 220, y: 130 });
        child.moveNatively({ ...initial, x: 175, y: 150 });
        expect(readCursor).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(32);
        expect(readCursor).toHaveBeenCalledTimes(1);
        expect(child.setBounds).not.toHaveBeenCalled();
        expect(manager.state(first).normalBounds).toEqual(initial);

        const released = { ...initial, x: 145, y: 170 };
        child.moveNatively(released, { ...released, x: 0 });
        child.emit("moved");
        expect(manager.state(first).normalBounds).toEqual(released);
        readCursor.mockClear();
        await vi.advanceTimersByTimeAsync(50);
        expect(readCursor).not.toHaveBeenCalled();
        expect(tabs).toHaveLength(0);
        expect(child.setBounds).not.toHaveBeenCalled();
    });

    it.each([false, true])("clears the preview and preserves pinned=%s when Windows cancels a move", async (pinned) => {
        const tabs = fakeDockWindows();
        mocks.native!.screen.getCursorScreenPoint = () => ({ x: 80, y: 190 });
        const { manager } = fixture();
        await manager.open(first);
        manager.pin(first, pinned);
        const preview = vi.fn(async () => {});
        Object.assign(child.webContents, { executeJavaScript: preview });
        vi.useFakeTimers();
        const initial = { x: 120, y: 160, width: 360, height: 420 };
        child.changeBounds(initial, "move");
        child.moveNatively({ ...initial, x: 0 });
        await vi.advanceTimersByTimeAsync(32);
        expect(preview).toHaveBeenLastCalledWith(expect.stringContaining('"side":"left"'));
        expect(child.isAlwaysOnTop()).toBe(pinned);

        // Windows returns the note to its original position when Escape cancels the move.
        child.changeBounds(initial, "move");
        child.emit("moved");
        expect(preview).toHaveBeenLastCalledWith(expect.stringContaining('"side":""'));
        expect(tabs).toHaveLength(0);
        expect(manager.state(first)).toMatchObject({ normalBounds: initial, pinned });
        expect(manager.state(first).dock).toBeUndefined();
    });

    it("leaves Windows Snap in control when it arranges the note at the end of a move", async () => {
        const tabs = fakeDockWindows();
        mocks.native!.screen.getCursorScreenPoint = () => ({ x: 80, y: 190 });
        const { manager } = fixture();
        await manager.open(first);
        const isSnapped = vi.fn(() => true);
        Object.assign(child, { isSnapped });
        vi.useFakeTimers();
        child.setBounds.mockClear();
        child.moveNatively({ x: 0, y: 160, width: 360, height: 420 });
        const snapped = { x: 0, y: 0, width: 960, height: 1080 };
        child.changeBounds(snapped, "resize");
        child.emit("moved");
        await vi.advanceTimersByTimeAsync(50);
        expect(isSnapped).toHaveBeenCalledOnce();
        expect(child.getBounds()).toEqual(snapped);
        expect(child.setBounds).not.toHaveBeenCalled();
        expect(tabs).toHaveLength(0);
        expect(manager.state(first).dock).toBeUndefined();
    });

    it("discards a scheduled native drag preview and release after the note is hidden", async () => {
        const tabs = fakeDockWindows();
        const readCursor = vi.fn(() => ({ x: 80, y: 190 }));
        mocks.native!.screen.getCursorScreenPoint = readCursor;
        const { manager } = fixture();
        await manager.open(first);
        vi.useFakeTimers();
        const edge = { x: 0, y: 160, width: 360, height: 420 };
        child.moveNatively(edge);
        child.hide();
        child.show();
        child.setBounds.mockClear();
        child.emit("moved");
        await vi.advanceTimersByTimeAsync(50);
        expect(readCursor).not.toHaveBeenCalled();
        expect(child.setBounds).not.toHaveBeenCalled();
        expect(tabs).toHaveLength(0);
        expect(manager.state(first).dock).toBeUndefined();
    });

    it("docks a sticky drag that touches the edge and morphs the original note without persisting dock topmost", async () => {
        const desktop = mocks.native!;
        let pointer = { x: 999, y: 360 };
        const left = { x: 0, y: 0, width: 1000, height: 800 };
        const right = { ...left, x: 1000 };
        desktop.screen.getAllDisplays = () => [{ id: 10, bounds: left, workArea: left }, { id: 20, bounds: right, workArea: right }];
        desktop.screen.getCursorScreenPoint = () => pointer;
        const nearestDisplay = vi.fn((point: { x: number }) => point.x < right.x
            ? { id: 10, bounds: left, workArea: left } : { id: 20, bounds: right, workArea: right });
        desktop.screen.getDisplayNearestPoint = nearestDisplay;
        const surfaces: { win: ReturnType<typeof fakeWindow>; script: Mock<(source: string) => Promise<void>>; ignoreMouse: Mock;
            drawing: { tab: boolean; frame: boolean } }[] = [];
        const handoff: string[] = [];
        type PaintSurface = "tab" | "overlay" | "note";
        const pendingPaints = new Map<PaintSurface, Promise<void>>();
        const deferPaint = (surface: PaintSurface) => {
            let release!: () => void;
            pendingPaints.set(surface, new Promise<void>((resolve) => { release = resolve; }));
            return release;
        };
        const takePendingPaint = (surface: PaintSurface, source: string) => {
            if (!source.includes("requestAnimationFrame")) return;
            const pending = pendingPaints.get(surface);
            pendingPaints.delete(surface);
            return pending;
        };
        const motionCount = () => surfaces.flatMap(({ script }) => script.mock.calls.filter(([source]) => source.includes("frame.animate("))).length;
        const expectHandoff = (incoming: string, outgoing: string) => {
            expect(handoff).toContain(incoming);
            expect(handoff).toContain(outgoing);
            expect(handoff.indexOf(incoming)).toBeLessThan(handoff.indexOf(outgoing));
        };
        const lookup = desktop.BrowserWindow;
        desktop.BrowserWindow = Object.assign(function ({ x, y, width, height, thickFrame }: ConstructorParameters<NativeDockWindowConstructor>[0]) {
            expect(thickFrame).toBe(false);
            const index = surfaces.length;
            const window = fakeWindow(99 + index, "data:text/html,dock");
            const ignoreMouse = vi.fn();
            const drawing = { tab: false, frame: false };
            let paintSurface: PaintSurface = "tab";
            const script = vi.fn(async (source: string) => {
                if (source.includes('document.getElementById("edge-tab").hidden = !visible')) {
                    drawing.tab = source.endsWith("(true)");
                    handoff.push(drawing.tab ? "tab:reveal" : "tab:conceal");
                }
                if (source.includes("frame.hidden = false")) {
                    paintSurface = "overlay";
                    drawing.frame = true;
                }
                if (source.includes("frame.hidden = true")) {
                    drawing.frame = false;
                    handoff.push("overlay:clear");
                }
                if (source.includes("requestAnimationFrame")) {
                    await takePendingPaint(paintSurface, source);
                    handoff.push(paintSurface === "overlay" && !drawing.frame ? "overlay:blank-painted" : `${paintSurface}:painted`);
                }
                if (source.includes("frame.animate(")) await new Promise((resolve) => setTimeout(resolve, NATIVE_DOCK_MOTION_DURATION));
            });
            window.changeBounds({ x, y, width, height });
            window.hide();
            window.hide.mockClear();
            surfaces.push({ win: window, script, ignoreMouse, drawing });
            return Object.assign(window, {
                destroy: window.finishClose, loadURL: async () => {},
                setIgnoreMouseEvents: ignoreMouse, webContents: { ...window.webContents, executeJavaScript: script },
            });
        }, lookup) as unknown as NativeDockWindowConstructor;
        const channel = { postMessage: vi.fn(), close: vi.fn(), onmessage: undefined as ((event: { data: unknown }) => void) | undefined };
        vi.stubGlobal("BroadcastChannel", class { constructor() { return channel; } });
        const { manager, service } = fixture();
        await manager.open(first);
        const previewRemoval = 'getElementById("sn-native-dock-preview")?.remove()';
        const noteScript = vi.fn(async (source: string) => {
            if (source.includes(previewRemoval)) handoff.push("note:preview-cleared");
            return takePendingPaint("note", source);
        });
        const capturePage = vi.fn(async () => ({ isEmpty: () => false, toDataURL: () => "data:image/png;base64,drop-frame" }));
        Object.assign(child.webContents, { executeJavaScript: noteScript, capturePage });
        child.on("show", () => { handoff.push("note:show"); });
        child.on("hide", () => { handoff.push("note:hide"); });
        vi.useFakeTimers();
        const move = (x: number, manual: boolean) => {
            const bounds = { x, y: 160, width: 360, height: 420 };
            if (manual) child.moveNatively(bounds);
            else child.changeBounds(bounds, "move");
        };
        move(820, true);
        child.emit("moved");
        expect(manager.state(first).dock).toBeUndefined();
        expect(noteScript).not.toHaveBeenCalled();
        pointer = { x: 0, y: 360 };
        move(-180, false);
        child.emit("moved");
        expect(manager.state(first).dock).toBeUndefined();
        move(24, false);
        child.emit("moved");
        expect(manager.state(first).dock).toBeUndefined();
        expect(noteScript).not.toHaveBeenCalled();
        const token = JSON.parse(localStorage.getItem(manager.storage.prefix + "runtime:42:" + first)!).token;
        const edge = { x: 101, y: 190 };
        child.setBounds.mockClear();
        nearestDisplay.mockClear();
        pointer = { x: 105, y: 190 };
        move(4, true);
        await vi.advanceTimersByTimeAsync(32);
        expect(noteScript).not.toHaveBeenCalled();
        expect(nearestDisplay).not.toHaveBeenCalled();
        expect(manager.state(first).normalBounds?.x).toBe(24);
        pointer = edge;
        move(0, true);
        await vi.advanceTimersByTimeAsync(32);
        expect(nearestDisplay).toHaveBeenCalledExactlyOnceWith(edge);
        expect(noteScript).toHaveBeenLastCalledWith(expect.stringContaining('"side":"left"'));
        expect(manager.state(first).dock).toBeUndefined();
        pointer = { x: 105, y: 190 };
        move(4, true);
        await vi.advanceTimersByTimeAsync(32);
        expect(noteScript).toHaveBeenLastCalledWith(expect.stringContaining('"side":""'));
        pointer = edge;
        move(0, true);
        await vi.advanceTimersByTimeAsync(200);
        expect(child.setBounds).not.toHaveBeenCalled();
        expect(surfaces).toHaveLength(1);
        expect(surfaces[0].win.isVisible()).toBe(true);
        expect(surfaces[0].drawing.frame).toBe(false);
        const releasePreviewPaint = deferPaint("note");
        const releaseFirstPaint = deferPaint("overlay");
        const releaseTabPaint = deferPaint("tab");
        child.emit("moved");
        const bounds = { x: 0, y: 160, width: 360, height: 420 };
        const compactBounds = { x: 0, y: 118, width: 44, height: 144 };
        const expandedBounds = { ...bounds, x: 0, y: compactBounds.y };
        await vi.advanceTimersByTimeAsync(30);
        const [{ win: overlay, drawing: overlayDrawing, ignoreMouse },
            { win: tab, script: tabScript, drawing: tabDrawing, ignoreMouse: tabIgnoreMouse }] = surfaces;
        expect(tab.getBounds()).toEqual(compactBounds);
        expect(tab.isVisible()).toBe(true);
        expect(tabDrawing.tab).toBe(false);
        expect(tabIgnoreMouse).toHaveBeenLastCalledWith(true);
        expect(overlay.getBounds().width).toBe(360);
        expect(overlay.isVisible()).toBe(true);
        expect(overlayDrawing.frame).toBe(false);
        expect(child.isVisible()).toBe(true);
        expect(motionCount()).toBe(0);
        expect(ignoreMouse).toHaveBeenCalledWith(true);
        expect(noteScript).toHaveBeenCalledWith(expect.stringContaining('"committed":true'));
        expect(noteScript).not.toHaveBeenCalledWith(expect.stringContaining(previewRemoval));
        expect(capturePage).not.toHaveBeenCalled();
        releasePreviewPaint();
        await vi.advanceTimersByTimeAsync(0);
        expect(capturePage).toHaveBeenCalledTimes(1);
        expect(overlayDrawing.frame).toBe(true);
        expect(child.isVisible()).toBe(true);
        expect(noteScript).not.toHaveBeenCalledWith(expect.stringContaining(previewRemoval));
        expect(motionCount()).toBe(0);
        const releaseCompositorPaint = deferPaint("overlay");
        releaseFirstPaint();
        await vi.advanceTimersByTimeAsync(30);
        expect(child.isVisible()).toBe(true);
        expect(motionCount()).toBe(0);
        releaseCompositorPaint();
        await vi.advanceTimersByTimeAsync(0);
        expect(motionCount()).toBe(1);
        expect(child.isVisible()).toBe(false);
        expectHandoff("overlay:painted", "note:hide");
        expectHandoff("note:hide", "note:preview-cleared");
        expect(surfaces[0].script).toHaveBeenCalledWith(expect.stringContaining('"snapshot":"data:image/png;base64,drop-frame"'));
        expect(tabDrawing.tab).toBe(false);
        await vi.advanceTimersByTimeAsync(NATIVE_DOCK_MOTION_DURATION + 10);
        expect(manager.state(first).dock).toMatchObject({ side: "left", displayId: 10 });
        expect(child.isVisible()).toBe(false);
        expect(manager.surfaces(first)[0].state).toBe("docked");
        expect(tabDrawing.tab).toBe(true);
        expect(tabIgnoreMouse).toHaveBeenLastCalledWith(false);
        expect(overlayDrawing.frame).toBe(true);
        const releaseClearPaint = deferPaint("overlay");
        releaseTabPaint();
        await vi.advanceTimersByTimeAsync(0);
        expectHandoff("tab:reveal", "tab:painted");
        expectHandoff("tab:painted", "overlay:clear");
        expect(overlayDrawing.frame).toBe(false);
        expect(handoff).not.toContain("overlay:blank-painted");
        releaseClearPaint();
        await vi.advanceTimersByTimeAsync(0);
        expect(overlay.isVisible()).toBe(true);
        expectHandoff("overlay:clear", "overlay:blank-painted");
        expect(tab.isAlwaysOnTop()).toBe(true);
        expect(child.isAlwaysOnTop()).toBe(false);
        expect(manager.state(first).pinned).toBe(false);

        pointer = { x: 450, y: 390 };
        await vi.advanceTimersByTimeAsync(100);
        handoff.length = 0;
        const releaseOpeningPaint = deferPaint("overlay");
        const releaseNotePaint = deferPaint("note");
        pointer = { x: 8, y: 190 };
        await vi.advanceTimersByTimeAsync(32);
        expect(tabDrawing.tab).toBe(true);
        expect(overlayDrawing.frame).toBe(true);
        expect(motionCount()).toBe(1);
        releaseOpeningPaint();
        await vi.advanceTimersByTimeAsync(0);
        expect(motionCount()).toBe(2);
        await vi.advanceTimersByTimeAsync(NATIVE_DOCK_MOTION_DURATION + 20);
        expect(child.isVisible()).toBe(true);
        expect(tabDrawing.tab).toBe(false);
        expect(tabIgnoreMouse).toHaveBeenLastCalledWith(true);
        expect(overlayDrawing.frame).toBe(true);
        expectHandoff("overlay:painted", "tab:conceal");
        releaseNotePaint();
        await vi.advanceTimersByTimeAsync(0);
        expect(overlayDrawing.frame).toBe(false);
        expectHandoff("note:show", "overlay:clear");
        expect(child.getBounds()).toEqual(expandedBounds);
        expect(child.focus).not.toHaveBeenCalled();
        expect(child.isAlwaysOnTop()).toBe(true);
        pointer = { x: 550, y: 360 };
        await vi.advanceTimersByTimeAsync(60);
        pointer = { x: 250, y: 360 };
        await vi.advanceTimersByTimeAsync(35);
        expect(motionCount()).toBe(2);
        expect(child.isVisible()).toBe(true);

        handoff.length = 0;
        const releaseStalledPaint = deferPaint("tab");
        pointer = { x: 550, y: 360 };
        await vi.advanceTimersByTimeAsync(300);
        expect(motionCount()).toBe(3);
        await vi.advanceTimersByTimeAsync(NATIVE_DOCK_MOTION_DURATION);
        expect(child.isVisible()).toBe(false);
        expect(tabDrawing.tab).toBe(true);
        expect(overlayDrawing.frame).toBe(true);
        await vi.advanceTimersByTimeAsync(70);
        expect(overlayDrawing.frame).toBe(false);
        releaseStalledPaint();
        expectHandoff("tab:reveal", "overlay:clear");
        expect(tab.getBounds()).toEqual(compactBounds);
        expect(tab.setBounds.mock.calls.every(([bounds]) => bounds.width === compactBounds.width && bounds.height === compactBounds.height)).toBe(true);
        expect(tabScript.mock.calls.every(([source]) => !source.includes("frame.animate("))).toBe(true);
        expect(manager.state(first).normalBounds).toEqual(bounds);

        pointer = { x: 8, y: 190 };
        await vi.advanceTimersByTimeAsync(NATIVE_DOCK_MOTION_DURATION + 50);
        expect(child.isVisible()).toBe(true);
        expect(child.getBounds()).toEqual(expandedBounds);
        // Pulling the top resize edge changes the user's chosen vertical origin.
        child.focus();
        const resized = { ...bounds, y: 110, height: 470 };
        child.changeBounds({ ...resized, x: 0 }, "resize");
        expect(manager.state(first).normalBounds).toEqual(resized);
        pointer = { x: 550, y: 360 };
        channel.onmessage?.({ data: { type: "collapse-dock", id: first, token } });
        await vi.advanceTimersByTimeAsync(NATIVE_DOCK_MOTION_DURATION + 50);
        expect(child.isVisible()).toBe(false);
        pointer = { x: 8, y: 190 };
        await vi.advanceTimersByTimeAsync(NATIVE_DOCK_MOTION_DURATION + 50);
        expect(child.getBounds()).toEqual({ ...resized, x: 0 });
        expect(tab.showInactive).toHaveBeenCalledTimes(1);
        expect(tab.hide).not.toHaveBeenCalled();
        expect(overlay.showInactive).toHaveBeenCalledTimes(1);
        expect(overlay.hide).not.toHaveBeenCalled();
        expect(surfaces).toHaveLength(2);
        expect(service.readFloating).toHaveBeenCalledTimes(1);
        expect(service.invalidate).not.toHaveBeenCalled();
        manager.closeNative(first);
        expect(tab.isDestroyed()).toBe(true);
        expect(overlay.isDestroyed()).toBe(true);

        pointer = { x: 550, y: 360 };
        await manager.open(first, true);
        await vi.advanceTimersByTimeAsync(NATIVE_DOCK_MOTION_DURATION + 50);
        expect(child.isVisible()).toBe(false);
        const motionsBeforeFirstHover = motionCount();
        pointer = { x: 8, y: 190 };
        await vi.advanceTimersByTimeAsync(40);
        expect(child.isVisible()).toBe(true);
        expect(child.getBounds()).toEqual({ ...resized, x: 0 });
        expect(motionCount()).toBe(motionsBeforeFirstHover);

        const [{ win: restoredTab, drawing: restoredDrawing }, { win: restoredOverlay }] = surfaces.slice(-2);
        const motionsBeforeTimeout = motionCount();
        const releaseLatePaint = deferPaint("overlay");
        pointer = { x: 550, y: 360 };
        await vi.advanceTimersByTimeAsync(300);
        expect(restoredOverlay.isVisible()).toBe(true);
        expect(child.isVisible()).toBe(true);
        expect(restoredTab.isVisible()).toBe(true);
        expect(restoredDrawing.tab).toBe(false);
        // The first animation after restore also allows the Windows overlay to settle.
        await vi.advanceTimersByTimeAsync(NATIVE_DOCK_MOTION_DURATION + 360);
        expect(restoredTab.isVisible()).toBe(true);
        expect(restoredDrawing.tab).toBe(true);
        expect(child.isVisible()).toBe(false);
        expect(restoredOverlay.isDestroyed()).toBe(true);
        releaseLatePaint();
        await vi.advanceTimersByTimeAsync(0);
        expect(motionCount()).toBe(motionsBeforeTimeout);

        pointer = { x: 8, y: 190 };
        await vi.advanceTimersByTimeAsync(NATIVE_DOCK_MOTION_DURATION + 230);
        expect(child.isVisible()).toBe(true);
        expect(motionCount()).toBe(motionsBeforeTimeout + 1);

        const releaseInterruptedPaint = deferPaint("overlay");
        pointer = { x: 550, y: 360 };
        await vi.advanceTimersByTimeAsync(300);
        const activeOverlay = surfaces[surfaces.length - 1].win;
        expect(activeOverlay.isVisible()).toBe(true);
        fullscreenChanged(new Set([10]));
        expect(activeOverlay.isDestroyed()).toBe(true);
        expect(restoredTab.isVisible()).toBe(false);
        expect(restoredDrawing.tab).toBe(false);
        expect(child.isVisible()).toBe(false);
        releaseInterruptedPaint();
        await vi.advanceTimersByTimeAsync(NATIVE_DOCK_MOTION_DURATION + 50);
        expect(restoredTab.isVisible()).toBe(false);
        expect(child.isVisible()).toBe(false);
    });

    it.each(["desktop", "in-app"])("floats an ordinary document on %s without requiring or adding a sticky marker", async (surface) => {
        const { manager, service, panels } = fixture();
        const readFloating = vi.fn().mockResolvedValue({ id: first, title: "Ordinary document", archived: true, isSticky: false });
        Object.assign(service, { readFloating });
        if (surface === "desktop") await manager.open(first); else await manager.openPanel(first);
        expect(readFloating).toHaveBeenCalledExactlyOnceWith(first);
        expect(service.read).not.toHaveBeenCalled();
        expect(service.invalidate).not.toHaveBeenCalled();
        if (surface === "desktop") expect(mocks.openWindow).toHaveBeenCalledTimes(1);
        else expect(panels.open).toHaveBeenCalledExactlyOnceWith(first);
    });

    it.each(["desktop", "in-app"])("does not reopen an archived sticky on %s", async (surface) => {
        const { manager, service, panels } = fixture();
        Object.assign(service, { readFloating: vi.fn().mockResolvedValue({ id: first, title: "Archived", archived: true, isSticky: true }) });
        if (surface === "desktop") await manager.open(first); else await manager.openPanel(first);
        expect(mocks.openWindow).not.toHaveBeenCalled(); expect(panels.open).not.toHaveBeenCalled();
    });

    it("does not mistake a persisted open preference for a visible desktop window", () => {
        const { manager } = fixture(); manager.storage.write(first, { open: true, pinned: true });
        expect(manager.surfaces(first)).toEqual([
            { kind: "desktop", state: "closed", pinned: true }, { kind: "in-app", state: "closed", pinned: false },
        ]);
        mocks.native = undefined; mocks.frontend = "browser-desktop";
        expect(fixture().manager.surfaces(first)).toEqual([{ kind: "in-app", state: "closed", pinned: false }]);
    });

    it("reports loading and actual native visibility, minimization, pinning and screen changes", async () => {
        const { manager, service } = fixture();
        mocks.native!.screen.getAllDisplays = () => [
            { id: 1, label: "Primary", workArea: { x: 0, y: 0, width: 1920, height: 1080 } },
            { id: 2, label: "Side monitor", workArea: { x: -1920, y: 0, width: 1920, height: 1080 } },
        ];
        const states: string[] = []; manager.subscribe(() => states.push(manager.surfaces(first)[0].state));
        let ready!: (note: unknown) => void;
        service.readFloating.mockReturnValueOnce(new Promise((resolve) => { ready = resolve; }));
        const opening = manager.open(first);
        expect(manager.surfaces(first)[0].state).toBe("opening");
        await vi.waitFor(() => expect(ready).toBeTypeOf("function"));
        ready({ id: first, title: "Note", archived: false }); await opening;
        expect(manager.surfaces(first)[0]).toMatchObject({ state: "visible", display: "Primary", pinned: false });
        child.minimize(); expect(manager.surfaces(first)[0].state).toBe("minimized");
        await manager.locate(first, "desktop");
        expect(child.restore).toHaveBeenCalledTimes(1); expect(manager.surfaces(first)[0].state).toBe("visible");
        manager.pin(first, true);
        child.setBounds({ x: -1700, y: 80, width: 360, height: 420 });
        expect(manager.surfaces(first)[0]).toMatchObject({ state: "visible", pinned: true, display: "Side monitor" });
        expect(states).toContain("opening"); expect(states).toContain("minimized");
        manager.closeSurface(first, "desktop"); expect(manager.surfaces(first)[0].state).toBe("closed");
    });

    it("locates only the requested ready desktop renderer and focuses once per explicit request", async () => {
        const channel = { onmessage: undefined as ((event: { data: unknown }) => void) | undefined, postMessage: vi.fn(), close: vi.fn() };
        vi.stubGlobal("BroadcastChannel", class { constructor() { return channel; } });
        Object.assign(window, { dispatchEvent: vi.fn() });
        const { manager } = fixture(); await manager.locate(first, "desktop");
        const request = channel.postMessage.mock.calls.map(([value]) => value).find((value) => value?.type === "locate-surface");
        expect(request).toMatchObject({ id: first, surface: "desktop", token: expect.any(String) });
        expect(child.focus).toHaveBeenCalledTimes(1);
        current = child; mocks.frontend = "desktop-window";
        channel.onmessage!({ data: { ...request, token: "old-token" } });
        expect(window.dispatchEvent).not.toHaveBeenCalled();
        channel.onmessage!({ data: request });
        expect(window.dispatchEvent).toHaveBeenCalledWith(expect.objectContaining({ type: "sticky-note-locate", detail: { id: first, surface: "desktop" } }));
    });

    it("returns a focused edge note after a pointer leave or native blur without reading the document again", async () => {
        const surfaces = fakeDockWindows();
        const outside = { x: 400, y: 350 };
        let pointer = outside;
        mocks.native!.screen.getCursorScreenPoint = () => pointer;
        const { manager, service } = fixture();
        await manager.open(first);
        child.changeBounds({ x: 45, y: 110, width: 360, height: 420 }, "move");
        vi.useFakeTimers();
        await manager.dockSurface(first, "desktop");
        await vi.advanceTimersByTimeAsync(40);
        expect(manager.state(first).dock?.side).toBe("left");
        expect(manager.surfaces(first)[0]).toMatchObject({ state: "docked", pinned: false });
        expect(surfaces[0].isVisible()).toBe(true);
        const tab = surfaces[0].getBounds();
        const overTab = { x: tab.x + 5, y: tab.y + 5 };
        pointer = overTab;
        await vi.advanceTimersByTimeAsync(40);
        expect(child.isVisible()).toBe(true);
        expect(child.getBounds().x).toBe(tab.x);
        expect(child.showInactive).toHaveBeenCalledTimes(1);
        expect(child.show).not.toHaveBeenCalled(); expect(child.focus).not.toHaveBeenCalled();
        expect(manager.surfaces(first)[0].state).toBe("docked");

        child.focus();
        expect(manager.surfaces(first)[0].state).toBe("visible");
        pointer = outside;
        await vi.advanceTimersByTimeAsync(240);
        expect(child.isVisible()).toBe(true);
        pointer = overTab;
        await vi.advanceTimersByTimeAsync(90);
        expect(child.isVisible()).toBe(true);
        pointer = outside;
        await vi.advanceTimersByTimeAsync(300);
        expect(child.isVisible()).toBe(false);

        pointer = overTab;
        await vi.advanceTimersByTimeAsync(40);
        expect(child.isVisible()).toBe(true);
        child.focus();
        vi.spyOn(child, "isFocused").mockReturnValue(false);
        child.emit("blur");
        await vi.advanceTimersByTimeAsync(40);
        expect(child.isVisible()).toBe(false);
        expect(manager.surfaces(first)[0].state).toBe("docked");
        expect(surfaces[0].getBounds()).toEqual(tab);
        expect(service.readFloating).toHaveBeenCalledTimes(1);
        expect(service.invalidate).not.toHaveBeenCalled();
    });

    it("reuses the desktop screen while polling and recovers from a failed coordinate read", async () => {
        const surfaces = fakeDockWindows();
        const desktop = mocks.native!;
        const screen = desktop.screen;
        const readCursor = vi.fn(() => ({ x: 400, y: 350 }));
        screen.getCursorScreenPoint = readCursor;
        const { manager } = fixture();
        await manager.open(first);
        child.changeBounds({ x: 45, y: 110, width: 360, height: 420 }, "move");
        vi.useFakeTimers();
        await manager.dockSurface(first, "desktop");

        const readScreen = vi.fn(() => screen);
        Object.defineProperty(desktop, "screen", { get: readScreen });
        await vi.advanceTimersByTimeAsync(60);
        expect(readCursor).toHaveBeenCalledTimes(2);
        expect(readScreen).toHaveBeenCalledOnce();

        readCursor.mockImplementationOnce(() => ({
            get x(): number { throw new Error("Native coordinate unavailable"); },
            y: 350,
        }));
        await vi.advanceTimersByTimeAsync(30);
        expect(readScreen).toHaveBeenCalledOnce();

        const tab = surfaces[0].getBounds();
        readCursor.mockReturnValue({ x: tab.x + 5, y: tab.y + 5 });
        await vi.advanceTimersByTimeAsync(30);
        expect(readScreen).toHaveBeenCalledTimes(2);
        expect(child.showInactive).toHaveBeenCalledOnce();
    });

    it("keeps a dock open during an editor interaction and resumes its leave delay when the interaction ends", async () => {
        const channel = { onmessage: undefined as ((event: { data: unknown }) => void) | undefined, postMessage: vi.fn(), close: vi.fn() };
        vi.stubGlobal("BroadcastChannel", class { constructor() { return channel; } });
        const tabs = fakeDockWindows();
        const outside = { x: 500, y: 350 };
        let pointer = outside;
        mocks.native!.screen.getCursorScreenPoint = () => pointer;
        const { manager } = fixture();
        await manager.open(first);
        const token = JSON.parse(localStorage.getItem(manager.storage.prefix + "runtime:42:" + first)!).token;
        const interaction = (active: boolean) => channel.onmessage!({
            data: { type: "dock-interaction", id: first, windowId: child.id, token, active },
        });
        vi.useFakeTimers();
        await manager.dockSurface(first, "desktop");
        await vi.advanceTimersByTimeAsync(40);
        const tab = tabs[0].getBounds();
        pointer = { x: tab.x + 5, y: tab.y + 5 };
        await vi.advanceTimersByTimeAsync(40);
        child.focus();
        interaction(true);
        pointer = outside;
        await vi.advanceTimersByTimeAsync(350);
        expect(child.isVisible()).toBe(true);
        interaction(false);
        await vi.advanceTimersByTimeAsync(240);
        expect(child.isVisible()).toBe(true);
        await vi.advanceTimersByTimeAsync(60);
        expect(child.isVisible()).toBe(false);
    });

    it("keeps a docked note expanded when pinned until a new drag ends at the edge", async () => {
        const tabs = fakeDockWindows();
        const { manager } = fixture();
        await manager.open(first);
        manager.pin(first, true);
        const wall = { x: 0, y: 160, width: 360, height: 420 };
        child.changeBounds(wall, "move");
        child.emit("moved");
        expect(tabs).toHaveLength(0);
        expect(manager.state(first)).toMatchObject({ pinned: true, normalBounds: wall });

        await manager.dockSurface(first, "desktop");
        expect(manager.state(first)).toMatchObject({ pinned: false, dock: { side: "left" } });
        expect(child.isVisible()).toBe(false);

        await manager.locate(first, "desktop");
        const frame = child.getBounds();
        manager.pin(first, true);
        expect(tabs[0].isDestroyed()).toBe(true);
        expect(manager.state(first).dock).toBeUndefined();
        expect(child.getBounds()).toEqual(frame);
        expect(child.isVisible()).toBe(true);
        expect(child.isAlwaysOnTop()).toBe(true);

        const inside = { ...frame, x: 100 };
        child.moveNatively(wall);
        child.moveNatively(inside);
        child.emit("moved");
        expect(manager.state(first).dock).toBeUndefined();
        expect(manager.state(first).pinned).toBe(true);
        expect(child.isAlwaysOnTop()).toBe(true);

        child.moveNatively(wall);
        child.emit("moved");
        // The edge tab is still loading after release.
        expect(manager.state(first).pinned).toBe(true);
        expect(child.isAlwaysOnTop()).toBe(true);
        await vi.waitFor(() => expect(manager.state(first)).toMatchObject({ pinned: false, dock: { side: "left" } }));
        expect(child.isVisible()).toBe(false);
        expect(child.isAlwaysOnTop()).toBe(false);
    });

    it("restores the pin if collapsing a pinned edge drop fails", async () => {
        const tabs = fakeDockWindows();
        const { manager } = fixture();
        await manager.open(first);
        manager.pin(first, true);
        child.hide.mockImplementationOnce(() => { throw new Error("failed to hide"); });
        child.moveNatively({ x: 0, y: 160, width: 360, height: 420 });
        child.emit("moved");
        await vi.waitFor(() => expect(tabs[0].isDestroyed()).toBe(true));
        expect(manager.state(first).dock).toBeUndefined();
        expect(manager.state(first).pinned).toBe(true);
        expect(child.isAlwaysOnTop()).toBe(true);
        expect(child.isVisible()).toBe(true);
    });

    it("detaches a dock pinned by its child renderer and ignores stale pin messages", async () => {
        const channels: { onmessage?: (event: { data: unknown }) => void; postMessage: Mock }[] = [];
        vi.stubGlobal("BroadcastChannel", class {
            onmessage?: (event: { data: unknown }) => void;
            postMessage = vi.fn();
            close = vi.fn();
            constructor() { channels.push(this); }
        });
        const tabs = fakeDockWindows();
        const { manager: owner } = fixture();
        await owner.open(first);
        await owner.dockSurface(first, "desktop");
        await owner.locate(first, "desktop");
        const frame = child.getBounds();
        const main = current;
        current = child;
        mocks.frontend = "desktop-window";
        const { manager: renderer } = fixture();
        renderer.pin(first, true);
        const message = channels[1].postMessage.mock.calls.map(([value]) => value).find((value) => value?.type === "native-note-pin");
        expect(message).toMatchObject({ id: first, windowId: child.id, token: expect.any(String) });

        current = main;
        mocks.frontend = "desktop";
        channels[0].onmessage!({ data: { ...message, token: "stale" } });
        expect(tabs[0].isDestroyed()).toBe(false);
        channels[0].onmessage!({ data: message });
        expect(tabs[0].isDestroyed()).toBe(true);
        expect(owner.state(first).dock).toBeUndefined();
        expect(owner.surfaces(first)[0]).toMatchObject({ state: "visible", pinned: true });
        expect(child.getBounds()).toEqual(frame);
    });

    it("repositions a dock along its edge and releases it after a deliberate drag inward", async () => {
        fakeDockWindows();
        let pointer = { x: 100, y: 350 };
        mocks.native!.screen.getCursorScreenPoint = () => pointer;
        const { manager } = fixture();
        await manager.open(first);
        child.changeBounds({ x: 45, y: 110, width: 360, height: 420 }, "move");
        await manager.dockSurface(first, "desktop");
        const anchor = manager.state(first).dock;
        await manager.locate(first, "desktop");
        const initial = child.getBounds();

        const shallow = { ...initial, x: 6 };
        pointer = { x: 100, y: initial.y + 30 };
        child.emit("will-move", {}, shallow);
        child.changeBounds(shallow, "move");
        child.emit("moved");
        await vi.waitFor(() => expect(child.isVisible()).toBe(false));
        expect(manager.state(first).dock).toEqual(anchor);
        await manager.locate(first, "desktop");

        const slide = { ...initial, x: 6, y: initial.y + 90 };
        pointer = { x: 100, y: slide.y + 30 };
        child.emit("will-move", {}, slide);
        child.changeBounds(slide, "move");
        child.emit("moved");
        await vi.waitFor(() => expect(manager.state(first).dock).toMatchObject({ side: "left" }));
        expect(manager.state(first).dock?.offset).not.toBe(anchor?.offset);
        expect(child.isVisible()).toBe(false);

        await manager.locate(first, "desktop");
        const inward = { ...child.getBounds(), x: 70 };
        pointer = { x: 160, y: inward.y + 30 };
        child.emit("will-move", {}, inward);
        child.changeBounds(inward, "move");
        child.emit("moved");
        expect(manager.state(first).dock).toBeUndefined();
        expect(child.isVisible()).toBe(true);
        expect(child.getBounds()).toEqual(inward);
    });

    it.each(["layout ready", "layout timeout"])("presents the restored dock at its final size after %s", async (result) => {
        const area = { x: 0, y: 0, width: 1000, height: 800 };
        mocks.native!.screen.getAllDisplays = () => [{ id: 10, bounds: area, workArea: area }];
        const surfaces = fakeDockWindows();
        let pointer = { x: 500, y: 350 };
        mocks.native!.screen.getCursorScreenPoint = () => pointer;
        const { manager, service } = fixture();
        const { child: restored } = restoredWindow(manager, "ready");
        const size = { width: 360, height: 420 };
        const normalBounds = { x: 300, y: 160, ...size };
        manager.storage.write(first, { normalBounds, dock: { displayId: 10, side: "right", offset: .12 } });
        let ready!: (value: boolean) => void;
        const firstFrame = new Promise<boolean>((resolve) => { ready = resolve; });
        const capturePage = vi.fn().mockResolvedValue({ isEmpty: () => false, toDataURL: () => "data:image/png;base64,ready" });
        const setBackgroundThrottling = vi.fn();
        Object.assign(restored.webContents, { executeJavaScript: vi.fn().mockReturnValueOnce(firstFrame).mockResolvedValue(true),
            capturePage, getBackgroundThrottling: () => true, setBackgroundThrottling });

        vi.useFakeTimers();
        await manager.restoreStartup();
        await vi.advanceTimersByTimeAsync(0);
        expect(restored.isVisible()).toBe(false);
        const tab = surfaces[0].getBounds();
        expect(tab.y).toBeLessThan(normalBounds.y);
        const expandedBounds = { x: area.width - size.width, y: tab.y, ...size };
        expect(restored.getBounds()).toEqual(expandedBounds);
        expect(setBackgroundThrottling.mock.calls).toEqual([[false]]);
        expect(capturePage).not.toHaveBeenCalled();
        if (result === "layout ready") ready(true);
        await vi.advanceTimersByTimeAsync(result === "layout ready" ? 40 : 500);
        expect(manager.surfaces(first)[0].state).toBe("docked");
        expect(setBackgroundThrottling.mock.calls).toEqual([[false], [true]]);

        pointer = { x: tab.x + 5, y: tab.y + 5 };
        await vi.advanceTimersByTimeAsync(40);
        expect(restored.showInactive).toHaveBeenCalledExactlyOnceWith();
        expect(restored.setBounds).toHaveBeenCalledTimes(1);
        expect(restored.focus).not.toHaveBeenCalled();
        expect(capturePage).toHaveBeenCalledExactlyOnceWith(undefined, { stayHidden: true });
        pointer = { x: tab.x - 10, y: pointer.y };
        await vi.advanceTimersByTimeAsync(150);
        expect(restored.isVisible()).toBe(true);
        pointer = { x: expandedBounds.x - 10, y: pointer.y };
        await vi.advanceTimersByTimeAsync(300);
        expect(restored.isVisible()).toBe(false);
        expect(manager.state(first).normalBounds).toEqual(normalBounds);
        expect(service.readFloating).toHaveBeenCalledExactlyOnceWith(first);
        expect(service.invalidate).not.toHaveBeenCalled();
    });

    it("restores a pinned desktop note as a floating window when a saved dock predates pinning", async () => {
        const tabs = fakeDockWindows();
        const { manager } = fixture();
        const { child: restored } = restoredWindow(manager, "ready");
        restored.setAlwaysOnTop(true);
        const frame = restored.getBounds();
        manager.storage.write(first, { pinned: true, normalBounds: frame, dock: { displayId: -1000, side: "left", offset: .35 } });

        await manager.restoreStartup();

        expect(tabs).toHaveLength(0);
        expect(manager.state(first).dock).toBeUndefined();
        expect(manager.surfaces(first)[0]).toMatchObject({ state: "visible", pinned: true });
        expect(restored.isAlwaysOnTop()).toBe(true);
        expect(restored.getBounds()).toEqual(frame);
    });

    it("docks an unpinned background note without raising its editor or animating over the foreground", async () => {
        const surfaces = fakeDockWindows();
        Object.assign(window, { matchMedia: () => ({ matches: false }) });
        const { manager, service } = fixture();
        service.readFloating.mockResolvedValue({ id: first, title: "Note", icon: "custom/Paper Clip.png", archived: false, isSticky: true, tags: [] });
        await manager.open(first);
        vi.spyOn(child, "isFocused").mockReturnValue(false);
        child.setAlwaysOnTop.mockClear();

        await manager.dockSurface(first, "desktop");

        expect(manager.surfaces(first)[0].state).toBe("docked");
        expect(child.hide).toHaveBeenCalledTimes(1);
        expect(child.setAlwaysOnTop).not.toHaveBeenCalled();
        expect(surfaces[0].isVisible()).toBe(true);
        expect(surfaces[1].moveTop).not.toHaveBeenCalled();
        const render = vi.mocked((surfaces[0].webContents as NativeDockWindow["webContents"]).executeJavaScript);
        expect(render).toHaveBeenCalledWith(expect.stringContaining('"src":"http://localhost/emojis/custom/Paper%20Clip.png"'));
        manager.surfaceCompanion(first, "bear");
        const head = () => render.mock.lastCall![0].match(/"head":"([^"]+)"/)?.[1];
        const dockedHead = head();
        expect(dockedHead).toBeTruthy();
        manager.surfaceTitle(first, "Note", "1f4cc");
        expect(head()).toBe(dockedHead);
        expect(render).toHaveBeenLastCalledWith(expect.stringContaining('"text":"📌"'));
        manager.surfaceTitle(first, "Note", "");
        expect(render.mock.lastCall![0]).not.toContain('"icon":');
        manager.surfaceCompanion(first);
        expect(head()).toBeUndefined();
    });

    it("refits the desktop dock title when the screen leaves a shorter slot", async () => {
        const tabs = fakeDockWindows();
        const screen = mocks.native!.screen;
        const listeners = new Map<string, () => void>();
        let height = 1080;
        screen.on = (event, listener) => { listeners.set(event, listener); };
        screen.getAllDisplays = () => [{ workArea: { x: 0, y: 0, width: 1920, height } }];
        const { manager } = fixture();
        await manager.open(first);
        vi.spyOn(child, "isFocused").mockReturnValue(false);
        await manager.dockSurface(first, "desktop");
        manager.surfaceTitle(first, "项目复盘·API v2", "");

        const tab = tabs[0] as unknown as NativeDockWindow;
        const scripts = vi.mocked(tab.webContents.executeJavaScript);
        expect(tab.getBounds().height).toBe(144);
        expect(scripts).toHaveBeenLastCalledWith(expect.stringContaining('"lines":["项","目","复","盘","API","v2"],"continued":false'));

        scripts.mockClear();
        height = 88;
        listeners.get("display-metrics-changed")!();
        expect(tab.getBounds().height).toBe(88);
        expect(scripts).toHaveBeenCalledWith(expect.stringContaining('"lines":["项","目","复","盘"],"continued":true'));
    });

    it("keeps per-surface docking and close operations isolated", async () => {
        const { manager, panels } = fixture(); await manager.open(first); const desktop = child;
        const dock = vi.fn(), locate = vi.fn();
        manager.setPanels({ ...panels, dock, locate, surface: () => ({ kind: "in-app", state: "docked", pinned: false }) });
        await manager.dockSurface(first, "in-app");
        expect(dock).toHaveBeenCalledWith(first); expect(desktop.hide).not.toHaveBeenCalled();
        await manager.locate(first, "in-app"); expect(locate).toHaveBeenCalledWith(first);
        manager.closeSurface(first, "in-app"); expect(panels.close).toHaveBeenCalledWith(first); expect(desktop.isDestroyed()).toBe(false);
        panels.close.mockClear(); manager.closeSurface(first, "desktop");
        expect(desktop.isDestroyed()).toBe(true); expect(panels.close).not.toHaveBeenCalled();
    });

    it("suppresses only affected desktop tabs and resumes without reopening documents or triggering hover", async () => {
        const left = { x: 0, y: 0, width: 1000, height: 800 };
        const right = { ...left, x: 1000 };
        mocks.native!.screen.getAllDisplays = () => [{ id: 10, bounds: left, workArea: left }, { id: 20, bounds: right, workArea: right }];
        const tabs = fakeDockWindows();
        vi.useFakeTimers();
        let pointer = { x: 400, y: 350 };
        mocks.native!.screen.getCursorScreenPoint = () => pointer;
        const { manager, service } = fixture();
        await manager.open(first); const leftNote = child;
        leftNote.changeBounds({ x: 45, y: 110, width: 360, height: 420 }, "move");
        await manager.dockSurface(first, "desktop");
        await manager.open(second); const rightNote = child;
        rightNote.changeBounds({ x: 1530, y: 110, width: 360, height: 420 }, "move");
        await manager.dockSurface(second, "desktop");
        const [leftTab, rightTab] = tabs;
        service.readFloating.mockClear();
        await vi.advanceTimersByTimeAsync(40);
        const tab = leftTab.getBounds();
        pointer = { x: tab.x + 5, y: tab.y + 5 };
        await vi.advanceTimersByTimeAsync(40);
        expect(leftNote.isVisible()).toBe(true);
        fullscreenChanged(new Set([10]));
        expect(leftNote.isVisible()).toBe(false);
        expect(leftTab.isVisible()).toBe(false);
        expect(rightTab.isVisible()).toBe(true);
        expect(manager.surfaces(first)[0].state).toBe("docked");
        fullscreenChanged(new Set([20]));
        await vi.advanceTimersByTimeAsync(120);
        expect(leftTab.isVisible()).toBe(true);
        expect(leftNote.isVisible()).toBe(false);
        expect(rightTab.isVisible()).toBe(false);
        fullscreenChanged(new Set());
        await manager.locate(second, "desktop");
        expect(rightNote.isVisible()).toBe(true);
        expect(manager.surfaces(second)[0].state).toBe("visible");
        rightNote.focus.mockClear();
        fullscreenChanged(new Set([20]));
        expect(rightNote.isVisible()).toBe(false);
        expect(manager.surfaces(second)[0].state).toBe("visible");
        fullscreenChanged(new Set());
        expect(rightNote.isVisible()).toBe(true);
        expect(rightNote.focus).not.toHaveBeenCalled();
        fullscreenChanged(undefined);
        expect(leftTab.isVisible()).toBe(false);
        expect(rightTab.isVisible()).toBe(false);
        await manager.locate(first, "desktop");
        expect(leftNote.isVisible()).toBe(true);
        expect(leftTab.isDestroyed()).toBe(true);
        expect(rightTab.isVisible()).toBe(false);
        expect(service.readFloating).not.toHaveBeenCalled();
        expect(service.invalidate).not.toHaveBeenCalled();
        manager.dispose();
        expect(stopFullscreen).toHaveBeenCalledTimes(1);
    });

    it("keeps a pinned window floating if explicit docking fails and handles native minimize separately", async () => {
        const tabs = fakeDockWindows(vi.fn().mockRejectedValue(new Error("failed to load")));
        const { manager } = fixture(); await manager.open(first);
        manager.pin(first, true);
        await expect(manager.dockSurface(first, "desktop")).rejects.toThrow();
        expect(tabs[0].isDestroyed()).toBe(true);
        expect(manager.state(first).dock).toBeUndefined();
        expect(manager.state(first).pinned).toBe(true);
        expect(child.isAlwaysOnTop()).toBe(true);
        expect(child.isVisible()).toBe(true);
        child.minimize();
        expect(manager.surfaces(first)[0].state).toBe("minimized");
        expect(tabs).toHaveLength(1);
    });

    it("notifies local writes and matching cross-renderer storage events without polling", () => {
        const { manager } = fixture(); const changed = vi.fn(), stop = manager.subscribe(changed);
        manager.storage.write(first, { pinned: true }); expect(changed).toHaveBeenCalled(); changed.mockClear();
        const storage = vi.mocked(window.addEventListener).mock.calls.find(([event]) => event === "storage")![1] as unknown as (event: { key: string }) => void;
        storage({ key: "unrelated-setting" }); expect(changed).not.toHaveBeenCalled();
        storage({ key: manager.storage.prefix + first }); expect(changed).toHaveBeenCalledTimes(1);
        stop(); manager.storage.write(first, { pinned: false }); expect(changed).toHaveBeenCalledTimes(1);
    });

    it("observes an existing ready renderer when a manager subscribes after reload", () => {
        const { manager } = fixture(); const { child: existing } = restoredWindow(manager, "ready");
        const changed = vi.fn(); manager.subscribe(changed); changed.mockClear();
        existing.minimize(); expect(changed).toHaveBeenCalled();
        expect(manager.surfaces(first)[0].state).toBe("minimized");
        expect(mocks.openTab).not.toHaveBeenCalled(); expect(mocks.openWindow).not.toHaveBeenCalled();
    });

    it("routes child-window management actions through the main owner", async () => {
        const channel = { onmessage: undefined as ((event: { data: unknown }) => void) | undefined, postMessage: vi.fn(), close: vi.fn() };
        vi.stubGlobal("BroadcastChannel", class { constructor() { return channel; } });
        fakeDockWindows();
        const { manager } = fixture(); await manager.open(first); const main = current, desktop = child;
        const minimized = vi.fn();
        desktop.on("minimize", minimized);
        current = desktop; mocks.frontend = "desktop-window";
        const docking = manager.dockSurface(first, "desktop");
        const request = channel.postMessage.mock.calls.map(([value]) => value).find((value) => value?.type === "surface-command");
        expect(request).toMatchObject({ id: first, kind: "desktop", action: "dock", token: expect.any(String) });
        expect(desktop.isVisible()).toBe(true);
        current = main; mocks.frontend = "desktop"; channel.onmessage!({ data: request });
        await vi.waitFor(() => expect(channel.postMessage).toHaveBeenCalledWith({ type: "surface-result", request: request.request, ok: true }));
        expect(desktop.isVisible()).toBe(false); expect(manager.surfaces(first)[0].state).toBe("docked");
        expect(minimized).not.toHaveBeenCalled();
        current = desktop; mocks.frontend = "desktop-window";
        channel.onmessage!({ data: { type: "surface-result", request: request.request, ok: true } }); await docking;
    });

    it("replaces native minimize for the owned Windows caption and restores it when that caption is released", async () => {
        const channel = { onmessage: undefined, postMessage: vi.fn(), close: vi.fn() };
        vi.stubGlobal("BroadcastChannel", class { constructor() { return channel; } });
        fakeDockWindows();
        const { manager } = fixture(); await manager.open(first);
        expect(manager.claimDockCaption(first)).toBeUndefined();
        expect(current.setMinimizable).not.toHaveBeenCalled();
        current = child; mocks.frontend = "desktop-window";
        expect(manager.claimDockCaption(second)).toBeUndefined();
        const release = manager.claimDockCaption(first);
        expect(release).toBeTypeOf("function");
        expect(child.isMinimizable()).toBe(false);
        expect(manager.claimDockCaption(first)).toBeUndefined();
        release?.(); release?.();
        expect(child.setMinimizable.mock.calls).toEqual([[false], [true]]);
        manager.claimDockCaption(first);
        manager.dispose();
        expect(child.setMinimizable.mock.calls).toEqual([[false], [true], [false], [true]]);
    });

    it("only closes the panel after a single desktop window is ready and then restores the desktop surface", async () => {
        autoReady = false;
        const { manager } = fixture(), panels = trackPanels(manager);
        await manager.openPanel(first);
        const switching = manager.switchSurface(first, "in-app");
        const duplicate = manager.switchSurface(first, "in-app");
        await vi.waitFor(() => expect(mocks.openWindow).toHaveBeenCalledTimes(1));
        expect(panels.surface(first).state).toBe("visible");
        attach(mocks.openTab.mock.calls[0][0].custom.data);
        await Promise.all([switching, duplicate]);
        expect(panels.close).toHaveBeenCalledExactlyOnceWith(first);
        expect(manager.storage.readPanels()).toEqual([]);
        expect(manager.surfaces(first)[0].state).toBe("visible");
        manager.dispose();
        const next = fixture();
        const restored = trackPanels(next.manager);
        autoReady = true;
        await next.manager.restoreStartup();
        expect(next.manager.surfaces(first)[0].state).toBe("visible");
        expect(restored.list()).toEqual([]);
    });

    it("keeps the panel and its session entry if creating a desktop window fails", async () => {
        const { manager } = fixture(), panels = trackPanels(manager);
        await manager.openPanel(first);
        mocks.openWindow.mockImplementationOnce(() => { throw new Error("IPC failed"); });
        await expect(manager.switchSurface(first, "in-app")).rejects.toThrow("IPC failed");
        expect(panels.surface(first).state).toBe("visible");
        expect(manager.storage.readPanels()).toEqual([{ id: first }]);
        expect(manager.state(first).open).toBe(false);
    });

    it("switches to an existing panel without reopening the document or retaining the desktop window", async () => {
        const { manager, service } = fixture(), panels = trackPanels(manager);
        await manager.open(first);
        panels.open(first); panels.dock(first);
        service.readFloating.mockClear();
        await manager.switchSurface(first, "desktop");
        expect(panels.surface(first).state).toBe("visible");
        expect(child.isDestroyed()).toBe(true);
        expect(manager.state(first).open).toBe(false);
        expect(manager.storage.readPanels()).toEqual([{ id: first }]);
        expect(service.readFloating).not.toHaveBeenCalled();
        expect(service.invalidate).not.toHaveBeenCalled();
    });

    it("moves a detached note through the main renderer and ignores a stale window token", async () => {
        const channel = { onmessage: undefined as ((event: { data: unknown }) => void) | undefined, postMessage: vi.fn(), close: vi.fn() };
        vi.stubGlobal("BroadcastChannel", class { constructor() { return channel; } });
        Object.assign(window, { dispatchEvent: vi.fn() });
        const { manager } = fixture(), panels = trackPanels(manager);
        await manager.open(first);
        const main = current, desktop = child;
        const { windowToken } = mocks.openTab.mock.calls[0][0].custom.data;
        current = desktop; mocks.frontend = "desktop-window";
        const position = { scrollTop: 340, caret: { blockId: second, offset: 12 } };
        const switching = manager.switchSurface(first, "desktop", position);
        const request = channel.postMessage.mock.calls.map(([value]) => value).find((value) => value?.type === "surface-command");
        expect(request).toMatchObject({ id: first, kind: "desktop", action: "switch", token: windowToken, position });
        expect(panels.open).not.toHaveBeenCalled();
        current = main; mocks.frontend = "desktop";
        channel.onmessage!({ data: { ...request, token: "old-token", request: undefined } });
        expect(panels.open).not.toHaveBeenCalled();
        expect(desktop.isDestroyed()).toBe(false);
        expect(window.dispatchEvent).not.toHaveBeenCalled();
        channel.onmessage!({ data: request });
        const result = { type: "surface-result", request: request.request, ok: true };
        await vi.waitFor(() => expect(channel.postMessage).toHaveBeenCalledWith(result));
        expect(panels.surface(first).state).toBe("visible");
        expect(window.dispatchEvent).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
            type: "sticky-note-editor-position", detail: { id: first, surface: "in-app", position },
        }));
        expect(desktop.isDestroyed()).toBe(true);
        channel.onmessage!({ data: result });
        await switching;
    });

    it("hands off the editor position only to the matched desktop window after it is ready", async () => {
        const channel = { onmessage: undefined as ((event: { data: unknown }) => void) | undefined, postMessage: vi.fn(), close: vi.fn() };
        vi.stubGlobal("BroadcastChannel", class { constructor() { return channel; } });
        Object.assign(window, { dispatchEvent: vi.fn() });
        autoReady = false;
        const { manager } = fixture(), panels = trackPanels(manager);
        await manager.openPanel(first);
        const position = { scrollTop: 875, scrollLeft: 0, caret: { blockId: second, offset: 3 } };
        const switching = manager.switchSurface(first, "in-app", position);
        await vi.waitFor(() => expect(mocks.openWindow).toHaveBeenCalledTimes(1));
        const requestData = mocks.openTab.mock.calls[0][0].custom.data;
        const handoff = { type: "restore-editor-position", id: first, token: requestData.windowToken, position };
        expect(channel.postMessage).not.toHaveBeenCalledWith(handoff);
        expect(panels.surface(first).state).toBe("visible");
        attach(requestData);
        await switching;
        expect(channel.postMessage).toHaveBeenCalledWith(handoff);
        expect(panels.surface(first).state).toBe("closed");

        channel.onmessage!({ data: handoff });
        current = child; mocks.frontend = "desktop-window";
        channel.onmessage!({ data: { ...handoff, token: "old-token" } });
        channel.onmessage!({ data: { ...handoff, position: { scrollTop: "875" } } });
        expect(window.dispatchEvent).not.toHaveBeenCalled();
        channel.onmessage!({ data: handoff });
        expect(window.dispatchEvent).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
            type: "sticky-note-editor-position", detail: { id: first, surface: "desktop", position },
        }));
    });
});

describe("sticky session restore and groups", () => {
    it("restores the saved desktop edge tab while delaying its editor until the first reveal", async () => {
        const tabs = fakeDockWindows();
        const { manager } = fixture();
        const hostOpen = mocks.openWindow.getMockImplementation()!;
        const paint = vi.fn().mockResolvedValue(true);
        mocks.openWindow.mockImplementationOnce((options) => {
            hostOpen(options);
            Object.assign(child.webContents, { executeJavaScript: paint });
        });
        manager.storage.write(first, { open: true, dock: { displayId: -1000, side: "left", offset: .25 } });
        await manager.restoreStartup();
        await vi.waitFor(() => expect(manager.surfaces(first)[0].state).toBe("docked"));
        const { windowToken } = mocks.openTab.mock.calls[0][0].custom.data;
        const activation = manager.editorActivation(first, windowToken)!;
        expect(manager.editorActivation(first, "stale-token")).toBeUndefined();
        expect(get(activation)).toBe(false);
        expect(paint).not.toHaveBeenCalled();
        expect(child.isVisible()).toBe(false);
        expect(tabs[0].isVisible()).toBe(true);

        const updates: boolean[] = [];
        const stop = activation.subscribe((enabled) => updates.push(enabled));
        try {
            await manager.locate(first, "desktop");
            expect(child.isVisible()).toBe(true);
            expect(updates).toEqual([false, true]);
            await manager.dockSurface(first, "desktop");
            expect(updates).toEqual([false, true]);
            expect(manager.surfaces(first)[0].state).toBe("docked");
        } finally { stop(); }
    });

    it("starts the deferred editor in a floating window if the restored edge tab fails", async () => {
        let rejectEdge!: (error: Error) => void;
        fakeDockWindows(vi.fn(() => new Promise<void>((_resolve, reject) => { rejectEdge = reject; })));
        const { manager } = fixture();
        manager.storage.write(first, { open: true, dock: { displayId: -1000, side: "right", offset: .4 } });
        await manager.restoreStartup();
        const { windowToken } = mocks.openTab.mock.calls[0][0].custom.data;
        const updates: boolean[] = [];
        const stop = manager.editorActivation(first, windowToken)!.subscribe((enabled) => updates.push(enabled));
        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        try {
            expect(updates).toEqual([false]);
            rejectEdge(new Error("native helper failed"));
            await vi.waitFor(() => expect(updates).toEqual([false, true]));
            expect(manager.state(first).dock).toBeUndefined();
            expect(manager.surfaces(first)[0].state).toBe("visible");
            expect(child.isVisible()).toBe(true);
        } finally { stop(); error.mockRestore(); }
    });

    it("restores open panels even without a desktop backend", async () => {
        mocks.native = undefined; mocks.frontend = "browser-desktop";
        const original = fixture(), before = trackPanels(original.manager);
        await original.manager.openPanel(first);
        expect(before.list()).toEqual([{ id: first }]);
        original.manager.dispose();

        const next = fixture(), after = trackPanels(next.manager);
        await next.manager.restoreStartup();
        expect(after.open.mock.calls).toEqual([[first, { focus: false }]]);
        expect(next.manager.captureGroup()).toEqual([{ id: first, surface: "in-app" }]);
        expect(next.manager.storage.readPanels()).toEqual([{ id: first }]);
        expect(next.service.invalidate).not.toHaveBeenCalled();
    });

    it("persists panel geometry independently of native bounds and session membership", async () => {
        const original = fixture(), before = trackPanels(original.manager);
        const panelBounds = { x: 178, y: 112, width: 422, height: 565 };
        const desktopBounds = { x: -800, y: 80, width: 430, height: 600 };
        original.manager.storage.write(first, { normalBounds: desktopBounds });
        before.open(first);
        original.manager.storage.writePanelBounds(first, panelBounds);
        original.manager.dispose();

        const next = fixture(), after = trackPanels(next.manager);
        await next.manager.restoreStartup();
        expect(after.surface(first).state).toBe("visible");
        expect(next.manager.storage.readPanelBounds(first)).toEqual(panelBounds);
        expect(next.manager.state(first).normalBounds).toEqual(desktopBounds);
        await next.manager.closeSurface(first, "in-app");
        expect(next.manager.storage.readPanels()).toEqual([]);
        expect(next.manager.storage.readPanelBounds(first)).toEqual(panelBounds);
    });

    it("stores an open document on both surfaces and reuses each window when the group is opened", async () => {
        const { manager, service } = fixture(), panels = trackPanels(manager);
        await manager.open(first);
        const desktop = child;
        await manager.openPanel(first);
        await manager.dockSurface(first, "in-app");
        const entries = manager.captureGroup();
        expect(entries).toEqual([{ id: first, surface: "in-app" }, { id: first, surface: "desktop" }]);
        service.readFloating.mockClear();
        expect(await manager.openGroup([...entries, entries[0]])).toEqual({ opened: 2, skipped: 0, failed: 0 });
        expect(service.readFloating).toHaveBeenCalledExactlyOnceWith(first);
        expect(mocks.openWindow).toHaveBeenCalledTimes(1);
        expect(desktop.isVisible()).toBe(true);
        expect(panels.surface(first).state).toBe("visible");
        expect(service.invalidate).not.toHaveBeenCalled();
    });

    it("skips missing, archived and unsupported group members without blocking valid entries", async () => {
        mocks.native = undefined; mocks.frontend = "browser-desktop";
        const { manager, service } = fixture(), panels = trackPanels(manager);
        const missing = "20261117000000-ccccccc";
        const valid = { id: first, surface: "in-app" } as const;
        service.readFloating.mockImplementation(async (id: string) => {
            if (id === missing) throw new StickyNoteUnavailableError(id);
            return { id, archived: id === second, isSticky: true, tags: [] };
        });
        expect(await manager.openGroup([{ id: missing, surface: "in-app" }, { id: second, surface: "in-app" }, { ...valid, surface: "desktop" }, valid]))
            .toEqual({ opened: 1, skipped: 3, failed: 0 });
        expect(panels.list()).toEqual([{ id: first }]);
    });

    it("restores only the selected group instead of the previous session and keeps missing selections inactive", async () => {
        const settings = { ...DEFAULT_DEVICE_SETTINGS, stickyRestore: "group", stickyRestoreGroup: "work" } as const;
        const { manager } = fixture(settings), panels = trackPanels(manager);
        manager.storage.write(first, { open: true, restore: "always" });
        manager.storage.writePanels([{ id: first }]);
        const group = { id: "work", name: "Work", entries: [{ id: second, surface: "in-app" }] } as const;
        await manager.restoreStartup(group);
        expect(panels.list()).toEqual([{ id: second }]);
        expect(mocks.openWindow).not.toHaveBeenCalled();
        expect(manager.state(first).open).toBe(false);
        manager.dispose();

        const next = fixture(settings), noGroup = trackPanels(next.manager);
        await next.manager.restoreStartup();
        expect(noGroup.open).not.toHaveBeenCalled();
    });

    it("drains inherited native windows when startup uses a selected group", async () => {
        const original = fixture();
        await original.manager.open(first);
        const previous = child;
        appEvents.get("before-quit")!();
        const next = fixture({ ...DEFAULT_DEVICE_SETTINGS, stickyRestore: "group", stickyRestoreGroup: "work" });
        await next.manager.restoreStartup();
        expect(previous.isDestroyed()).toBe(true);
        expect(mocks.openWindow).toHaveBeenCalledTimes(1);
        expect(next.manager.surfaces(first)[0].state).toBe("closed");
        expect(next.manager.state(first).open).toBe(false);
    });
});
afterEach(() => { vi.useRealTimers(); for (const manager of managers.splice(0)) manager.dispose(); vi.unstubAllGlobals(); });

describe("sticky native ownership", () => {
    it("keeps the system border the same color as the paper until the sticky tab is released", async () => {
        const border = { setColor: vi.fn(), restore: vi.fn(), dispose: vi.fn() };
        const create = vi.spyOn(windowsBorder, "createWindowsBorderColor").mockReturnValue(border);
        try {
            const { manager } = fixture();
            await manager.open(first);
            expect(border.setColor).toHaveBeenCalledWith(child, "#ffffff");
            vi.useFakeTimers();
            border.setColor.mockClear();
            manager.surfaceColor(first, "rgb(40, 44, 52)");
            expect(child.setBackgroundColor).toHaveBeenCalledWith("#282c34");
            expect(border.setColor.mock.calls).toEqual([[child, "#282c34"]]);
            border.setColor.mockClear();
            child.emit("blur"); child.emit("restore");
            expect(border.setColor).not.toHaveBeenCalled();
            vi.runOnlyPendingTimers();
            expect(border.setColor.mock.calls).toEqual([[child, "#282c34"]]);
            border.setColor.mockClear();
            child.emit("blur");
            detach();
            const storage = vi.mocked(window.addEventListener).mock.calls.find(([event]) => event === "storage")![1] as unknown as (event: { key: string }) => void;
            storage({ key: manager.storage.prefix + "runtime:42:" + first });
            expect(border.restore).toHaveBeenCalledWith(child);
            child.emit("focus");
            vi.runOnlyPendingTimers();
            expect(border.setColor).not.toHaveBeenCalled();
            expect(child.isDestroyed()).toBe(false);
            manager.dispose();
            expect(border.dispose).toHaveBeenCalledOnce();
        } finally { create.mockRestore(); }
    });
    it("does not report a pin change as successful when no owned window exists or the OS rejects it", async () => {
        const { manager } = fixture();
        expect(() => manager.pin(first, true)).toThrow("sticky.pinFailed");
        expect(manager.state(first).pinned).toBe(false);
        await manager.open(first);
        child.setAlwaysOnTop.mockImplementation(() => {});
        expect(() => manager.pin(first, true)).toThrow("sticky.pinFailed");
        expect(manager.state(first).pinned).toBe(false);
    });
    it("syncs pin state when the native window changes its always-on-top state", async () => {
        const { manager } = fixture(); await manager.open(first);
        child.setAlwaysOnTop(true);
        expect(manager.state(first).pinned).toBe(true);
        child.setAlwaysOnTop(false);
        expect(manager.state(first).pinned).toBe(false);
    });
    it("checks the current window identity before enabling floating controls", async () => {
        const { manager } = fixture(); await manager.open(first);
        const data = mocks.openTab.mock.calls[0][0].custom.data;
        expect(manager.managesCurrent(first, data.windowToken)).toBe(false);
        current = child; mocks.frontend = "desktop-window";
        expect(manager.managesCurrent(first, data.windowToken)).toBe(true);
        expect(manager.managesCurrent(first, "old-token")).toBe(false);
        detach();
        expect(manager.managesCurrent(first, data.windowToken)).toBe(false);
        manager.attach(first, data.windowToken);
        expect(child.isDestroyed()).toBe(false);
    });
    it("cancels a pending detach when its temporary main-window tab is closed", async () => {
        const { manager } = fixture();
        let finish!: (value: unknown) => void;
        mocks.openTab.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
        const opening = manager.open(first);
        await vi.waitFor(() => expect(mocks.openTab).toHaveBeenCalled());
        const token = mocks.openTab.mock.calls[0][0].custom.data.windowToken;
        expect(manager.closeAttached(first, token)).toBe(false);
        finish({ id: "tab", parent: { removeTab: vi.fn() } }); await opening;
        expect(mocks.openWindow).not.toHaveBeenCalled();
        expect(manager.state(first).open).toBe(false);
    });
    it("finishes closing children left alive by a main renderer reload before restoring them", async () => {
        const old = fixture(); await old.manager.open(first);
        const oldWindow = child;
        const position = { x: 240, y: 135, width: 495, height: 530 };
        oldWindow.changeBounds(position);
        const beforeUnload = vi.mocked(window.addEventListener).mock.calls.find(([name]) => name === "beforeunload")![1] as () => void;
        beforeUnload(); oldWindow.clearListeners();
        expect(old.manager.state(first).normalBounds).toEqual(position);
        expect(oldWindow.close).not.toHaveBeenCalled();
        const next = fixture(); await next.manager.restoreStartup();
        expect(oldWindow.close).toHaveBeenCalledTimes(1);
        expect(oldWindow.isDestroyed()).toBe(true);
        expect(mocks.openWindow).toHaveBeenCalledTimes(2);
        expect(next.manager.state(first).open).toBe(true);
        expect(child.getNormalBounds()).toEqual(position);
    });
    it("adopts a ready window and restores native event handling after its original renderer was lost", async () => {
        const { manager } = fixture();
        const { child: restored } = restoredWindow(manager, "ready");
        await manager.open(first);
        expect(mocks.openTab).not.toHaveBeenCalled();
        restored.setBounds({ x: 20, y: 40, width: 380, height: 460 });
        expect(manager.state(first).normalBounds).toEqual({ x: 20, y: 40, width: 380, height: 460 });
        restored.close();
        expect(manager.state(first).open).toBe(false);
    });
    it("waits for the same opening request after a main renderer reload instead of detaching another tab", async () => {
        vi.useFakeTimers();
        const { manager } = fixture();
        const { token } = restoredWindow(manager, "opening");
        let finished = false;
        const opening = manager.open(first).then(() => { finished = true; });
        await vi.advanceTimersByTimeAsync(100);
        expect(finished).toBe(false);
        expect(mocks.openWindow).not.toHaveBeenCalled();
        expect(child.getBounds().width).toBe(370);
        attach({ docId: first, windowToken: token });
        await vi.advanceTimersByTimeAsync(50); await opening;
        expect(finished).toBe(true);
        expect(mocks.openTab).not.toHaveBeenCalled();
        child.close(); expect(manager.state(first).open).toBe(false);
    });
    it("closes an inherited request that never becomes ready and reports failure without silently replacing it", async () => {
        vi.useFakeTimers();
        const { manager } = fixture();
        const { child: failed } = restoredWindow(manager, "opening", 300);
        const opening = expect(manager.open(first)).rejects.toThrow("sticky.windowOpenFailed");
        await vi.advanceTimersByTimeAsync(350); await opening;
        expect(failed.close).toHaveBeenCalledTimes(1);
        expect(mocks.openWindow).not.toHaveBeenCalled();
        expect(manager.state(first).open).toBe(true);
        await manager.open(first);
        expect(mocks.openWindow).toHaveBeenCalledTimes(1);
    });
    it("does not close an unrelated document from an attached-tab close request", () => {
        const { manager } = fixture();
        restoredWindow(manager, "ready");
        mocks.frontend = "desktop-window";
        expect(manager.closeAttached(first, "restored-window-request")).toBe(false);
        expect(current.close).not.toHaveBeenCalled();
    });
    it("does not close a released native window from an old attached tab", async () => {
        const { manager } = fixture(); await manager.open(first);
        const token = mocks.openTab.mock.calls[0][0].custom.data.windowToken;
        detach(); current = child; mocks.frontend = "desktop-window";
        expect(manager.closeAttached(first, token)).toBe(false);
        expect(child.close).not.toHaveBeenCalled();
    });
    it("ignores a malformed runtime registration and creates a valid request", async () => {
        const { manager } = fixture();
        localStorage.setItem(manager.storage.prefix + "runtime:42:" + first, "null");
        await manager.open(first);
        expect(mocks.openWindow).toHaveBeenCalledTimes(1);
        expect(child.isDestroyed()).toBe(false);
    });

    it("waits for UI readiness and coalesces concurrent open requests", async () => {
        autoReady = false;
        const { manager } = fixture();
        let ready = false;
        const a = manager.open(first).then(() => { ready = true; });
        const b = manager.open(first);
        await vi.waitFor(() => expect(mocks.openWindow).toHaveBeenCalledTimes(1));
        expect(ready).toBe(false);
        expect(child.getBounds()).toEqual({ x: 52, y: 58, width: 370, height: 380 });
        attach(mocks.openTab.mock.calls[0][0].custom.data);
        await Promise.all([a, b]);
        await manager.open(first);
        expect(mocks.openWindow).toHaveBeenCalledTimes(1); expect(child.focus).toHaveBeenCalledTimes(1);
    });
    it("corrects a host work-area-sized window before the plugin editor mounts", async () => {
        const { manager } = fixture(); await manager.open(first);
        expect(child.setMinimumSize).toHaveBeenCalledWith(280, 220);
        expect(child.getBounds().width).toBe(370);
        expect(child.getBounds().height).toBe(380);
    });
    it("opens a new note on the maximized host's display when monitors use different scales", async () => {
        const primary = { id: 1, scaleFactor: 1.25, workArea: { x: 0, y: 0, width: 2048, height: 1100 } };
        const secondary = { id: 2, scaleFactor: 1.5, workArea: { x: 0, y: 1152, width: 1707, height: 1019 } };
        const hostBounds = { x: -6, y: 1146, width: 1719, height: 1031 };
        mocks.native!.screen.getAllDisplays = () => [primary, secondary];
        mocks.native!.screen.getDisplayMatching = (bounds) => bounds.y >= 1100 ? secondary : primary;
        current.maximize();
        vi.spyOn(current, "getBounds").mockReturnValue(hostBounds);
        const { manager } = fixture();
        await manager.open(first);
        expect(mocks.openWindow).toHaveBeenCalledWith(expect.objectContaining({ position: { x: 40, y: 1192 }, width: 370, height: 380 }));
        const opened = child.getBounds();
        await manager.resetSize(first);
        expect(child.getBounds()).toEqual(opened);
    });
    it("opens at the reset size when the host initially clamps the note to its own minimum width", async () => {
        vi.useFakeTimers(); autoReady = false;
        const { manager } = fixture();
        const create = mocks.openWindow.getMockImplementation()!;
        mocks.openWindow.mockImplementationOnce((options) => {
            create(options);
            const apply = child.setBounds.getMockImplementation()!;
            child.setBounds.mockImplementationOnce((bounds) => apply({ ...bounds, width: Math.max(bounds.width, 493) }));
        });
        const opening = manager.open(first);
        await vi.advanceTimersByTimeAsync(0);
        expect(child.getBounds().width).toBe(493);
        expect(manager.state(first).normalBounds).toBeUndefined();
        attach(mocks.openTab.mock.calls[0][0].custom.data);
        await vi.advanceTimersByTimeAsync(50);
        await opening;
        const opened = child.getBounds();
        expect(manager.state(first).normalBounds).toEqual(opened);
        await manager.resetSize(first);
        expect(opened).toEqual(child.getBounds());
    });
    it("resets a resized note to its default size on the same display without reopening it", async () => {
        const { manager, service } = fixture();
        await manager.open(first);
        const workArea = { x: -1600, y: 0, width: 1600, height: 900 };
        const before = { x: -290, y: 130, width: 290, height: 620 };
        const match = vi.fn(() => ({ workArea }));
        mocks.native!.screen.getDisplayMatching = match;
        child.setBounds(before);
        service.readFloating.mockClear();
        await manager.resetSize(first);
        const after = { x: -370, y: before.y, width: 370, height: 380 };
        expect(match).toHaveBeenCalledExactlyOnceWith(before);
        expect(child.getBounds()).toEqual(after);
        expect(manager.state(first).normalBounds).toEqual(after);
        expect(service.readFloating).not.toHaveBeenCalled();
        expect(mocks.openWindow).toHaveBeenCalledTimes(1);
    });
    it("waits for the window to leave full screen and maximized mode before resetting", async () => {
        const { manager } = fixture();
        await manager.open(first);
        const before = { x: 120, y: 85, width: 640, height: 560 };
        child.setBounds(before);
        child.maximize();
        child.setFullScreen(true);
        const finishFullScreen = child.setFullScreen.getMockImplementation()!;
        child.setFullScreen.mockImplementationOnce(() => {});
        child.setBounds.mockClear();
        const reset = manager.resetSize(first);
        expect(child.setBounds).not.toHaveBeenCalled();
        expect(child.unmaximize).not.toHaveBeenCalled();
        finishFullScreen(false);
        await reset;
        expect(child.unmaximize).toHaveBeenCalledTimes(1);
        expect(child.setBounds).toHaveBeenCalledExactlyOnceWith({ x: before.x, y: before.y, width: 370, height: 380 });
    });
    it("keeps folded editor windows folded despite a delayed host show and focus", async () => {
        fakeDockWindows();
        const { manager } = fixture(); await manager.open(first);
        await manager.dockSurface(first, "desktop");
        child.show(); child.focus();
        expect(child.isVisible()).toBe(false);
        await manager.locate(first, "desktop");
        expect(child.isVisible()).toBe(true); expect(mocks.openWindow).toHaveBeenCalledTimes(1);
    });
    it("does not persist maximized dimensions when docking or unloading", async () => {
        fakeDockWindows();
        const { manager } = fixture(); await manager.open(first);
        const normal = manager.state(first).normalBounds;
        child.maximize(); await manager.dockSurface(first, "desktop"); manager.dispose();
        expect(manager.state(first).normalBounds).toEqual(normal);
        expect(manager.state(first)).toMatchObject({ open: true });
    });
    it("unpins a visible note without lowering it behind all windows or changing focus", async () => {
        const { manager } = fixture(); await manager.open(first);
        manager.pin(first, true); child.focus.mockClear(); child.show.mockClear();
        manager.pin(first, false);
        expect(child.isAlwaysOnTop()).toBe(false); expect(child.moveTop).toHaveBeenCalledTimes(1);
        expect(child.focus).not.toHaveBeenCalled(); expect(child.show).not.toHaveBeenCalled();
        child.hide(); manager.pin(first, true); manager.pin(first, false);
        expect(child.isVisible()).toBe(false); expect(child.moveTop).toHaveBeenCalledTimes(1);
    });
    it("does not let a late renderer for an older request replace the current window", async () => {
        const { manager } = fixture(); await manager.open(first);
        const original = child, data = mocks.openTab.mock.calls[0][0].custom.data;
        manager.closeNative(first); await manager.open(first);
        const latest = child;
        child = original; attach(data); child = latest;
        expect(manager.state(first).open).toBe(true);
        expect(latest.isDestroyed()).toBe(false);
        await manager.open(first); expect(latest.focus).toHaveBeenCalled();
    });
    it("waits for the old native closed event before replacing it during hot reload", async () => {
        const old = fixture(); await old.manager.open(first);
        const oldWindow = child; oldWindow.delayedClose = true; old.manager.dispose();
        const next = fixture(); const restoring = next.manager.restoreStartup();
        await new Promise((resolve) => setTimeout(resolve, 80));
        expect(mocks.openWindow).toHaveBeenCalledTimes(1);
        oldWindow.finishClose(); await restoring;
        expect(mocks.openWindow).toHaveBeenCalledTimes(2);
        expect(next.manager.state(first).open).toBe(true);
    });
    it("counts the actual native close as closed, but preserves application quit state", async () => {
        const { manager } = fixture(); await manager.open(first);
        child.close(); expect(manager.state(first).open).toBe(false);
        await manager.open(first); appEvents.get("before-quit")!(); child.close();
        expect(manager.state(first).open).toBe(true);
    });
    it("tracks ordinary geometry events and preserves the note when the host destroys its native window during exit", async () => {
        const { manager, service } = fixture();
        await manager.open(first);
        service.readFloating.mockClear();
        child.changeBounds({ x: 600, y: 140, width: 360, height: 420 }, "move");
        expect(manager.state(first).normalBounds).toEqual({ x: 600, y: 140, width: 360, height: 420 });
        const bounds = { x: 600, y: 140, width: 500, height: 470 };
        child.changeBounds(bounds, "resize");
        child.finishClose();
        expect(manager.state(first)).toMatchObject({ open: true, normalBounds: bounds });
        expect(service.readFloating).not.toHaveBeenCalled();
        await fixture().manager.restoreStartup();
        expect(child.getNormalBounds()).toEqual(bounds);
    });
    it("recognizes a native close request before a host close handler destroys the window", async () => {
        const { manager } = fixture();
        const { child: existing } = restoredWindow(manager, "ready");
        existing.on("close", existing.finishClose);
        existing.delayedClose = true;
        await manager.open(first);
        existing.close();
        expect(manager.state(first).open).toBe(false);
    });
    it("cancels a request closed before its temporary tab resolves", async () => {
        const { manager } = fixture();
        let finish!: (value: unknown) => void;
        mocks.openTab.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
        const opening = manager.open(first);
        await vi.waitFor(() => expect(mocks.openTab).toHaveBeenCalled()); manager.closeNative(first);
        const removeTab = vi.fn(); finish({ id: "tab", parent: { removeTab } }); await opening;
        expect(removeTab).toHaveBeenCalledWith("tab"); expect(mocks.openWindow).not.toHaveBeenCalled();
        expect(manager.state(first).open).toBe(false);
    });
    it("closes and reports the same failed native window instead of leaving an orphan", async () => {
        vi.useFakeTimers(); autoReady = false;
        const { manager } = fixture();
        const failed = expect(manager.open(first)).rejects.toThrow("sticky.windowOpenFailed");
        await vi.advanceTimersByTimeAsync(15050); await failed;
        expect(child.isDestroyed()).toBe(true); expect(manager.state(first).open).toBe(false);
        autoReady = true; await manager.open(first);
        expect(mocks.openWindow).toHaveBeenCalledTimes(2);
        vi.useRealTimers();
    });
    it("does not touch a normal document window even when a stored native ID points to it", async () => {
        const { manager } = fixture(); await manager.open(first);
        const old = child;
        nativeWindows.set(old.id, fakeWindow(old.id)); old.finishClose();
        await manager.open(first);
        expect(nativeWindows.get(old.id)!.close).not.toHaveBeenCalled();
        expect(child.id).not.toBe(1);
    });
    it("rolls back dispatch failure and removes only its temporary tab", async () => {
        const { manager } = fixture(); mocks.openWindow.mockImplementationOnce(() => { throw new Error("IPC failed"); });
        await expect(manager.open(first)).rejects.toThrow("IPC failed");
        expect(manager.state(first).open).toBe(false);
        const tab = await mocks.openTab.mock.results[0].value;
        expect(tab.parent.removeTab).toHaveBeenCalledWith("tab");
        await manager.open(first); expect(child.isDestroyed()).toBe(false);
    });
    it("does not create a window after being disposed while reading the document", async () => {
        const { manager, service } = fixture(); let finish!: (value: unknown) => void;
        service.readFloating.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
        const opening = manager.open(first); await Promise.resolve(); manager.dispose();
        finish({ id: first, title: "Note", archived: false }); await opening;
        expect(mocks.openWindow).not.toHaveBeenCalled();
    });
    it("opens a standard document without modifying floating state", async () => {
        fakeDockWindows();
        const { manager } = fixture(); await manager.open(first); await manager.dockSurface(first, "desktop");
        await manager.openInApp(first);
        expect(mocks.openTab).toHaveBeenLastCalledWith(expect.objectContaining({ doc: { id: first } }));
        expect(manager.surfaces(first)[0].state).toBe("docked"); expect(child.isVisible()).toBe(false);
    });
    it("opens modified document clicks through the official tab options without changing sticky surfaces", async () => {
        const { manager, panels, service } = fixture();
        await manager.openInApp(first, { ctrlKey: true });
        expect(mocks.openTab).toHaveBeenLastCalledWith({ app: {}, doc: { id: first }, forceCurrentWindow: true, keepCursor: true });
        expect(current.show).not.toHaveBeenCalled(); expect(current.focus).not.toHaveBeenCalled();
        await manager.openInApp(first, { altKey: true });
        expect(mocks.openTab).toHaveBeenLastCalledWith({ app: {}, doc: { id: first }, forceCurrentWindow: true, position: "right" });
        await manager.openInApp(first, { shiftKey: true, altKey: true, ctrlKey: true });
        expect(mocks.openTab).toHaveBeenLastCalledWith({ app: {}, doc: { id: first }, forceCurrentWindow: true, position: "bottom" });
        expect(current.focus).toHaveBeenCalledTimes(2);
        expect(panels.open).not.toHaveBeenCalled(); expect(mocks.openWindow).not.toHaveBeenCalled();
        expect(service.readFloating).not.toHaveBeenCalled(); expect(service.invalidate).not.toHaveBeenCalled();
    });
    it("preserves document click modifiers when routing from a detached sticky to the main window", async () => {
        const channel = { onmessage: undefined as ((event: { data: unknown }) => void) | undefined, postMessage: vi.fn(), close: vi.fn() };
        vi.stubGlobal("BroadcastChannel", class { constructor() { return channel; } });
        const { manager } = fixture(); mocks.frontend = "desktop-window";
        await manager.openInApp(first, { ctrlKey: true, shiftKey: true });
        const request = channel.postMessage.mock.calls.map(([value]) => value).find((value) => value?.type === "open-document");
        expect(request).toEqual({ type: "open-document", id: first,
            modifiers: { ctrlKey: true, metaKey: false, shiftKey: true, altKey: false } });
        expect(mocks.openTab).not.toHaveBeenCalled();
        mocks.frontend = "desktop"; channel.onmessage!({ data: request });
        await vi.waitFor(() => expect(mocks.openTab).toHaveBeenCalledWith(expect.objectContaining({ doc: { id: first }, position: "bottom" })));
        mocks.openTab.mockClear();
        channel.onmessage!({ data: { ...request, id: "invalid" } });
        expect(mocks.openTab).not.toHaveBeenCalled();
        channel.onmessage!({ data: { ...request, modifiers: { shiftKey: "true", ctrlKey: true } } });
        await vi.waitFor(() => expect(mocks.openTab).toHaveBeenCalledWith(expect.objectContaining({ doc: { id: first }, keepCursor: true })));
    });
    it("routes desktop child creation to the owner instead of detaching more local tabs", async () => {
        const postMessage = vi.fn(); vi.stubGlobal("BroadcastChannel", class { onmessage = null; postMessage = postMessage; close() {} });
        mocks.frontend = "desktop-window";
        const { manager } = fixture(); await manager.open(first);
        expect(postMessage).toHaveBeenCalledWith({ type: "open-native", id: first });
        expect(mocks.openTab).not.toHaveBeenCalled();
    });
    it("cancels during the initial read and accepts a subsequent explicit reopen", async () => {
        const { manager, service } = fixture(); let finish!: (value: unknown) => void;
        service.readFloating.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
        const opening = manager.open(first);
        await vi.waitFor(() => expect(service.readFloating).toHaveBeenCalled());
        manager.closeNative(first);
        const reopened = manager.open(first);
        finish({ id: first, title: "Note", archived: false }); await Promise.all([opening, reopened]);
        expect(mocks.openWindow).toHaveBeenCalledTimes(1); expect(manager.state(first).open).toBe(true);
    });
    it("tracks a dispatched window that arrives only after its owner was unloaded", async () => {
        vi.useFakeTimers(); autoReady = false;
        const create = mocks.openWindow.getMockImplementation()!;
        let options: unknown;
        mocks.openWindow.mockImplementationOnce((value) => { options = value; });
        const { manager } = fixture(); const opening = manager.open(first);
        await vi.advanceTimersByTimeAsync(10); manager.dispose();
        await vi.advanceTimersByTimeAsync(200); create(options);
        await vi.advanceTimersByTimeAsync(50); await opening;
        expect(child.isDestroyed()).toBe(true); expect(manager.state(first).open).toBe(true);
    });
    it("rejects an unrelated renderer without closing its document window", () => {
        const { manager } = fixture(); mocks.frontend = "desktop-window";
        manager.attach(first, "old-request");
        expect(current.close).not.toHaveBeenCalled();
    });
    it("restores the default size when saved normal geometry is invalid", async () => {
        const { manager } = fixture();
        localStorage.setItem(manager.storage.prefix + first, JSON.stringify({ open: true, normalBounds: { x: 0, y: 0, width: 0, height: 1080 } }));
        await manager.restoreStartup();
        expect(child.getBounds().width).toBe(370); expect(child.getBounds().height).toBe(380);
    });
    it("releases native ownership when the custom tab is removed from its window", async () => {
        const { manager } = fixture(); await manager.open(first);
        const released = child; detach();
        expect(manager.state(first).open).toBe(false);
        await manager.dockSurface(first, "desktop"); manager.closeNative(first); manager.dispose();
        expect(released.isDestroyed()).toBe(false); expect(released.hide).not.toHaveBeenCalled();
    });
    it("ignores docking requests for a loading native window before any child plugin has attached", async () => {
        const tabs = fakeDockWindows();
        autoReady = false; const { manager } = fixture(); const opening = manager.open(first);
        await vi.waitFor(() => expect(child?.setMinimumSize).toHaveBeenCalled());
        await manager.dockSurface(first, "desktop");
        expect(tabs).toHaveLength(0);
        attach(mocks.openTab.mock.calls[0][0].custom.data); await opening;
        expect(manager.surfaces(first)[0].state).toBe("visible");
    });
    it("opens the picker in browsers without a native handshake", async () => {
        mocks.native = undefined; mocks.frontend = "browser-desktop";
        const { manager } = fixture(); await manager.picker();
        expect(mocks.openTab).toHaveBeenCalledWith(expect.objectContaining({ custom: expect.objectContaining({ id: "syplugin-peek-sticky-notessticky-picker" }) }));
        expect(manager.storage.all()).toEqual([]); expect(mocks.openWindow).not.toHaveBeenCalled();
    });
    it("supports in-app panels in browsers without recording desktop window state", async () => {
        mocks.native = undefined; mocks.frontend = "browser-desktop";
        const { manager, panels } = fixture(); await manager.open(first);
        expect(panels.open).toHaveBeenCalledWith(first); expect(manager.storage.all()).toEqual([]);
        expect(mocks.openWindow).not.toHaveBeenCalled();
    });
});
