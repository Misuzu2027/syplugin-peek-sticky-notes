import { companionId, type Companion } from "./model";
import { randomLowPose } from "./companion-art";
import { getFrontend, openMobileFileById, openTab, openWindow, showMessage, type App, type Plugin } from "siyuan";
import { tick } from "svelte";
import { readable, type Readable } from "svelte/store";
import { t } from "@/i18n";
import type { DeviceSettingsStore } from "@/settings";
import { isBlockId } from "@/utils/sql-util";
import { boundsOverlap, DEFAULT_STICKY_NOTE_SIZE, isArchivedSticky, shouldRestore, visibleBounds, type Bounds, type RestoreOverride, type StickyNote } from "./model";
import { nativeDesktop, nativeSurfaceColor, nativeWindowDisplay, readNormalBounds, setNativeSurfaceColor, setWindowPinned,
    type NativeDesktop, type NativeDockWindow, type NativeWindow } from "./native";
import { expandDockTab, findDesktopDockPosition, findNearestDockPosition,
    getDockSegments, placeDockTab, type DockPosition, type DockTab } from "./edge-dock";
import { alignNativeDockTab, clearNativeDockMotion, clearNativeDockPreview, createNativeDockTab, desktopDockDisplays, loadNativeDockTab, NATIVE_DOCK_MOTION_DURATION, nativeDockAvailable,
    nativeDockDropSnapshot, nativeDockMotionCanvas, nativeDockSnapshot, nativeDockTimers, playNativeDockMotion, prepareNativeDockMotion, prepareRestoredDockFrame, renderNativeDockTab,
    revealNativeDockMotion, setNativeDockTabVisible, showNativeDockPreview, waitForNativeDockPaint, type DockAppearance } from "./native-dock";
import { listenDockInteraction } from "./dock-interaction";
import { createWindowsBorderColor } from "./windows-border";
import { watchDesktopFullscreen } from "./fullscreen";
import { readChangedDocuments, type StickyService } from "./service";
import { StickyNoteUnavailableError } from "./repository";
import { StickyWindowStorage } from "./window-state";
import { matchesWindowRequest } from "./window-request";
import { readDocumentOpenModifiers, resolveDocumentOpenOptions, type DocumentOpenModifiers } from "./document-open";
import { normalizeEditorPosition, type StickyEditorPosition } from "./editor-position";
import type { StickyPanelOpenOptions, StickyPanelSessionEntry, StickyPanelSurface, StickySurface, StickySurfaceKind } from "./management";
import type { StickyGroup, StickyGroupEntry } from "./groups";
export type { StickyPanelSurface, StickySurface, StickySurfaceKind, StickySurfaceState } from "./management";

export const STICKY_TAB = "sticky-note";
export const PICKER_TAB = "sticky-picker";
const DESKTOP_DOCK_POLL_INTERVAL = 30;
const DESKTOP_DOCK_LEAVE_DELAY = 250;
const DESKTOP_DOCK_DETACH_DISTANCE = 16;
const DESKTOP_DOCK_RESIZE_MARGIN = 2;
const DESKTOP_DOCK_PAINT_TIMEOUT = 70;
const DESKTOP_DOCK_MOTION_TIMEOUT = NATIVE_DOCK_MOTION_DURATION + 180;
const WINDOWS_DOCK_FIRST_FRAME_SETTLE_TIME = 180;
const WINDOWS_DOCK_PREVIEW_INTERVAL = 32;
interface Registration { token?: string; windowId?: number; phase?: "opening" | "ready" | "closing" | "released"; preserve?: boolean; expiresAt?: number; docked?: boolean; editorDeferred?: boolean; editorRegistered?: boolean }
type SurfaceAction = "locate" | "dock" | "close" | "switch" | "flush";
type EditorSurface = StickySurfaceKind | "document";
type SurfaceRequest = { type: "surface-command"; id: string; kind: StickySurfaceKind; action: SurfaceAction; token?: string; position?: StickyEditorPosition }
    | { type: "flush-native-editor"; id: string; token: string };
interface NativeObserver { token: string; supportsDocking: boolean; interacting: boolean; stop(): void; clearSuppressedPreview(): void }
interface DesktopDrag {
    initial: Bounds;
    proposed: Bounds;
    dock?: DesktopDock;
    preview?: DockPosition;
    warmLayer?: DesktopDockMotionLayer;
    segments?: ReturnType<typeof getDockSegments>;
}
interface DesktopDock {
    lowPose: boolean;
    readonly token: string;
    readonly win: NativeWindow;
    readonly tab: NativeDockWindow;
    position: DockPosition;
    layout: DockTab;
    ready: boolean;
    tabVisible: boolean;
    creating?: Promise<boolean>;
    suppressed: boolean;
    mode: "collapsed" | "peek" | "active";
    dragging?: boolean;
    blurred?: boolean;
    awaitPointerEntry?: boolean;
    expandedBounds?: Bounds;
    leaveSince?: number;
    waitForLeave?: boolean;
    focusOnOpen?: boolean;
    firstReveal: boolean;
    motion?: { cancel: () => void; presenting: boolean };
    snapshot?: string;
    snapshotRequest?: Promise<string | undefined>;
    dropSnapshot?: Promise<string | undefined>;
}
interface DesktopDockMotionLayer {
    readonly window: NativeDockWindow;
    readonly ready: Promise<void>;
    busy: boolean;
    presented: boolean;
    mappedAt?: number;
}
export class StickyWindows {
    readonly native: NativeDesktop | undefined;
    readonly storage: StickyWindowStorage;
    readonly channel: BroadcastChannel | undefined;
    private readonly runtimePrefix: string;
    private readonly stops = new Set<() => void>();
    private disposed = false;
    private quitting = false;
    private readonly pending = new Map<string, Promise<void>>();
    private readonly epochs = new Map<string, number>();
    private readonly pendingEpochs = new Map<string, number>();
    private readonly observed = new Map<number, NativeObserver>();
    private readonly nativeBorder: ReturnType<typeof createWindowsBorderColor>;
    private panels?: StickyPanelSurface;
    private stopPanels?: () => void;
    private readonly listeners = new Set<() => void>();
    private readonly windowDocuments = new Map<string, StickyNote>();
    private readonly desktopDocks = new Map<string, DesktopDock>();
    private readonly dockMotionLayers = new Set<DesktopDockMotionLayer>();
    private readonly dockAppearances = new Map<string, DockAppearance>();
    private readonly dockTimers: ReturnType<typeof nativeDockTimers>;
    private dockTimer?: ReturnType<typeof setTimeout>;
    private dockPointerScreen?: NativeDesktop["screen"];
    private fullscreenDisplays?: ReadonlySet<number>;
    private fullscreenProbe?: { stop?: () => void };
    private hostFullscreen = false;
    private readonly switches = new Map<string, Promise<void>>();
    private readonly panelRestores = new Map<string, StickyPanelSessionEntry>();
    private readonly surfaceRequests = new Map<string, { resolve: () => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>();
    private readonly editorFlushes = new Set<{ id: string; surface: EditorSurface; flush: () => Promise<void> }>();
    private readonly settingChanged: (event: StorageEvent) => void;
    constructor(private readonly plugin: Plugin, private readonly app: App, private readonly settings: DeviceSettingsStore,
        private readonly service: StickyService, private readonly openMobilePicker?: () => void) {
        this.native = nativeDesktop();
        this.nativeBorder = this.native && getFrontend() === "desktop" ? createWindowsBorderColor(this.native) : undefined;
        this.dockTimers = this.native && getFrontend() === "desktop" ? nativeDockTimers() : globalThis;
        const scope = `${location.origin}:${window.siyuan?.config?.system?.workspaceDir ?? ""}`;
        this.storage = new StickyWindowStorage(localStorage, plugin.name, scope);
        this.runtimePrefix = `${this.storage.prefix}runtime:${this.native?.process.pid ?? "browser"}:`;
        this.channel = typeof BroadcastChannel === "function" ? new BroadcastChannel(`${this.storage.prefix}events`) : undefined;
        this.stops.add(this.storage.subscribe(() => this.notify()));
        if (this.channel) this.channel.onmessage = (event) => {
            if (event.data === "changed") service.invalidate(false);
            if (event.data === "surfaces-changed") this.notify(false);
            const command = event.data;
            if (command?.type === "documents-changed") service.invalidate(false, readChangedDocuments(command.ids));
            if (command?.type === "dock-appearance" && getFrontend() === "desktop" && isBlockId(command.id)
                && typeof command.token === "string" && this.owns(command.id, command.token)) {
                const title = typeof command.title === "string" ? command.title : undefined;
                const color = typeof command.color === "string" ? nativeSurfaceColor(command.color) : undefined;
                const icon = typeof command.icon === "string" ? command.icon : undefined;
                this.updateDockAppearance(command.id, { ...(title === undefined ? {} : { title }), ...(color ? { color } : {}),
                    ...(icon === undefined ? {} : { icon }),
                    ...("companion" in command ? { companion: companionId(command.companion) ?? null } : {}) });
            }
            if ((command?.type === "dock-interaction" || command?.type === "native-note-pin") && this.ownsDesktopDocks
                && isBlockId(command.id)) {
                const { token, phase, windowId } = this.registration(command.id);
                if (phase === "ready" && token && token === command.token && windowId !== undefined && windowId === command.windowId) {
                    if (command.type === "dock-interaction" && typeof command.active === "boolean") {
                        if (command.active && !this.observed.has(windowId)) this.observeRegistered(command.id);
                        const observer = this.observed.get(windowId);
                        if (observer?.token === token) observer.interacting = command.active;
                        const dock = this.desktopDocks.get(command.id);
                        if (command.active && dock?.token === token) dock.leaveSince = undefined;
                    } else if (command.type === "native-note-pin" && this.state(command.id).pinned) {
                        this.detachPinnedDock(command.id);
                    }
                }
            }
            if (command?.type === "collapse-dock" && getFrontend() === "desktop" && isBlockId(command.id)
                && typeof command.token === "string" && this.owns(command.id, command.token) && this.registration(command.id).phase === "ready") {
                const dock = this.desktopDocks.get(command.id);
                if (dock && dock.mode !== "collapsed" && !dock.dragging) {
                    dock.waitForLeave = true;
                    this.collapseDesktopDock(command.id, dock);
                }
            }
            if (command?.type === "surface-result" && typeof command.request === "string") {
                const pending = this.surfaceRequests.get(command.request);
                if (pending) {
                    clearTimeout(pending.timer); this.surfaceRequests.delete(command.request);
                    const key = command.key === "sticky.dock.fullscreen" || command.key === "sticky.dock.unavailable"
                        || command.key === "sticky.flushEditsFailed" ? command.key : "sticky.failed";
                    if (command.ok === true) pending.resolve(); else pending.reject(new Error(t(key)));
                }
            }
            if (command?.type === "surface-command" && isBlockId(command.id) && ["desktop", "in-app"].includes(command.kind) && getFrontend() === "desktop") {
                const action = command.action === "flush" ? this.flushLocalEditors(command.id)
                    : command.action === "locate" ? this.locate(command.id, command.kind)
                    : command.action === "dock" && (command.kind === "in-app" || typeof command.token === "string"
                        && this.owns(command.id, command.token)) ? this.dockSurface(command.id, command.kind)
                    : command.action === "close" ? this.closeSurface(command.id, command.kind)
                    : command.action === "switch" && command.kind === "desktop" && typeof command.token === "string"
                        && this.registration(command.id).token === command.token
                        ? this.switchSurface(command.id, "desktop", normalizeEditorPosition(command.position)) : undefined;
                void Promise.resolve(action).then(() => {
                    if (typeof command.request === "string") this.channel?.postMessage({ type: "surface-result", request: command.request, ok: true });
                }, (error) => {
                    console.error(error);
                    const key = command.action === "flush" ? "sticky.flushEditsFailed" : error instanceof Error
                        && ["sticky.dock.fullscreen", "sticky.dock.unavailable", "sticky.flushEditsFailed"].find((candidate) => t(candidate) === error.message);
                    if (typeof command.request === "string") this.channel?.postMessage({ type: "surface-result", request: command.request, ok: false, ...(key ? { key } : {}) });
                    else showMessage(t("sticky.failed"), 7000, "error");
                });
            }
            if (command?.type === "flush-native-editor" && typeof command.id === "string" && isBlockId(command.id)
                && typeof command.request === "string" && typeof command.token === "string" && this.managesCurrent(command.id, command.token)) {
                const reply = (ok: boolean) => this.channel?.postMessage({ type: "surface-result", request: command.request, ok, key: "sticky.flushEditsFailed" });
                void Promise.resolve(this.flushLocalEditors(command.id, "desktop")).then(() => reply(true), () => reply(false));
            }
            if (command?.type === "locate-surface" && command.surface === "desktop" && isBlockId(command.id)
                && this.registration(command.id).phase === "ready" && this.managesCurrent(command.id, command.token)) {
                this.locateEvent(command.id, "desktop");
            }
            if (command?.type === "restore-editor-position" && isBlockId(command.id) && typeof command.token === "string"
                && this.registration(command.id).phase === "ready" && this.managesCurrent(command.id, command.token)) {
                const position = normalizeEditorPosition(command.position);
                if (position) this.editorPositionEvent(command.id, "desktop", position);
            }
            if (event.data?.type === "open-native" && isBlockId(event.data.id) && getFrontend() === "desktop") {
                void this.open(event.data.id).catch((error) => { console.error(error); showMessage(t("sticky.windowOpenFailed"), 7000, "error"); });
            }
            if (event.data?.type === "open-picker" && getFrontend() === "desktop") void this.picker().catch((error) => { console.error(error); showMessage(t("sticky.windowOpenFailed"), 7000, "error"); });
            if (event.data?.type === "open-document" && isBlockId(event.data.id) && getFrontend() === "desktop") {
                void this.openDocument(event.data.id, readDocumentOpenModifiers(event.data.modifiers)).catch(console.error);
            }
            if (event.data?.type === "open-sticky-panel" && isBlockId(event.data.id) && getFrontend() === "desktop") {
                void this.openPanel(event.data.id).catch(console.error);
            }
        };
        this.settingChanged = (event) => {
            if (event.key === settings.key) settings.reload();
            if (event.key === null) { this.notify(false); return; }
            if (!event.key.startsWith(this.storage.prefix)) return;
            const id = event.key.startsWith(this.runtimePrefix) ? event.key.slice(this.runtimePrefix.length) : event.key.slice(this.storage.prefix.length);
            if (isBlockId(id)) this.observeRegistered(id);
            else if (id !== "session:in-app" && id !== "picker") return;
            this.notify(false);
        };
        window.addEventListener("storage", this.settingChanged);
        if (this.native) {
            const displays = () => { this.relayoutDesktopDocks(); this.syncFullscreen(); this.notify(); };
            for (const event of ["display-added", "display-removed", "display-metrics-changed"]) this.native.screen.on?.(event, displays);
            const owner = getFrontend() === "desktop";
            const stopFullscreen = owner ? this.observeFullscreen(this.native) : undefined;
            const quit = () => {
                this.quitting = true;
                this.stopFullscreenProbe();
                stopFullscreen?.();
                for (const id of [...this.storage.all().map(([id]) => id), "picker"]) this.markClosing(id, true);
            };
            const beforeUnload = () => {
                quit();
                this.stopNativeObservers();
                stop();
            };
            // 主窗口的 close 可能只是收进托盘；真正卸载 renderer 时才记录退出。
            if (owner) {
                this.native.app.on("before-quit", quit);
                window.addEventListener("beforeunload", beforeUnload);
            }
            const stop = () => {
                stopFullscreen?.();
                this.nativeBorder?.dispose();
                if (owner) {
                    this.native!.app.removeListener("before-quit", quit);
                    window.removeEventListener("beforeunload", beforeUnload);
                }
                for (const event of ["display-added", "display-removed", "display-metrics-changed"]) this.native!.screen.removeListener?.(event, displays);
                this.stops.delete(stop);
            };
            this.stops.add(stop);
        }
    }
    get supported() { return Boolean(this.native); }
    get dockSupported() { return Boolean(this.native && nativeDockAvailable(this.native)); }
    private observeFullscreen(native: NativeDesktop): () => void {
        const host = native.getCurrentWindow();
        let htmlFullscreen = false;
        const refresh = () => {
            this.hostFullscreen = !host.isDestroyed() && (host.isFullScreen() || htmlFullscreen);
            this.panels?.setFullscreen?.(this.hostFullscreen);
            this.syncFullscreen();
        };
        const enterHtml = () => { htmlFullscreen = true; refresh(); };
        const leaveHtml = () => { htmlFullscreen = false; refresh(); };
        host.on("enter-full-screen", refresh);
        host.on("leave-full-screen", refresh);
        host.on("move", refresh);
        host.webContents?.on?.("enter-html-full-screen", enterHtml);
        host.webContents?.on?.("leave-html-full-screen", leaveHtml);
        refresh();
        let stopped = false;
        return () => {
            if (stopped) return;
            stopped = true;
            if (host.isDestroyed()) return;
            host.removeListener("enter-full-screen", refresh);
            host.removeListener("leave-full-screen", refresh);
            host.removeListener("move", refresh);
            host.webContents?.removeListener?.("enter-html-full-screen", enterHtml);
            host.webContents?.removeListener?.("leave-html-full-screen", leaveHtml);
        };
    }
    private syncFullscreenProbe() {
        const native = this.native;
        if (!native || this.disposed || this.quitting || ![...this.observed.values()].some(({ supportsDocking }) => supportsDocking)) {
            this.stopFullscreenProbe();
            return;
        }
        if (this.fullscreenProbe) return;
        // Start when a native note opens so the first drag already has a fullscreen snapshot.
        const probe: { stop?: () => void } = {};
        this.fullscreenProbe = probe;
        const stop = watchDesktopFullscreen(native, (displayIds) => {
            if (this.fullscreenProbe !== probe) return;
            this.fullscreenDisplays = displayIds;
            this.syncFullscreen();
        });
        if (this.fullscreenProbe === probe) probe.stop = stop;
        else stop();
    }
    private stopFullscreenProbe() {
        const probe = this.fullscreenProbe;
        this.fullscreenProbe = undefined;
        this.fullscreenDisplays = undefined;
        probe?.stop?.();
    }
    private isFullscreenDisplay(displayId: number): boolean {
        if (this.fullscreenDisplays?.has(displayId)) return true;
        if (!this.hostFullscreen || !this.native) return false;
        const host = this.native.getCurrentWindow();
        if (host.isDestroyed()) return false;
        const bounds = host.getBounds();
        return desktopDockDisplays(this.native).some((display) => display.id === displayId && boundsOverlap(display.bounds, bounds) > 0);
    }
    private dockMayShow(displayId: number) {
        return this.fullscreenDisplays !== undefined && !this.isFullscreenDisplay(displayId) && !this.disposed && !this.quitting;
    }
    private syncFullscreen() {
        for (const observer of this.observed.values()) observer.clearSuppressedPreview();
        for (const [id, dock] of this.desktopDocks) {
            const suppressed = !this.dockMayShow(dock.layout.displayId);
            if (suppressed === dock.suppressed) continue;
            dock.suppressed = suppressed;
            dock.waitForLeave = true;
            dock.leaveSince = undefined;
            dock.focusOnOpen = false;
            dock.awaitPointerEntry = false;
            if (suppressed) {
                dock.motion?.cancel();
                if (dock.mode === "peek") dock.mode = "collapsed";
                this.showCollapsedDock(id, dock);
            } else if (dock.ready) {
                if (!dock.tab.isVisible()) dock.tab.showInactive?.();
                if (dock.mode === "active") this.expandDesktopDock(id, dock, true, false, false);
                else this.showCollapsedDock(id, dock);
            }
        }
        this.scheduleDockPointer();
    }
    setPanels(panels: StickyPanelSurface) {
        this.stopPanels?.(); this.panels = panels;
        panels.setFullscreen?.(this.hostFullscreen);
        this.stopPanels = panels.subscribe?.(() => { this.savePanelSession(); this.notify(); }); this.notify();
    }
    private savePanelSession() {
        if (this.disposed || this.quitting || !this.panels?.list || getFrontend() === "desktop-window") return;
        const entries = new Map(this.panelRestores);
        for (const item of this.panels.list()) entries.set(item.id, item);
        try { this.storage.writePanels([...entries.values()]); }
        catch (error) { console.error("[syplugin-peek-sticky-notes] save panel session failed", error); }
    }
    subscribe(listener: () => void): () => void {
        this.listeners.add(listener);
        for (const [id] of this.storage.all()) this.observeRegistered(id);
        return () => this.listeners.delete(listener);
    }
    private observeRegistered(id: string) {
        if (!this.native || this.disposed || this.quitting || getFrontend() !== "desktop") return;
        const registration = this.registration(id), win = this.windowFor(id);
        if (registration.phase === "ready" && registration.token && win) this.observeNative(id, registration.token, win);
        else if (registration.phase === "released" && registration.windowId) this.observed.get(registration.windowId)?.stop();
    }
    private notify(broadcast = true) {
        if (this.disposed) return;
        for (const listener of this.listeners) listener();
        if (broadcast) this.channel?.postMessage("surfaces-changed");
    }
    surfaces(id: string): StickySurface[] {
        const panel = this.panels?.surface?.(id) ?? { kind: "in-app", state: "closed", pinned: false } as const;
        if (!this.native) return [panel];
        const registration = this.registration(id), win = registration.phase === "closing" ? undefined : this.windowFor(id);
        const stored = this.state(id);
        let desktop: StickySurface = { kind: "desktop", state: "closed", pinned: stored.pinned };
        if (win) {
            try {
                const dock = this.desktopDocks.get(id);
                desktop = { kind: "desktop", state: registration.phase === "opening" ? "opening"
                    : dock?.ready ? dock.mode === "active" ? "visible" : "docked"
                    : registration.docked ? "docked" : stored.dock && getFrontend() === "desktop-window" ? "visible"
                    : win.isMinimized() ? "minimized" : "visible",
                pinned: stored.pinned, dockAvailable: this.dockSupported, display: nativeWindowDisplay(win, this.native.screen.getAllDisplays()) };
                if (dock?.ready) {
                    const display = this.native.screen.getAllDisplays().find(({ id }) => id === dock.position.displayId);
                    if (display) desktop.display = display.label?.trim() || String(display.id);
                }
            } catch { /* 读取途中已销毁的窗口不冒充可见。 */ }
        } else if (registration.phase !== "closing" && (this.pending.has(id) || registration.phase === "opening" && (registration.expiresAt ?? 0) > Date.now())) desktop.state = "opening";
        return [desktop, panel];
    }
    windowNote(id: string) { return this.windowDocuments.get(id); }
    captureGroup(): StickyGroupEntry[] {
        const entries: StickyGroupEntry[] = (this.panels?.list?.() ?? []).map(({ id }) => ({ id, surface: "in-app" }));
        if (this.native) {
            const ids = new Set([...this.storage.all().filter(([, state]) => state.open).map(([id]) => id), ...this.pending.keys()]);
            for (const id of ids) {
                if (isBlockId(id) && this.surfaces(id)[0].state !== "closed") entries.push({ id, surface: "desktop" });
            }
        }
        return entries;
    }
    async openGroup(entries: readonly StickyGroupEntry[], { restoring = false } = {}) {
        const result = { opened: 0, skipped: 0, failed: 0 };
        const documents = new Map<string, Promise<StickyNote>>();
        const openedEntries = new Set<string>();
        for (const { id, surface } of entries) {
            const key = `${surface}:${id}`;
            if (openedEntries.has(key)) continue;
            openedEntries.add(key);
            if (this.disposed || this.quitting || !isBlockId(id) || (surface === "desktop" ? !this.native : surface !== "in-app")) {
                result.skipped++; continue;
            }
            try {
                const epoch = this.epochs.get(id);
                let reading = documents.get(id);
                if (!reading) { reading = this.service.readFloating(id); documents.set(id, reading); }
                const note = await reading;
                if (this.disposed || this.quitting || isArchivedSticky(note) || surface === "desktop" && this.epochs.get(id) !== epoch) {
                    result.skipped++; continue;
                }
                this.windowDocuments.set(id, note);
                if (surface === "in-app") this.openPanelView(id, this.backgroundPanelOptions(id, restoring));
                else {
                    const win = this.readyWindow(id);
                    if (!win) await this.openNative(id, restoring, note);
                    else if (!this.desktopDocks.has(id)) {
                        if (win.isMinimized()) win.restore();
                        if (!win.isVisible()) win.showInactive?.();
                    }
                }
                if (!this.disposed && !this.quitting && this.surfaces(id).some((view) => view.kind === surface && view.state !== "closed")) result.opened++;
                else result.skipped++;
            } catch (error) {
                if (error instanceof StickyNoteUnavailableError) result.skipped++;
                else { result.failed++; console.error("[syplugin-peek-sticky-notes] open group member failed", id, surface, error); }
            }
        }
        return result;
    }
    private routeSurface(id: string, kind: StickySurfaceKind, action: SurfaceAction,
        data: { token?: string; position?: StickyEditorPosition } = {}): Promise<void> | undefined {
        if (this.native && getFrontend() === "desktop-window") return this.requestSurface(
            { type: "surface-command", id, kind, action, ...data }, action === "flush" ? "sticky.flushEditsFailed" : "sticky.windowOpenFailed");
    }
    private requestSurface(message: SurfaceRequest, failure: string): Promise<void> | undefined {
        const channel = this.channel;
        if (!channel) return;
        const request = crypto.randomUUID();
        return new Promise<void>((resolve, reject) => {
            const timer = setTimeout(() => { this.surfaceRequests.delete(request); reject(new Error(t(failure))); }, 20000);
            this.surfaceRequests.set(request, { resolve, reject, timer });
            try { channel.postMessage({ ...message, request }); }
            catch (error) { clearTimeout(timer); this.surfaceRequests.delete(request); reject(error); }
        });
    }
    registerEditorFlush(id: string, surface: EditorSurface, flush: () => Promise<void>): () => void {
        const editor = { id, surface, flush };
        this.editorFlushes.add(editor);
        const { token } = this.registration(id);
        if (surface === "desktop" && this.managesCurrent(id, token)) {
            this.saveRegistration(id, { ...this.registration(id), editorRegistered: true });
        }
        return () => {
            this.editorFlushes.delete(editor);
            const current = this.registration(id);
            if (surface === "desktop" && token === current.token && this.managesCurrent(id, token)
                && ![...this.editorFlushes].some((entry) => entry.id === id && entry.surface === "desktop")) {
                this.saveRegistration(id, { ...current, editorRegistered: false });
            }
        };
    }
    private flushLocalEditors(id?: string, surface?: EditorSurface): Promise<void> | undefined {
        const editors = [...this.editorFlushes].filter((entry) => (id === undefined || entry.id === id) && (!surface || entry.surface === surface));
        if (editors.length) return this.waitForEditorSaves(editors.map(({ flush }) => Promise.resolve().then(flush)));
    }
    private async waitForEditorSaves(saves: (Promise<void> | undefined)[]) {
        const results = await Promise.allSettled(saves);
        const failure = results.find((result) => result.status === "rejected");
        if (failure) throw Object.assign(new Error(t("sticky.flushEditsFailed")), { cause: failure.reason });
    }
    private flushNativeEditor(id: string): Promise<void> | undefined {
        const { token, editorRegistered } = this.registration(id);
        if (getFrontend() === "desktop" && token && editorRegistered && this.readyWindow(id)) {
            return this.requestSurface({ type: "flush-native-editor", id, token }, "sticky.flushEditsFailed")
                ?? Promise.reject(new Error(t("sticky.flushEditsFailed")));
        }
    }
    flushDocumentEdits(id: string) {
        return this.waitForEditorSaves([this.flushLocalEditors(id), this.flushNativeEditor(id), this.routeSurface(id, "in-app", "flush")]);
    }
    flushOpenEditors() {
        const saves = [this.flushLocalEditors()];
        if (getFrontend() === "desktop") for (const [id] of this.storage.all()) saves.push(this.flushNativeEditor(id));
        return this.waitForEditorSaves(saves);
    }
    private locateEvent(id: string, surface: StickySurfaceKind) {
        if (typeof window.dispatchEvent === "function" && typeof CustomEvent === "function") window.dispatchEvent(new CustomEvent("sticky-note-locate", { detail: { id, surface } }));
    }
    private editorPositionEvent(id: string, surface: StickySurfaceKind, position: StickyEditorPosition) {
        window.dispatchEvent(new CustomEvent("sticky-note-editor-position", { detail: { id, surface, position } }));
    }
    async locate(id: string, kind: StickySurfaceKind): Promise<void> {
        if (!isBlockId(id) || this.disposed) return;
        const routed = this.routeSurface(id, kind, "locate"); if (routed) return routed;
        if (kind === "in-app") {
            const panel = this.panels?.surface?.(id);
            if (panel && panel.state !== "closed" && this.panels?.locate) {
                this.panels.locate(id);
                this.focusCurrentWindow();
            } else {
                await this.openPanel(id);
                this.panels?.locate?.(id);
            }
            return;
        }
        if (!this.native) return;
        const existing = this.readyWindow(id);
        const previous = existing ?? this.windowFor(id);
        if (existing) this.reveal(id, existing);
        else await this.open(id);
        const registration = this.registration(id), win = this.windowFor(id);
        if (registration.phase === "ready" && win) {
            if (win !== previous) this.reveal(id, win);
            this.channel?.postMessage({ type: "locate-surface", id, surface: "desktop", token: registration.token });
        }
    }
    async dockSurface(id: string, kind: StickySurfaceKind): Promise<void> {
        if (!isBlockId(id) || this.disposed) return;
        const { token } = this.registration(id);
        const routed = this.routeSurface(id, kind, "dock", { token }); if (routed) return routed;
        if (kind === "in-app") { this.panels?.dock?.(id); return; }
        const win = this.readyWindow(id);
        if (win && token) await this.dockNative(id, token, win);
    }
    closeSurface(id: string, kind: StickySurfaceKind): void | Promise<void> {
        if (!isBlockId(id) || this.disposed) return;
        const routed = this.routeSurface(id, kind, "close"); if (routed) return routed;
        const token = kind === "desktop" ? this.registration(id).token : undefined;
        const close = () => {
            if (this.disposed) return;
            if (kind === "desktop") { if (this.native && this.registration(id).token === token) this.closeNative(id); }
            else this.closePanel(id);
        };
        const pending = kind === "desktop" ? this.flushNativeEditor(id) : this.flushLocalEditors(id, kind);
        if (pending) return pending.then(close);
        close();
    }
    async switchSurface(id: string, from: StickySurfaceKind, position?: StickyEditorPosition): Promise<void> {
        if (!isBlockId(id) || !this.native || this.disposed || this.quitting) return;
        if (getFrontend() === "desktop-window") {
            const { token } = this.registration(id);
            if (from !== "desktop" || !this.managesCurrent(id, token)) return;
            const routed = this.routeSurface(id, from, "switch", { token, ...(position ? { position } : {}) });
            if (!routed) throw new Error(t("sticky.windowOpenFailed"));
            return routed;
        }
        const pending = this.switches.get(id);
        if (pending) return pending;
        const switching = this.moveSurface(id, from, position).finally(() => { this.switches.delete(id); });
        this.switches.set(id, switching);
        return switching;
    }
    private async moveSurface(id: string, from: StickySurfaceKind, position?: StickyEditorPosition) {
        const panels = this.panels;
        const panelOpen = () => {
            const panel = panels?.surface?.(id);
            return Boolean(panel && panel.state !== "closed");
        };
        if (from === "desktop") {
            const { token } = this.registration(id);
            if (!this.readyWindow(id)) return;
            if (panelOpen()) {
                this.openPanelView(id);
                this.focusCurrentWindow();
            } else await this.openPanel(id);
            if (position) await tick();
            if (this.disposed || this.quitting) return;
            if (panels?.surface?.(id).state !== "visible") throw new Error(t("sticky.windowOpenFailed"));
            if (position) this.editorPositionEvent(id, "in-app", position);
            const current = this.registration(id);
            if (current.token === token && current.phase === "ready") this.closeNative(id);
            return;
        }
        if (!panelOpen()) return;
        let sourceClosed = false;
        const stop = panels?.subscribe?.(() => { if (!panelOpen()) sourceClosed = true; });
        try {
            const existing = this.readyWindow(id);
            if (!existing) await this.openNative(id, false);
            if (this.disposed || this.quitting) return;
            const win = this.readyWindow(id);
            if (!win) throw new Error(t("sticky.windowOpenFailed"));
            if (existing || !win.isFocused() || !win.isVisible() || win.isMinimized()) this.reveal(id, win);
            if (!win.isVisible() || win.isMinimized()) throw new Error(t("sticky.windowOpenFailed"));
            if (position) {
                this.channel?.postMessage({ type: "restore-editor-position", id, token: this.registration(id).token, position });
            }
            if (!sourceClosed && this.panels === panels) this.closePanel(id);
        } finally {
            stop?.();
        }
    }
    changed(documents?: ReadonlySet<string>) {
        if (!this.disposed) this.channel?.postMessage(documents ? { type: "documents-changed", ids: [...documents] } : "changed");
    }
    get mobile(): boolean {
        const frontend = getFrontend();
        return frontend === "mobile" || frontend === "browser-mobile";
    }
    async openDocument(id: string, modifiers?: DocumentOpenModifiers) {
        if (!isBlockId(id) || this.disposed) return;
        if (this.mobile) {
            // 首页卡片以及从首页进入的便签库都可能挡在原生编辑器上方。
            for (const dialog of [...(window.siyuan?.dialogs ?? [])].reverse()) {
                if (!dialog.element.dataset.dialogClosing && (dialog.element.querySelector(".sn-mobile-page")
                    || dialog.element.classList.contains("home-mobile-sheet"))) dialog.destroy();
            }
            await openMobileFileById(this.app, id);
            return;
        }
        const interaction = readDocumentOpenModifiers(modifiers);
        if (this.native && getFrontend() === "desktop-window" && this.channel) {
            this.channel.postMessage({ type: "open-document", id, ...(interaction ? { modifiers: interaction } : {}) }); return;
        }
        const options = { app: this.app, doc: { id }, forceCurrentWindow: true, ...resolveDocumentOpenOptions(interaction) };
        await openTab(options);
        if (!options.keepCursor) this.focusCurrentWindow();
    }
    state(id: string) { return this.storage.read(id, this.settings.get().stickyAlwaysOnTop); }
    async openInApp(id: string, modifiers?: DocumentOpenModifiers): Promise<void> {
        await this.openDocument(id, modifiers);
    }
    async openPanel(id: string): Promise<void> {
        if (!isBlockId(id) || this.disposed) return;
        if (this.native && getFrontend() === "desktop-window" && this.channel) {
            this.channel.postMessage({ type: "open-sticky-panel", id }); return;
        }
        const note = await this.service.readFloating(id);
        if (this.disposed || isArchivedSticky(note)) return;
        this.windowDocuments.set(id, note);
        this.openPanelView(id);
        this.focusCurrentWindow();
    }
    private openPanelView(id: string, options?: StickyPanelOpenOptions) {
        if (!this.panels) throw new Error(t("sticky.windowOpenFailed"));
        if (options) this.panels.open(id, options);
        else this.panels.open(id);
    }
    private backgroundPanelOptions(id: string, restoring: boolean): StickyPanelOpenOptions {
        return restoring && this.storage.readPanelDock(id) ? { focus: false, deferDockedEditor: true } : { focus: false };
    }
    private closePanel(id: string) {
        const cancelled = this.panelRestores.delete(id);
        this.panels?.close(id);
        if (cancelled) this.savePanelSession();
    }
    focusCurrentWindow() {
        const win = this.native?.getCurrentWindow();
        if (!win || win.isDestroyed()) return;
        if (win.isMinimized()) win.restore();
        win.show(); win.focus();
    }
    private readyWindow(id: string) {
        const { token, phase } = this.registration(id);
        if (!token || phase !== "ready") return;
        const win = this.windowFor(id);
        if (win) {
            this.observeNative(id, token, win);
            this.restoreDesktopDock(id, win);
        }
        return win;
    }
    private registration(id: string): Registration {
        try {
            const value: unknown = JSON.parse(localStorage.getItem(this.runtimePrefix + id) ?? "{}");
            if (!value || typeof value !== "object" || Array.isArray(value)) return {};
            const raw = value as Record<string, unknown>;
            return {
                token: typeof raw.token === "string" && raw.token ? raw.token : undefined,
                windowId: typeof raw.windowId === "number" && Number.isInteger(raw.windowId) ? raw.windowId : undefined,
                phase: ["opening", "ready", "closing", "released"].includes(raw.phase as string) ? raw.phase as Registration["phase"] : undefined,
                preserve: raw.preserve === true,
                expiresAt: typeof raw.expiresAt === "number" && Number.isFinite(raw.expiresAt) ? raw.expiresAt : undefined,
                docked: raw.docked === true,
                editorDeferred: raw.editorDeferred === true,
                editorRegistered: raw.editorRegistered === true,
            };
        } catch { return {}; }
    }
    private saveRegistration(id: string, value: Registration) {
        localStorage.setItem(this.runtimePrefix + id, JSON.stringify(value));
        this.notify();
    }
    editorActivation(id: string, token?: string): Readable<boolean> | undefined {
        const initial = this.registration(id);
        if (!token || initial.token !== token || !initial.editorDeferred) return;
        return readable(false, (set) => {
            const update = () => {
                const state = this.registration(id);
                if (state.token !== token || state.phase !== "ready" || state.editorDeferred) return;
                this.listeners.delete(update);
                set(true);
            };
            this.listeners.add(update);
            update();
            return () => { this.listeners.delete(update); };
        });
    }
    private activateDesktopEditor(id: string, token?: string): boolean {
        const state = this.registration(id);
        if (!token || state.token !== token || state.phase !== "ready" || !state.editorDeferred) return false;
        this.saveRegistration(id, { ...state, editorDeferred: false });
        return true;
    }
    private owns(id: string, token: string) { return this.registration(id).token === token; }
    private forget(id: string, token: string) { if (this.owns(id, token)) { localStorage.removeItem(this.runtimePrefix + id); this.notify(); } }
    private windowFor(id: string): NativeWindow | undefined {
        const value = this.registration(id);
        if (!value.token || value.phase === "released") return;
        try {
            const win = Number.isInteger(value.windowId) ? this.native?.BrowserWindow.fromId(value.windowId!) : undefined;
            if (win && !win.isDestroyed() && matchesWindowRequest(win, location.origin, this.plugin.name, { id, token: value.token })) return win;
            return this.native?.BrowserWindow.getAllWindows().find((candidate) => !candidate.isDestroyed()
                && matchesWindowRequest(candidate, location.origin, this.plugin.name, { id, token: value.token! }));
        } catch { return; }
    }
    private get ownsDesktopDocks() {
        return !this.disposed && !this.quitting && this.native && getFrontend() === "desktop" && nativeDockAvailable(this.native);
    }
    private dockAppearance(id: string, win: NativeWindow): DockAppearance {
        const appearance = this.dockAppearances.get(id);
        return {
            companion: appearance?.companion === undefined ? this.windowDocuments.get(id)?.companion : appearance.companion,
            title: appearance?.title || this.windowDocuments.get(id)?.title,
            icon: appearance?.icon ?? this.windowDocuments.get(id)?.icon,
            color: appearance?.color ?? win.getBackgroundColor?.(),
        };
    }
    private updateDockAppearance(id: string, patch: DockAppearance) {
        this.dockAppearances.set(id, { ...this.dockAppearances.get(id), ...patch });
        if (patch.color && this.nativeBorder && this.registration(id).phase === "ready") {
            const win = this.windowFor(id);
            if (win) this.nativeBorder.setColor(win, patch.color);
        }
        const dock = this.desktopDocks.get(id);
        if (dock) {
            dock.snapshot = undefined;
            dock.snapshotRequest = undefined;
            if (dock.ready) this.refreshDockTab(id, dock);
        }
    }
    private sendDockAppearance(id: string, patch: DockAppearance) {
        if (!this.native || !isBlockId(id)) return;
        if (!nativeDockAvailable(this.native) && !(patch.color && this.native.process.platform === "win32")) return;
        if (getFrontend() === "desktop-window") {
            const { token } = this.registration(id);
            if (token && this.managesCurrent(id, token)) this.channel?.postMessage({ type: "dock-appearance", id, token, ...patch });
        } else if (getFrontend() === "desktop") this.updateDockAppearance(id, patch);
    }
    private refreshDockTab(id: string, dock: DesktopDock) {
        void renderNativeDockTab(dock.tab, dock.layout, this.dockAppearance(id, dock.win), false, dock.lowPose)
            .catch((error) => {
                if (this.desktopDocks.get(id) === dock) console.error("[syplugin-peek-sticky-notes] update dock tab failed", error);
            });
    }
    private cacheDesktopDockSnapshot(id: string, dock: DesktopDock, firstReveal = false) {
        if (dock.snapshotRequest || dock.dropSnapshot || dock.suppressed || dock.win.isDestroyed() || !dock.win.isVisible()) return;
        const capture = () => nativeDockSnapshot(dock.win, this.dockTimers);
        const request = firstReveal ? prepareRestoredDockFrame(dock.win, this.dockTimers).then((ready) => {
            if (ready && this.desktopDocks.get(id) === dock && !dock.suppressed && !dock.win.isDestroyed() && dock.win.isVisible()) return capture();
        }) : capture();
        dock.snapshotRequest = request;
        void request.then((snapshot) => {
            if (this.desktopDocks.get(id) !== dock || dock.snapshotRequest !== request) return;
            dock.snapshotRequest = undefined;
            if (snapshot) dock.snapshot = snapshot;
        });
    }
    private createDockMotionLayer(layout: DockTab, canvas: Bounds): DesktopDockMotionLayer | undefined {
        let overlay: NativeDockWindow | undefined;
        try {
            overlay = createNativeDockTab(this.native!, { ...layout, bounds: canvas }, t("sticky.label"));
            if (!overlay?.showInactive || !overlay.setIgnoreMouseEvents) { overlay?.destroy(); return; }
            overlay.setIgnoreMouseEvents(true);
            setWindowPinned(overlay, true, this.native!.process.platform);
            const ready = loadNativeDockTab(overlay).then(() => {
                if (overlay.isDestroyed()) return;
                overlay.showInactive?.();
                layer.mappedAt = Date.now();
            });
            const layer: DesktopDockMotionLayer = { window: overlay, ready, busy: false, presented: false };
            this.dockMotionLayers.add(layer);
            overlay.on("closed", () => this.dockMotionLayers.delete(layer));
            void layer.ready.catch((error) => {
                if (this.dockMotionLayers.has(layer)) this.destroyDockMotionLayer(layer);
                console.error("[syplugin-peek-sticky-notes] load dock motion window failed", error);
            });
            return layer;
        } catch (error) {
            if (overlay && !overlay.isDestroyed()) overlay.destroy();
            console.error("[syplugin-peek-sticky-notes] create dock motion window failed", error);
        }
    }
    private clearDockDropPreview(dock: DesktopDock) {
        if (!dock.dropSnapshot) return;
        dock.dropSnapshot = undefined;
        if (!dock.win.isDestroyed()) clearNativeDockPreview(dock.win);
    }
    private destroyDockMotionLayer(layer: DesktopDockMotionLayer) {
        this.dockMotionLayers.delete(layer);
        if (!layer.window.isDestroyed()) layer.window.destroy();
    }
    private releaseDockMotionLayer(layer: DesktopDockMotionLayer, reuse: boolean) {
        if (!this.dockMotionLayers.has(layer)) return;
        if (!reuse || [...this.dockMotionLayers].some((other) => !other.busy)) {
            this.destroyDockMotionLayer(layer);
            return;
        }
        // Keep the cleared host mapped so Windows won't fade it in on the next motion.
        const discard = () => this.destroyDockMotionLayer(layer);
        const timeout = this.dockTimers.setTimeout(discard, DESKTOP_DOCK_PAINT_TIMEOUT);
        void clearNativeDockMotion(layer.window).then(() => {
            if (!this.dockMotionLayers.has(layer)) return;
            if ([...this.dockMotionLayers].some((other) => !other.busy)) { discard(); return; }
            layer.busy = false;
        }).catch(discard).finally(() => this.dockTimers.clearTimeout(timeout));
    }
    private restoreDesktopDock(id: string, win: NativeWindow) {
        if (this.desktopDocks.has(id)) return;
        const { dock, pinned } = this.state(id);
        if (this.ownsDesktopDocks && dock) {
            if (!pinned && this.addDesktopDock(id, win, dock, { restoring: true })) return;
            this.storage.write(id, { dock: undefined });
        }
        // A saved edge can disappear after a display change. Fall back to a usable floating note.
        if (this.activateDesktopEditor(id, this.registration(id).token) && !win.isVisible()) {
            if (win.showInactive) win.showInactive();
            else win.show();
        }
    }
    private expandedDockBounds(id: string, layout: DockTab) {
        const saved = this.state(id).normalBounds;
        return expandDockTab(layout, saved ?? DEFAULT_STICKY_NOTE_SIZE, saved);
    }
    private dockStillManaged(id: string, token: string, win: NativeWindow) {
        const registration = this.registration(id);
        return !this.disposed && !this.quitting && registration.phase === "ready" && registration.token === token
            && registration.windowId === win.id && !win.isDestroyed();
    }
    private async dockNative(id: string, token: string, win: NativeWindow) {
        if (!this.dockSupported || !this.dockStillManaged(id, token, win)) return;
        let created: Promise<boolean> | undefined;
        const current = this.desktopDocks.get(id);
        if (current) {
            current.waitForLeave = true;
            this.collapseDesktopDock(id, current);
            if (current.ready) {
                if (this.state(id).pinned) this.storage.write(id, { pinned: false });
                return;
            }
            created = current.creating;
        } else {
            const bounds = readNormalBounds(win) ?? this.state(id).normalBounds ?? win.getNormalBounds();
            const currentBounds = win.isMinimized() ? bounds : win.getBounds();
            const displays = desktopDockDisplays(this.native!);
            const display = displays.reduce<(typeof displays)[number] | undefined>((best, candidate) =>
                !best || boundsOverlap(candidate.bounds, currentBounds) > boundsOverlap(best.bounds, currentBounds) ? candidate : best, undefined);
            const position = display && findNearestDockPosition(bounds, getDockSegments(displays), display.id,
                [...this.desktopDocks.values()].map(({ layout }) => layout.bounds));
            if (position) created = this.addDesktopDock(id, win, position, { animateFrom: currentBounds, unpin: true });
        }
        if (await created) return;
        if (!this.dockStillManaged(id, token, win)) return;
        throw new Error(t("sticky.dock.unavailable"));
    }
    private addDesktopDock(id: string, win: NativeWindow, position: DockPosition,
        { animateFrom, dropped = false, restoring = false, unpin = false }:
            { animateFrom?: Bounds; dropped?: boolean; restoring?: boolean; unpin?: boolean } = {}) {
        const { token } = this.registration(id);
        if (!token || !this.dockStillManaged(id, token, win) || !this.ownsDesktopDocks || !win.showInactive || this.desktopDocks.has(id)
            || !unpin && this.state(id).pinned) return;
        const segments = getDockSegments(desktopDockDisplays(this.native!));
        let layout = placeDockTab(position, segments, [...this.desktopDocks.values()].map(({ layout }) => layout.bounds));
        if (!layout) return;
        let tab: NativeDockWindow | undefined;
        try {
            tab = createNativeDockTab(this.native!, layout, this.dockAppearance(id, win).title ?? t("sticky.manager"));
            if (!tab?.showInactive || !tab.setIgnoreMouseEvents) { tab?.destroy(); return; }
            tab.setIgnoreMouseEvents(true);
            layout = alignNativeDockTab(tab, layout);
            setWindowPinned(tab, true, this.native!.process.platform);
        } catch (error) {
            if (tab && !tab.isDestroyed()) tab.destroy();
            console.error("[syplugin-peek-sticky-notes] create dock tab failed", error);
            return;
        }
        const dock: DesktopDock = { lowPose: randomLowPose(), win, tab, token, position, layout, ready: false, tabVisible: false,
            suppressed: !this.dockMayShow(layout.displayId), mode: "collapsed", waitForLeave: true, firstReveal: restoring };
        this.desktopDocks.set(id, dock);
        if (dropped) {
            this.prepareDockDrop(id, dock);
        }
        const isCurrent = () => this.desktopDocks.get(id) === dock && this.dockStillManaged(id, token, win);
        const clicked = () => {
            if (!isCurrent() || !dock.ready || !dock.tabVisible || !this.dockMayShow(dock.layout.displayId)) return;
            if (dock.motion?.presenting) dock.motion.cancel();
            if (dock.motion) {
                if (dock.mode === "peek") {
                    this.setDockMode(id, dock, "active");
                    dock.focusOnOpen = true;
                }
                return;
            }
            this.expandDesktopDock(id, dock, true);
        };
        const beforeInput = (event: unknown, input: unknown) => {
            const key = input as { type?: string; key?: string; isAutoRepeat?: boolean } | undefined;
            if (key?.type !== "keyDown" || key.isAutoRepeat || key.key !== "Enter" && key.key !== " ") return;
            (event as { preventDefault?(): void } | undefined)?.preventDefault?.();
            clicked();
        };
        // 新版宿主区分鼠标点击和窗口聚焦，旧版用原生聚焦事件作为点击入口。
        const [major, minor] = (this.native!.process.versions?.electron ?? "").split(".").map(Number);
        if (tab.webContents.on && (major >= 37 || major === 36 && minor >= 5)) {
            tab.webContents.on("before-mouse-event", (_event, input) => {
                const mouse = input as { type?: string; button?: string } | undefined;
                if (mouse?.type === "mouseUp" && mouse.button === "left") clicked();
            });
        } else tab.on("focus", clicked);
        tab.webContents.on?.("before-input-event", beforeInput);
        tab.on("closed", () => {
            if (this.desktopDocks.get(id) === dock) this.removeDesktopDock(id, dock, isCurrent(), isCurrent());
        });
        dock.creating = (async () => {
            const full = animateFrom ?? this.expandedDockBounds(id, layout);
            const editorDeferred = this.registration(id).editorDeferred;
            let firstFrame: Promise<boolean> | undefined;
            if (restoring) {
                this.showCollapsedDock(id, dock);
                if (!win.isMinimized() && !win.isMaximized() && !win.isFullScreen()) {
                    win.setBounds(full);
                    if (!dock.suppressed && !editorDeferred) firstFrame = prepareRestoredDockFrame(win, this.dockTimers);
                }
            } else if (dock.suppressed) this.showCollapsedDock(id, dock);
            else this.cacheDesktopDockSnapshot(id, dock);
            if (!editorDeferred && !this.dockMotionLayers.size && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
                this.createDockMotionLayer(layout, nativeDockMotionCanvas(full, layout.bounds, layout.workArea));
            }
            await loadNativeDockTab(tab);
            if (!isCurrent()) return false;
            if (this.dockMayShow(dock.layout.displayId)) tab.showInactive?.();
            await renderNativeDockTab(tab, dock.layout, this.dockAppearance(id, win), false, dock.lowPose);
            await firstFrame;
            if (!isCurrent()) return false;
            if (!unpin && this.state(id).pinned) {
                this.detachPinnedDock(id);
                return false;
            }
            if (unpin && this.state(id).pinned) {
                setWindowPinned(win, false, this.native!.process.platform);
                if (win.isAlwaysOnTop()) throw new Error(t("sticky.pinFailed"));
            }
            dock.ready = true;
            if (dock.mode === "collapsed" || dock.suppressed) this.collapseDesktopDock(id, dock, animateFrom);
            else this.expandDesktopDock(id, dock, dock.mode === "active");
            this.storage.write(id, { dock: position, ...(unpin ? { pinned: false } : {}) });
            this.notify();
            return true;
        })().catch((error) => {
            if (this.desktopDocks.get(id) === dock) {
                console.error("[syplugin-peek-sticky-notes] load dock tab failed", error);
                const managed = isCurrent();
                this.removeDesktopDock(id, dock, managed, managed);
            }
            return false;
        }).finally(() => {
            dock.creating = undefined;
            if (this.desktopDocks.get(id) === dock && !isCurrent()) this.removeDesktopDock(id, dock, false, false);
        });
        return dock.creating;
    }
    private prepareDockDrop(id: string, dock: DesktopDock) {
        dock.dropSnapshot = dock.suppressed ? Promise.resolve(undefined)
            : nativeDockDropSnapshot(dock.win, dock.layout.side, this.dockAppearance(id, dock.win), this.dockTimers).catch(() => undefined);
    }
    private setDockMode(id: string, dock: DesktopDock, mode: DesktopDock["mode"]) {
        dock.mode = mode;
        if (!dock.ready || !this.dockStillManaged(id, dock.token, dock.win)) return;
        const registration = this.registration(id), docked = mode !== "active";
        if (registration.docked !== docked) this.saveRegistration(id, { ...registration, docked });
    }
    private removeDesktopDock(id: string, dock: DesktopDock, restoreFloating = false, forgetPosition = true) {
        if (this.desktopDocks.get(id) !== dock) return;
        this.desktopDocks.delete(id);
        dock.motion?.cancel();
        this.clearDockDropPreview(dock);
        if (!dock.tab.isDestroyed()) dock.tab.destroy();
        if (!this.desktopDocks.size) {
            for (const layer of this.dockMotionLayers) this.destroyDockMotionLayer(layer);
        }
        const registration = this.registration(id);
        if (registration.token === dock.token && registration.docked) this.saveRegistration(id, { ...registration, docked: false });
        if (forgetPosition) this.storage.write(id, { dock: undefined });
        if (!dock.win.isDestroyed()) setWindowPinned(dock.win, this.state(id).pinned, this.native!.process.platform);
        if (restoreFloating && this.dockStillManaged(id, dock.token, dock.win)) {
            this.activateDesktopEditor(id, dock.token);
            const bounds = this.initialBounds(id);
            if (!dock.win.isMaximized() && !dock.win.isFullScreen()) dock.win.setBounds(bounds);
            if (dock.win.isMinimized()) dock.win.restore();
            if (!dock.win.isVisible()) dock.win.showInactive?.();
        }
        this.scheduleDockPointer();
    }
    private detachPinnedDock(id: string) {
        const dock = this.desktopDocks.get(id);
        if (!dock || !this.dockStillManaged(id, dock.token, dock.win)) return;
        const { win } = dock;
        const bounds = dock.expandedBounds ?? this.expandedDockBounds(id, dock.layout);
        this.removeDesktopDock(id, dock);
        this.activateDesktopEditor(id, dock.token);
        if (win.isMinimized()) win.restore();
        if (!win.isVisible()) {
            win.setBounds(bounds);
            win.showInactive?.();
        }
        this.record(id, win);
    }
    private setDockTabVisible(dock: DesktopDock, visible: boolean) {
        const { tab } = dock;
        if (dock.tabVisible === visible || tab.isDestroyed()) return;
        dock.tabVisible = visible;
        if (!visible) tab.setIgnoreMouseEvents?.(true);
        return setNativeDockTabVisible(tab, visible).then(() => {
            if (visible && dock.tabVisible && !tab.isDestroyed()) tab.setIgnoreMouseEvents?.(false);
        }).catch((error) => {
            if (!tab.isDestroyed()) console.error("[syplugin-peek-sticky-notes] show or hide dock tab failed", error);
        });
    }
    private showCollapsedDock(id: string, dock: DesktopDock) {
        if (!this.dockStillManaged(id, dock.token, dock.win)) return;
        const visible = dock.ready && this.dockMayShow(dock.layout.displayId);
        const presented = this.setDockTabVisible(dock, visible);
        if (visible) {
            if (!dock.tab.isVisible()) dock.tab.showInactive?.();
        } else if (dock.tab.isVisible()) dock.tab.hide();
        if (dock.win.isVisible()) dock.win.hide();
        this.clearDockDropPreview(dock);
        return presented;
    }
    private runDesktopDockMotion(id: string, dock: DesktopDock, from: Bounds, to: Bounds, expanding: boolean,
        settle: () => void | Promise<unknown>): boolean {
        // Animating an obscured note with an always-on-top overlay would bring it over the active window.
        const sourceInFront = () => expanding || dock.win.isFocused() || dock.win.isAlwaysOnTop();
        if (dock.motion || !this.dockMayShow(dock.layout.displayId) || !sourceInFront()
            || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return false;
        const canvas = nativeDockMotionCanvas(from, to, dock.layout.workArea);
        if (canvas.width <= 0 || canvas.height <= 0) return false;
        const layer = [...this.dockMotionLayers].find((candidate) => !candidate.busy) ?? this.createDockMotionLayer(dock.layout, canvas);
        if (!layer) return false;
        const overlay = layer.window;
        const firstWindowsFrame = !layer.presented && this.native?.process.platform === "win32";
        layer.busy = true;
        let presentationTimeout: ReturnType<typeof setTimeout> | undefined;
        const isAnimating = () => this.desktopDocks.get(id) === dock && dock.motion === motion && !motion.presenting
            && this.dockStillManaged(id, dock.token, dock.win) && this.dockMayShow(dock.layout.displayId) && !dock.tab.isDestroyed();
        const release = (reuse: boolean) => {
            if (dock.motion !== motion) return;
            this.dockTimers.clearTimeout(timeout);
            if (presentationTimeout !== undefined) this.dockTimers.clearTimeout(presentationTimeout);
            dock.motion = undefined;
            this.releaseDockMotionLayer(layer, reuse);
        };
        const end = (finished: boolean) => {
            if (!isAnimating()) return;
            motion.presenting = true;
            this.dockTimers.clearTimeout(timeout);
            let presented: void | Promise<unknown> = undefined;
            try {
                presented = settle();
            } finally {
                // Leave the final frame visible while the compact tab or editor is presented.
                if (finished && !overlay.isDestroyed() && overlay.isVisible()) {
                    overlay.moveTop();
                    const finishPresentation = () => release(true);
                    presentationTimeout = this.dockTimers.setTimeout(finishPresentation, DESKTOP_DOCK_PAINT_TIMEOUT);
                    void Promise.resolve(presented).then(() => waitForNativeDockPaint(expanding ? dock.win : dock.tab))
                        .then(finishPresentation, finishPresentation);
                } else motion.cancel();
            }
        };
        const fallback = () => end(false);
        let timeout = this.dockTimers.setTimeout(fallback, DESKTOP_DOCK_MOTION_TIMEOUT + (firstWindowsFrame ? WINDOWS_DOCK_FIRST_FRAME_SETTLE_TIME : 0));
        const motion = { presenting: false, cancel: () => release(false) };
        dock.motion = motion;
        void (async () => {
            await layer.ready;
            if (!isAnimating()) return;
            const bounds = overlay.getBounds();
            const resized = bounds.width !== canvas.width || bounds.height !== canvas.height;
            if (resized || bounds.x !== canvas.x || bounds.y !== canvas.y) {
                overlay.setBounds(canvas);
            }
            const readySince = resized ? Date.now() : layer.mappedAt ?? Date.now();
            const remaining = firstWindowsFrame ? WINDOWS_DOCK_FIRST_FRAME_SETTLE_TIME - (Date.now() - readySince) : 0;
            if (remaining > 0) {
                // Let Windows finish showing the new host while it is still transparent.
                await new Promise<void>((resolve) => this.dockTimers.setTimeout(resolve, remaining));
                if (!isAnimating()) return;
            }
            const drop = expanding ? undefined : dock.dropSnapshot;
            const dropSnapshot = await drop;
            if (!expanding && !drop && !dock.snapshot) await dock.snapshotRequest;
            if (!isAnimating()) return;
            if (drop && !dropSnapshot) { fallback(); return; }
            if (!sourceInFront()) { fallback(); return; }
            await prepareNativeDockMotion(overlay, dock.layout, canvas, from, to, expanding, this.dockAppearance(id, dock.win), dropSnapshot ?? dock.snapshot, dock.lowPose);
            if (!isAnimating()) return;
            if (!sourceInFront()) { fallback(); return; }
            overlay.moveTop();
            await revealNativeDockMotion(overlay);
            if (!isAnimating()) return;
            // A newly shown Windows host can submit its first paint before the desktop composites it.
            if (firstWindowsFrame) {
                await waitForNativeDockPaint(overlay);
                if (!isAnimating()) return;
            }
            layer.presented = true;
            this.dockTimers.clearTimeout(timeout);
            timeout = this.dockTimers.setTimeout(fallback, DESKTOP_DOCK_MOTION_TIMEOUT);
            if (expanding) {
                await this.setDockTabVisible(dock, false);
                if (!isAnimating()) return;
            } else {
                if (dock.win.isVisible()) dock.win.hide();
                this.clearDockDropPreview(dock);
            }
            await playNativeDockMotion(overlay);
            end(true);
        })().catch((error) => {
            if (isAnimating()) console.error("[syplugin-peek-sticky-notes] animate dock transition failed", error);
            fallback();
        });
        return true;
    }
    private collapseDesktopDock(id: string, dock: DesktopDock, animateFrom = dock.expandedBounds, animate = true) {
        if (dock.mode === "active") this.cacheDesktopDockSnapshot(id, dock);
        if (dock.mode !== "collapsed") {
            dock.lowPose = randomLowPose();
            if (dock.ready && this.dockAppearance(id, dock.win).companion) this.refreshDockTab(id, dock);
        }
        this.setDockMode(id, dock, "collapsed");
        dock.expandedBounds = undefined;
        dock.focusOnOpen = false;
        dock.leaveSince = undefined;
        dock.blurred = false;
        dock.awaitPointerEntry = false;
        const settle = () => this.showCollapsedDock(id, dock);
        if (!dock.ready || !animate || !animateFrom || !dock.win.isVisible() ||
            !this.runDesktopDockMotion(id, dock, animateFrom, dock.layout.bounds, false, settle)) {
            dock.motion?.cancel();
            settle();
        }
        this.scheduleDockPointer();
    }
    private expandDesktopDock(id: string, dock: DesktopDock, active: boolean, activate = active, animate = true) {
        if (!this.dockStillManaged(id, dock.token, dock.win) || !this.dockMayShow(dock.layout.displayId)) return;
        const folded = dock.mode === "collapsed" || !dock.win.isVisible();
        this.setDockMode(id, dock, active ? "active" : "peek");
        dock.blurred = false;
        if (activate) dock.awaitPointerEntry = true;
        dock.leaveSince = undefined;
        if (!dock.ready) return;
        const bounds = this.expandedDockBounds(id, dock.layout);
        dock.expandedBounds = bounds;
        const settle = () => {
            if (!this.dockStillManaged(id, dock.token, dock.win) || !this.dockMayShow(dock.layout.displayId)) return;
            const firstActivation = this.activateDesktopEditor(id, dock.token);
            if (firstActivation && !this.dockMotionLayers.size && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
                this.createDockMotionLayer(dock.layout, nativeDockMotionCanvas(bounds, dock.layout.bounds, dock.layout.workArea));
            }
            this.clearDockDropPreview(dock);
            const focus = activate || dock.focusOnOpen;
            const minimized = dock.win.isMinimized();
            if (minimized && focus) dock.win.restore();
            if (dock.win.isMaximized()) dock.win.unmaximize();
            const current = dock.win.getBounds();
            if (minimized || current.x !== bounds.x || current.y !== bounds.y || current.width !== bounds.width || current.height !== bounds.height) {
                dock.win.setBounds(bounds);
            }
            if (!dock.win.isAlwaysOnTop()) setWindowPinned(dock.win, true, this.native!.process.platform);
            if (focus) { dock.win.show(); dock.win.focus(); }
            else {
                dock.win.showInactive?.();
                if (dock.win.isMinimized()) {
                    dock.waitForLeave = true;
                    this.collapseDesktopDock(id, dock, undefined, false);
                    return;
                }
                // A native restore can reapply the pre-minimize frame when showing the window.
                if (minimized) dock.win.setBounds(bounds);
                dock.win.moveTop();
            }
            dock.focusOnOpen = false;
            this.setDockTabVisible(dock, false);
            this.refreshDockTab(id, dock);
            this.cacheDesktopDockSnapshot(id, dock, dock.firstReveal);
            dock.firstReveal = false;
        };
        // Reopened docks present their own first frame. Later reveals can reuse its snapshot.
        if (!animate || !folded || dock.firstReveal || !this.runDesktopDockMotion(id, dock, dock.layout.bounds, bounds, true, settle)) {
            dock.motion?.cancel();
            settle();
        }
        this.scheduleDockPointer();
    }
    private relayoutDesktopDocks() {
        if (!this.desktopDocks.size || !this.ownsDesktopDocks) return;
        const segments = getDockSegments(desktopDockDisplays(this.native!));
        const occupied: Bounds[] = [];
        for (const [id, dock] of this.desktopDocks) {
            const layout = placeDockTab(dock.position, segments, occupied);
            if (!layout) { this.removeDesktopDock(id, dock, true); continue; }
            dock.motion?.cancel();
            const previousHeight = dock.layout.bounds.height;
            dock.tab.setBounds(layout.bounds);
            dock.layout = alignNativeDockTab(dock.tab, layout);
            occupied.push(dock.layout.bounds);
            if (!dock.ready || dock.dragging) continue;
            if (dock.layout.bounds.height !== previousHeight) this.refreshDockTab(id, dock);
            if (this.dockMayShow(dock.layout.displayId) && dock.mode !== "collapsed") this.expandDesktopDock(id, dock, dock.mode === "active", false, false);
            else this.showCollapsedDock(id, dock);
        }
    }
    private scheduleDockPointer() {
        const active = !this.disposed && !this.quitting &&
            [...this.desktopDocks.values()].some((dock) => dock.ready && !dock.suppressed);
        if (!active) {
            if (this.dockTimer !== undefined) this.dockTimers.clearTimeout(this.dockTimer);
            this.dockTimer = undefined;
            this.dockPointerScreen = undefined;
            return;
        }
        if (this.dockTimer !== undefined) return;
        this.dockTimer = this.dockTimers.setTimeout(() => {
            this.dockTimer = undefined;
            if (this.disposed || this.quitting) return;
            this.trackDockPointer();
            this.scheduleDockPointer();
        }, DESKTOP_DOCK_POLL_INTERVAL);
    }
    private trackDockPointer() {
        let x: number, y: number;
        try {
            // Accessing @electron/remote's screen export also sends synchronous IPC.
            const screen = this.dockPointerScreen ??= this.native?.screen;
            const point = screen?.getCursorScreenPoint?.();
            if (!point) return;
            ({ x, y } = point);
        } catch {
            this.dockPointerScreen = undefined;
            return;
        }
        const now = Date.now();
        const inside = (bounds: Bounds | undefined, margin = 0) => bounds && x >= bounds.x - margin && x < bounds.x + bounds.width + margin
            && y >= bounds.y - margin && y < bounds.y + bounds.height + margin;
        for (const [id, dock] of this.desktopDocks) {
            if (!dock.ready || !this.dockMayShow(dock.layout.displayId) || dock.dragging) continue;
            const overTab = inside(dock.layout.bounds);
            if (!overTab) dock.waitForLeave = false;
            if (dock.mode !== "collapsed") {
                if (dock.blurred) {
                    dock.waitForLeave = true;
                    this.collapseDesktopDock(id, dock, undefined, false);
                } else if (overTab || inside(dock.expandedBounds, dock.mode === "active" ? DESKTOP_DOCK_RESIZE_MARGIN : 0)) {
                    dock.awaitPointerEntry = false;
                    dock.leaveSince = undefined;
                } else if (dock.awaitPointerEntry || this.observed.get(dock.win.id)?.interacting) {
                    dock.leaveSince = undefined;
                } else {
                    if (dock.leaveSince === undefined) {
                        dock.leaveSince = now;
                        this.cacheDesktopDockSnapshot(id, dock);
                    }
                    if (!dock.motion && now - dock.leaveSince >= DESKTOP_DOCK_LEAVE_DELAY) this.collapseDesktopDock(id, dock);
                }
            } else if (!dock.motion && overTab && !dock.waitForLeave && dock.tabVisible) {
                this.expandDesktopDock(id, dock, false);
            }
        }
    }
    private record(id: string, win: NativeWindow) {
        if (id === "picker") return;
        const dock = this.desktopDocks.get(id);
        if (dock) {
            const previous = dock?.expandedBounds;
            if (dock.mode !== "active" || !previous) return;
            const resized = readNormalBounds(win);
            if (resized && (resized.width !== previous.width || resized.height !== previous.height)) {
                dock.expandedBounds = resized;
                const saved = this.state(id).normalBounds ?? resized;
                const horizontal = dock.position.side === "top" || dock.position.side === "bottom";
                this.storage.write(id, {
                    normalBounds: {
                        x: horizontal && resized.x !== previous.x ? resized.x : saved.x,
                        y: !horizontal && resized.y !== previous.y ? resized.y : saved.y,
                        width: resized.width,
                        height: resized.height,
                    },
                });
            }
            return;
        }
        if (this.dockSupported && this.state(id).dock) return;
        const bounds = readNormalBounds(win);
        if (bounds) this.storage.write(id, { normalBounds: bounds });
    }
    private observeNative(id: string, token: string, win: NativeWindow) {
        const windowId = win.id;
        const existing = this.observed.get(windowId);
        if (existing?.token === token) return;
        existing?.stop();
        const supportsDocking = id !== "picker" && Boolean(this.ownsDesktopDocks) && this.registration(id).phase !== "closing";
        const platform = this.native?.process.platform;
        const border = id === "picker" ? undefined : this.nativeBorder;
        const borderEvents = ["ready-to-show", "show", "focus", "blur", "restore", "unmaximize", "leave-full-screen"];
        let borderTimer: ReturnType<typeof setTimeout> | undefined;
        const applyBorder = () => {
            if (!border || this.disposed || this.quitting) return;
            const registration = this.registration(id);
            if (registration.token !== token || (registration.phase !== "opening" && registration.phase !== "ready")) return;
            try {
                const color = nativeSurfaceColor(this.dockAppearances.get(id)?.color ?? win.getBackgroundColor?.() ?? "");
                if (color) border.setColor(win, color);
            } catch { /* 窗口可能在跨进程调用时已关闭。 */ }
        };
        const refreshBorder = () => {
            // Electron updates its accent color after emitting focus and blur.
            if (borderTimer !== undefined) return;
            borderTimer = setTimeout(() => { borderTimer = undefined; applyBorder(); }, 0);
        };
        let drag: DesktopDrag | undefined;
        let finishMoveTimer: ReturnType<typeof setTimeout> | undefined;
        let previewTimer: ReturnType<typeof setTimeout> | undefined;
        const record = () => {
            if (drag) return;
            const registration = this.registration(id);
            if (registration.token === token && registration.phase === "ready") this.record(id, win);
        };
        const geometryEvents = ["move", "resize", "moved", "resized"];
        const ownsReadyDockWindow = () => id !== "picker" && this.ownsDesktopDocks && this.dockStillManaged(id, token, win);
        const selectTarget = (moving: DesktopDrag, point?: Pick<Bounds, "x" | "y">, refreshSegments = false) => {
            if (refreshSegments || !moving.segments) moving.segments = getDockSegments(desktopDockDisplays(this.native!));
            const { proposed, initial, dock } = moving;
            const segments = moving.segments;
            // An undocked note away from the edges needs no native display lookup.
            if (!dock && !findDesktopDockPosition(proposed, segments, undefined, point, initial)) return;
            const screen = this.native!.screen;
            const display = (point && screen.getDisplayNearestPoint?.(point)) ?? screen.getDisplayMatching?.(proposed);
            const occupied = [...this.desktopDocks.values()].filter((other) => other !== dock).map(({ layout }) => layout.bounds);
            const target = (position: DockPosition | undefined) => {
                if (!position || !this.dockMayShow(position.displayId)) return;
                const layout = placeDockTab(position, segments, occupied);
                if (layout) return { position, layout };
            };
            const original = dock?.position;
            if (original && (display?.id === undefined || display.id === original.displayId)) {
                const sameSide = segments.filter((segment) => segment.side === original.side && segment.displayId === original.displayId);
                const workArea = sameSide[0]?.workArea;
                if (workArea) {
                    // Move the existing anchor by the distance dragged along the edge.
                    const anchorPoint = {
                        x: workArea.x + Math.max(0, Math.min(workArea.width - 1, workArea.width * original.offset + proposed.x - initial.x)),
                        y: workArea.y + Math.max(0, Math.min(workArea.height - 1, workArea.height * original.offset + proposed.y - initial.y)),
                    };
                    const retained = target(findDesktopDockPosition(proposed, sameSide, original.displayId, anchorPoint, initial, DESKTOP_DOCK_DETACH_DISTANCE));
                    if (retained) return retained;
                }
            }
            return target(findDesktopDockPosition(proposed, segments, display?.id, point, initial));
        };
        const clearPreview = () => {
            if (!drag?.preview) return;
            if (!win.isDestroyed()) showNativeDockPreview(win, undefined);
            drag.preview = undefined;
        };
        const beginDrag = (initial: Bounds) => {
            const dock = this.desktopDocks.get(id);
            if (dock) {
                dock.motion?.cancel();
                dock.dragging = true;
                dock.leaveSince = undefined;
            }
            drag = { initial, proposed: initial, dock };
        };
        const stopPreviewTimer = () => {
            if (previewTimer === undefined) return;
            this.dockTimers.clearTimeout(previewTimer);
            previewTimer = undefined;
        };
        const cancelDrag = () => {
            stopPreviewTimer();
            const warmLayer = drag?.warmLayer;
            clearPreview();
            if (drag?.dock) drag.dock.dragging = false;
            drag = undefined;
            if (warmLayer && !warmLayer.busy && !this.desktopDocks.size && this.dockMotionLayers.has(warmLayer)) this.destroyDockMotionLayer(warmLayer);
        };
        const previewDrag = () => {
            const moving = drag;
            if (!moving) return;
            if (this.disposed || this.quitting) { cancelDrag(); return; }
            try {
                // Windows paints the drag. Sample the latest logical bounds without replaying native move notifications.
                if (platform === "win32") moving.proposed = win.getBounds();
                const target = selectTarget(moving, this.native!.screen.getCursorScreenPoint?.());
                const next = target?.position;
                if (next?.side !== moving.preview?.side) showNativeDockPreview(win, next?.side, next ? this.dockAppearance(id, win) : undefined);
                if (target && !moving.preview && !this.dockMotionLayers.size && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
                    const { layout } = target;
                    moving.warmLayer = this.createDockMotionLayer(layout, nativeDockMotionCanvas(moving.proposed, layout.bounds, layout.workArea));
                }
                moving.preview = next;
            } catch (error) {
                clearPreview();
                console.error("[syplugin-peek-sticky-notes] preview dock during move failed", error);
            }
        };
        const willMove = (_event: unknown, proposed: unknown) => {
            const moved = proposed as Bounds | undefined;
            if (!moved || !Number.isFinite(moved.x) || !Number.isFinite(moved.y)) return;
            try {
                if (!drag) {
                    if (!ownsReadyDockWindow() || win.isFullScreen() || win.isMinimized() || !win.isVisible()) return;
                    // The remote callback can arrive after Windows has already applied the first position.
                    const saved = this.desktopDocks.get(id)?.expandedBounds ?? this.state(id).normalBounds;
                    const initial = platform === "win32" ? saved ?? win.getBounds() : readNormalBounds(win) ?? saved ?? win.getBounds();
                    if (moved.x === initial.x && moved.y === initial.y) return;
                    beginDrag(initial);
                }
                if (!drag) return;
                if (platform === "win32") {
                    previewTimer ??= this.dockTimers.setTimeout(() => {
                        previewTimer = undefined;
                        previewDrag();
                    }, WINDOWS_DOCK_PREVIEW_INTERVAL);
                } else {
                    drag.proposed = { ...drag.initial, x: moved.x, y: moved.y };
                    previewDrag();
                }
            } catch (error) {
                clearPreview();
                console.error("[syplugin-peek-sticky-notes] preview dock during move failed", error);
            }
        };
        const finishMove = () => {
            stopPreviewTimer();
            const moved = drag;
            if (!moved || !ownsReadyDockWindow() || win.isMinimized() || win.isFullScreen() || !win.isVisible()) { cancelDrag(); return; }
            const dock = moved.dock && this.desktopDocks.get(id) === moved.dock ? moved.dock : undefined;
            try {
                const arrangedByWindows = platform === "win32" && (win.isMaximized() || win.isSnapped?.());
                if (platform === "win32" && !arrangedByWindows) {
                    moved.proposed = win.getBounds();
                    if (moved.proposed.x === moved.initial.x && moved.proposed.y === moved.initial.y) {
                        // Escape ends the native move loop after restoring the starting position.
                        cancelDrag();
                        record();
                        return;
                    }
                }
                const target = arrangedByWindows ? undefined : selectTarget(moved, this.native!.screen.getCursorScreenPoint?.(), true);
                if (target) {
                    this.storage.write(id, { normalBounds: moved.proposed });
                    if (dock) {
                        dock.tab.setBounds(target.layout.bounds);
                        dock.layout = alignNativeDockTab(dock.tab, target.layout);
                        dock.position = target.position;
                        dock.suppressed = false;
                        dock.dragging = false;
                        dock.waitForLeave = true;
                        this.storage.write(id, { dock: dock.position });
                        this.prepareDockDrop(id, dock);
                        drag = undefined;
                        this.refreshDockTab(id, dock);
                        this.collapseDesktopDock(id, dock, win.getBounds());
                        return;
                    }
                    if (this.addDesktopDock(id, win, target.position, {
                        animateFrom: win.getBounds(), dropped: true, unpin: this.state(id).pinned,
                    })) { drag = undefined; return; }
                }
            } catch (error) { console.error("[syplugin-peek-sticky-notes] dock moved window failed", error); }
            cancelDrag();
            if (dock) this.removeDesktopDock(id, dock);
            record();
        };
        const moved = () => {
            if (!drag) return;
            if (platform === "darwin") {
                // macOS 上 moved 与 move 同步，等拖动事件稳定后再吸附。
                clearTimeout(finishMoveTimer);
                finishMoveTimer = setTimeout(finishMove, 180);
            } else finishMove();
        };
        let closeRequested = false;
        const closing = () => {
            closeRequested = true; cancelDrag(); record();
            const dock = this.desktopDocks.get(id);
            if (dock) this.removeDesktopDock(id, dock, false, false);
        };
        const visibility = () => {
            if (drag && (!win.isVisible() || win.isMinimized())) { cancelDrag(); record(); }
            if (!this.desktopDocks.has(id)) this.notify();
        };
        const stateEvents = ["hide", "minimize", "restore", "maximize", "unmaximize", "enter-full-screen", "leave-full-screen"];
        const shown = () => {
            if (this.owns(id, token) && this.registration(id).phase !== "released" && id !== "picker") {
                const dock = this.desktopDocks.get(id);
                if (dock) {
                    if (dock.suppressed || (dock.ready || dock.firstReveal) && dock.mode === "collapsed") win.hide();
                    return;
                }
                if (this.registration(id).editorDeferred && win.isVisible()) win.hide();
            }
            this.notify();
        };
        const focus = () => {
            if (!this.owns(id, token) || id === "picker" || this.registration(id).phase === "released") return;
            const dock = this.desktopDocks.get(id);
            if (dock?.suppressed) return;
            if (dock) dock.blurred = false;
            if (dock?.mode === "peek") {
                this.setDockMode(id, dock, "active");
                this.refreshDockTab(id, dock);
            }
            this.storage.write(id, { lastFocused: Date.now() });
        };
        const blur = () => {
            const dock = this.desktopDocks.get(id);
            if (!dock || dock.mode !== "active" || dock.suppressed || !ownsReadyDockWindow()) return;
            dock.waitForLeave = true;
            if (dock.dragging) dock.blurred = true;
            else this.collapseDesktopDock(id, dock, undefined, false);
        };
        const exitDockForWindowMode = () => {
            if (drag) cancelDrag();
            const dock = this.desktopDocks.get(id);
            if (dock?.ready) {
                this.removeDesktopDock(id, dock);
                this.activateDesktopEditor(id, token);
            }
        };
        const pinChanged = () => {
            if (this.owns(id, token) && id !== "picker" && this.registration(id).phase !== "released" && !win.isDestroyed()) {
                const dock = this.desktopDocks.get(id);
                if (dock) {
                    if (dock.ready && dock.mode !== "collapsed" && !win.isAlwaysOnTop()) setWindowPinned(win, true, this.native!.process.platform);
                    return;
                }
                this.storage.write(id, { pinned: win.isAlwaysOnTop() });
            }
        };
        const stop = () => {
            clearTimeout(finishMoveTimer);
            clearTimeout(borderTimer);
            cancelDrag();
            const dock = this.desktopDocks.get(id);
            if (dock?.win.id === windowId) this.removeDesktopDock(id, dock, false, false);
            if (!win.isDestroyed()) {
                win.removeListener("close", closing); win.removeListener("closed", closed);
                for (const event of geometryEvents) win.removeListener(event, record);
                win.removeListener("will-move", willMove); win.removeListener("moved", moved);
                win.removeListener("maximize", exitDockForWindowMode); win.removeListener("enter-full-screen", exitDockForWindowMode);
                win.removeListener("blur", blur);
                win.removeListener("show", shown); win.removeListener("focus", focus);
                win.removeListener("always-on-top-changed", pinChanged);
                for (const event of stateEvents) win.removeListener(event, visibility);
                if (border) {
                    for (const event of borderEvents) win.removeListener(event, refreshBorder);
                    const registration = this.registration(id);
                    if (registration.token === token && registration.phase === "released") border.restore(win);
                }
            }
            if (this.observed.get(windowId)?.token === token) {
                this.observed.delete(windowId);
                if (supportsDocking) this.syncFullscreenProbe();
            }
        };
        const closed = () => {
            if (this.owns(id, token)) {
                this.dockAppearances.delete(id);
                const value = this.registration(id);
                // 思源退出工作空间时会直接 destroy 子窗口，只有处理过 close 请求才视为手动关闭。
                if (id !== "picker" && closeRequested && !value.preserve && !this.quitting && value.phase !== "released") {
                    this.storage.write(id, { open: false });
                }
                this.forget(id, token);
            }
            stop();
        };
        this.observed.set(windowId, { token, supportsDocking, interacting: false, stop, clearSuppressedPreview: () => {
            if (drag?.preview && !this.dockMayShow(drag.preview.displayId)) clearPreview();
        } });
        // 未初始化的子窗口可能在思源的 close 监听器中立即销毁。
        if (win.prependListener) win.prependListener("close", closing);
        else win.on("close", closing);
        win.on("closed", closed);
        for (const event of geometryEvents) win.on(event, record);
        if (supportsDocking) {
            win.on("will-move", willMove); win.on("moved", moved);
            win.on("maximize", exitDockForWindowMode); win.on("enter-full-screen", exitDockForWindowMode);
            win.on("blur", blur);
        }
        win.on("show", shown); win.on("focus", focus);
        win.on("always-on-top-changed", pinChanged);
        for (const event of stateEvents) win.on(event, visibility);
        if (border) {
            for (const event of borderEvents) win.on(event, refreshBorder);
            applyBorder();
        }
        if (supportsDocking) this.syncFullscreenProbe();
        shown();
    }
    private stopNativeObservers() {
        for (const { stop } of this.observed.values()) stop();
    }
    private initialBounds(id: string) {
        const native = this.native!, screen = native.screen;
        const displays = screen.getAllDisplays().map((d) => d.workArea);
        const saved = this.state(id).normalBounds;
        if (saved) return visibleBounds(saved, displays);
        const host = native.getCurrentWindow();
        const normal = readNormalBounds(host);
        // 最大化时仍用主窗口所在的显示器，避免跨 DPI 创建便签。
        const hostBounds = normal ?? (host.isMinimized() ? host.getNormalBounds() : host.getBounds());
        const workArea = screen.getDisplayMatching?.(hostBounds)?.workArea;
        const initial = normal ?? workArea ?? hostBounds;
        const size = id === "picker" ? { width: 480, height: 600 } : DEFAULT_STICKY_NOTE_SIZE;
        return visibleBounds({ x: initial.x + 40, y: initial.y + 40, ...size }, workArea ? [workArea] : displays);
    }
    private prepareNative(id: string, win: NativeWindow, bounds: Bounds) {
        win.setMinimumSize(280, 220);
        if (!win.isMaximized() && !win.isFullScreen()) win.setBounds(bounds);
        setWindowPinned(win, id === "picker" || this.state(id).pinned, this.native!.process.platform);
    }
    private finishNativeOpening(id: string, win: NativeWindow, bounds: Bounds) {
        if (id === "picker") return;
        const current = readNormalBounds(win);
        if (!current) return;
        // 宿主启动时可能按自己的最小尺寸调整窗口。便签就绪后校正尺寸再保存。
        if (current.width !== bounds.width || current.height !== bounds.height) win.setBounds(bounds);
        this.record(id, win);
    }
    private markClosing(id: string, preserve: boolean) {
        const value = this.registration(id);
        if (!value.token || value.phase === "released") return;
        const win = value.phase === "ready" ? this.windowFor(id) : undefined;
        if (win) this.record(id, win);
        this.saveRegistration(id, { ...value, phase: "closing", preserve });
    }
    private async finishClosing(id: string) {
        const value = this.registration(id);
        if (!value.token || value.phase !== "closing") return;
        const start = Date.now();
        let closing: NativeWindow | undefined;
        while (this.owns(id, value.token)) {
            const win = this.windowFor(id);
            if (win && closing?.id !== win.id) {
                this.observeNative(id, value.token, win);
                closing = win;
                win.close();
                if (!this.owns(id, value.token)) return;
            }
            if (!win && (value.windowId || Date.now() >= (value.expiresAt ?? 0))) { this.forget(id, value.token); return; }
            if (Date.now() - start > 15000) throw new Error(t("sticky.windowOpenFailed"));
            await new Promise((resolve) => setTimeout(resolve, 50));
        }
    }
    private async recoverNative(id: string, restoring: boolean): Promise<boolean> {
        const value = this.registration(id);
        if (!value.token || value.phase === "released") return false;
        if (value.phase === "ready") {
            const win = this.windowFor(id);
            if (!win) { this.forget(id, value.token); return false; }
            this.observeNative(id, value.token, win);
            this.restoreDesktopDock(id, win);
            if (!restoring) this.reveal(id, win);
            return true;
        }
        if (value.phase !== "opening") return false;
        const expiresAt = value.expiresAt ?? Date.now() + 15000;
        const bounds = this.initialBounds(id);
        let prepared: NativeWindow | undefined;
        // 主 renderer 重载会丢失 Promise 和事件监听，但旧拆窗请求仍有效，不能用新请求覆盖它。
        while (!this.disposed && this.owns(id, value.token)) {
            const win = this.windowFor(id);
            const phase = this.registration(id).phase;
            if (phase === "closing") { await this.finishClosing(id); return true; }
            if (phase === "released") return true;
            if (win) {
                this.observeNative(id, value.token, win);
                if (prepared?.id !== win.id) { this.prepareNative(id, win, bounds); prepared = win; }
                if (phase === "ready") {
                    this.finishNativeOpening(id, win, bounds);
                    this.restoreDesktopDock(id, win);
                    if (!restoring) this.reveal(id, win);
                    return true;
                }
            }
            if (Date.now() >= expiresAt) {
                this.markClosing(id, true);
                await this.finishClosing(id);
                throw new Error(t("sticky.windowOpenFailed"));
            }
            await new Promise((resolve) => setTimeout(resolve, 50));
        }
        return true;
    }
    private async locked<T>(key: string, action: () => Promise<T>): Promise<T> {
        return navigator.locks ? navigator.locks.request(`${this.runtimePrefix}${key}`, action) : action();
    }
    async open(id: string, restoring = false): Promise<void> {
        if (!isBlockId(id) || this.disposed) return;
        if (!this.native) { await this.openPanel(id); return; }
        if (getFrontend() === "desktop-window" && this.channel) {
            this.channel.postMessage({ type: "open-native", id }); return;
        }
        await this.openNative(id, restoring);
    }
    private async openNative(id: string, restoring: boolean, checked?: StickyNote): Promise<void> {
        const epoch = this.epochs.get(id) ?? 0;
        if (this.pending.has(id) && this.pendingEpochs.get(id) !== epoch) {
            await this.pending.get(id)!.catch(() => {});
            if (!this.disposed && !this.quitting) await this.openNative(id, restoring, checked);
            return;
        }
        if (this.pending.has(id)) return this.pending.get(id);
        const opening = this.locked(id, async () => {
            await this.finishClosing(id);
            if (this.disposed || this.quitting) return;
            const note = checked ?? await this.service.readFloating(id);
            if (this.disposed || this.quitting || isArchivedSticky(note) || (this.epochs.get(id) ?? 0) !== epoch) return;
            this.windowDocuments.set(id, note);
            if (await this.recoverNative(id, restoring)) return;
            if (this.disposed || (this.epochs.get(id) ?? 0) !== epoch) return;
            const state = this.state(id);
            await this.launch(id, note.title, Boolean(restoring && this.ownsDesktopDocks && state.dock && !state.pinned));
        });
        this.pendingEpochs.set(id, epoch);
        this.pending.set(id, opening);
        this.notify();
        try { await opening; } finally { if (this.pending.get(id) === opening) { this.pending.delete(id); this.notify(); } }
    }
    async picker(): Promise<void> {
        if (this.disposed) return;
        if (this.mobile) { this.openMobilePicker?.(); return; }
        if (!this.native) {
            await openTab({ app: this.app, custom: { id: this.plugin.name + PICKER_TAB, icon: "iconMemo",
                title: this.service.source.label, data: { detached: false } }, removeCurrentTab: false });
            return;
        }
        if (getFrontend() === "desktop-window" && this.channel) {
            this.channel.postMessage({ type: "open-picker" }); return;
        }
        if (this.pending.has("picker")) return this.pending.get("picker");
        const opening = this.locked("picker", async () => {
            await this.finishClosing("picker");
            if (this.disposed) return;
            if (await this.recoverNative("picker", false)) return;
            if (this.disposed) return;
            await this.launch("picker", this.service.source.label);
        });
        this.pending.set("picker", opening);
        try { await opening; } finally { this.pending.delete("picker"); }
    }
    private async launch(id: string, title: string, editorDeferred = false) {
        const previous = this.state(id);
        const token = crypto.randomUUID();
        const picker = id === "picker";
        const bounds = this.initialBounds(id);
        // 原生窗的创建、UI 就绪、关闭各有独立阶段；过期请求不能重新盲建窗口。
        this.saveRegistration(id, { token, phase: "opening", expiresAt: Date.now() + 15000, ...(editorDeferred ? { editorDeferred } : {}) });
        if (!picker) this.storage.write(id, { open: true }, this.settings.get().stickyAlwaysOnTop);
        let tab: Awaited<ReturnType<typeof openTab>> | undefined;
        let captured: NativeWindow | undefined;
        let dispatched = false;
        let completed = false;
        const capture = () => {
            if (captured) return captured;
            const win = this.native?.BrowserWindow.getAllWindows().find((candidate) => !candidate.isDestroyed()
                && matchesWindowRequest(candidate, location.origin, this.plugin.name, { id, token }));
            if (!win) return;
            captured = win;
            const registration = this.registration(id);
            if (this.owns(id, token)) this.saveRegistration(id, { ...registration, windowId: win.id });
            this.observeNative(id, token, win);
            // 监听宿主完成创建后的真实窗口，在子窗口插件加载前纠正跨屏铺满工作区的尺寸。
            if (!this.owns(id, token) || ["closing", "released"].includes(this.registration(id).phase!) || this.disposed) return win;
            this.prepareNative(id, win, bounds);
            return win;
        };
        try {
            const options = { app: this.app, custom: { id: this.plugin.name + (picker ? PICKER_TAB : STICKY_TAB),
                icon: picker ? "iconMemo" : "iconFile", title, data: { ...(picker ? {} : { docId: id }), detached: this.supported, windowToken: token } },
                openNewTab: true, removeCurrentTab: false, forceCurrentWindow: true };
            tab = await openTab(options);
            if (!tab?.id) throw new Error(t("sticky.windowOpenFailed"));
            if (this.disposed || this.registration(id).phase === "closing") return;
            if (!this.native) { this.forget(id, token); return; }
            openWindow({ tab, alwaysOnTop: picker || this.state(id).pinned, position: { x: bounds.x, y: bounds.y }, width: bounds.width, height: bounds.height });
            dispatched = true;
            const start = Date.now();
            await new Promise<void>((resolve, reject) => {
                const poll = () => {
                    try {
                        const win = capture();
                        if (this.disposed || !this.owns(id, token) || this.registration(id).phase === "closing") {
                            // IPC 已发出时保留取消标记，继续等同一窗口出现并关闭，不能留下迟到的空壳。
                            if (!win && Date.now() - start < 15000) { setTimeout(poll, 50); return; }
                            win?.close(); reject(new Error(t("sticky.windowOpenFailed"))); return;
                        }
                        if (this.owns(id, token) && this.registration(id).phase === "released") { completed = true; resolve(); return; }
                        if (win && this.registration(id).phase === "ready") {
                            this.finishNativeOpening(id, win, bounds);
                            if (!picker) this.restoreDesktopDock(id, win);
                            completed = true; resolve(); return;
                        }
                        if (Date.now() - start >= 15000) { reject(new Error(t("sticky.windowOpenFailed"))); return; }
                        setTimeout(poll, 50);
                    } catch (error) { reject(error); }
                };
                poll();
            });
        } catch (error) {
            const win = captured ?? capture();
            const owned = this.owns(id, token);
            if (owned) this.markClosing(id, true);
            win?.close();
            if (!win) this.forget(id, token);
            if (owned && !picker && !this.disposed && this.state(id).open) this.storage.write(id, previous);
            if (!this.disposed) throw error;
        } finally {
            if (!dispatched && tab?.id) tab.parent?.removeTab(tab.id);
            if (!completed && !captured) this.forget(id, token);
        }
    }
    managesCurrent(id: string, token?: string): boolean {
        if (!this.native || getFrontend() !== "desktop-window" || !token) return false;
        const value = this.registration(id);
        if (value.token !== token || (value.phase !== "opening" && value.phase !== "ready") || (id !== "picker" && !this.state(id).open)) return false;
        try {
            const current = this.native.getCurrentWindow();
            return !current.isDestroyed() && (!value.windowId || value.windowId === current.id)
                && matchesWindowRequest(current, location.origin, this.plugin.name, { id, token });
        } catch { return false; }
    }
    claimDockCaption(id: string): (() => void) | undefined {
        if (this.disposed || !isBlockId(id) || !this.channel || this.native?.process.platform !== "win32" || !this.dockSupported
            || !this.managesCurrent(id, this.registration(id).token)) return;
        const win = this.native.getCurrentWindow();
        const setMinimizable = win.setMinimizable?.bind(win);
        if (!win.isMinimizable || !setMinimizable) return;
        try {
            if (!win.isMinimizable()) return;
            // The native caption starts the taskbar animation before Electron emits minimize.
            setMinimizable(false);
            if (win.isMinimizable()) return;
        } catch (error) {
            console.error("[syplugin-peek-sticky-notes] replace dock caption failed", error);
            return;
        }
        const release = () => {
            if (!this.stops.delete(release)) return;
            try { if (!win.isDestroyed()) setMinimizable(true); }
            catch (error) { console.error("[syplugin-peek-sticky-notes] restore native caption failed", error); }
        };
        this.stops.add(release);
        return release;
    }
    attach(id: string, token?: string): () => void {
        if (!this.native || getFrontend() !== "desktop-window") return () => {};
        const current = this.native.getCurrentWindow();
        const value = this.registration(id);
        if (!token || !this.managesCurrent(id, token)) {
            if (token && value.phase !== "released" && matchesWindowRequest(current, location.origin, this.plugin.name, { id, token })) current.close();
            return () => {};
        }
        const windowId = current.id;
        this.saveRegistration(id, { ...value, windowId, phase: "ready" });
        const onEscape = (event: KeyboardEvent) => {
            if (event.key === "Escape" && !event.isComposing && !event.defaultPrevented && this.state(id).dock && this.managesCurrent(id, token)) {
                this.channel?.postMessage({ type: "collapse-dock", id, token });
            }
        };
        const channel = this.channel;
        const native = this.native;
        const dockAvailable = id !== "picker" && nativeDockAvailable(native);
        if (dockAvailable) window.addEventListener("keydown", onEscape);
        const stopDockInteraction = dockAvailable && channel && typeof document !== "undefined"
            ? listenDockInteraction(document, (active) => channel.postMessage({ type: "dock-interaction", id, token, windowId, active }))
            : undefined;
        const stop = () => {
            stopDockInteraction?.();
            window.removeEventListener("keydown", onEscape);
            if (!this.disposed && this.owns(id, token) && this.registration(id).phase === "ready") {
                this.record(id, current);
                // 页签被移除或移入普通文档布局后，释放窗口归属，不能继续隐藏或关闭整个宿主窗口。
                this.saveRegistration(id, { ...this.registration(id), phase: "released" });
                if (id !== "picker") this.storage.write(id, { open: false });
            }
            this.stops.delete(stop);
        };
        this.stops.add(stop);
        return stop;
    }
    private reveal(id: string, win: NativeWindow) {
        const dock = this.desktopDocks.get(id);
        if (dock && this.isFullscreenDisplay(dock.layout.displayId)) throw new Error(t("sticky.dock.fullscreen"));
        if (id !== "picker") this.storage.write(id, { lastFocused: Date.now() });
        if (dock) {
            if (this.dockMayShow(dock.layout.displayId)) { this.expandDesktopDock(id, dock, true); return; }
            this.removeDesktopDock(id, dock);
            win.setBounds(this.initialBounds(id));
        }
        this.activateDesktopEditor(id, this.registration(id).token);
        if (win.isMinimized()) win.restore();
        win.show(); win.focus();
    }
    pin(id: string, pinned: boolean) {
        const win = this.windowFor(id);
        if (!win) throw new Error(t("sticky.pinFailed"));
        const onTop = pinned || this.desktopDocks.has(id) || Boolean(getFrontend() === "desktop-window" && this.state(id).dock);
        setWindowPinned(win, onTop, this.native!.process.platform);
        if (win.isAlwaysOnTop() !== onTop) throw new Error(t("sticky.pinFailed"));
        this.storage.write(id, { pinned });
        if (!pinned) return;
        if (this.ownsDesktopDocks) this.detachPinnedDock(id);
        else if (getFrontend() === "desktop-window") {
            const { token } = this.registration(id);
            this.channel?.postMessage({ type: "native-note-pin", id, token, windowId: win.id });
        }
    }
    surfaceColor(id: string, cssColor: string) {
        const win = this.windowFor(id);
        if (win) setNativeSurfaceColor(win, cssColor);
        const color = nativeSurfaceColor(cssColor);
        if (color) this.sendDockAppearance(id, { color });
    }
    surfaceCompanion(id: string, companion?: Companion) { this.sendDockAppearance(id, { companion: companion ?? null }); }
    surfaceTitle(id: string, title: string, icon: string) { this.sendDockAppearance(id, { title, icon }); }
    maximize(id: string) { const win = this.windowFor(id); if (win) { if (win.isMaximized()) win.unmaximize(); else win.maximize(); } }
    async resetSize(id: string): Promise<void> {
        if (!this.native || !isBlockId(id) || this.disposed || this.quitting) return;
        const { token, phase } = this.registration(id);
        const win = token && phase === "ready" ? this.windowFor(id) : undefined;
        if (!win) throw new Error(t("sticky.resetSizeFailed"));
        const stillManaged = () => {
            const current = this.registration(id);
            return !this.disposed && !this.quitting && current.token === token && current.phase === "ready" && !win.isDestroyed();
        };
        try {
            if (win.isFullScreen()) {
                const setFullScreen = win.setFullScreen;
                if (!setFullScreen) throw new Error("Full-screen control is unavailable");
                await this.waitForWindowMode(win, "leave-full-screen", () => setFullScreen.call(win, false));
            }
            if (!stillManaged()) return;
            if (win.isMaximized()) await this.waitForWindowMode(win, "unmaximize", () => win.unmaximize());
            if (!stillManaged() || win.isMinimized()) return;
            const normal = readNormalBounds(win);
            if (!normal) throw new Error("Normal window bounds are unavailable");
            const screen = this.native.screen;
            const display = screen.getDisplayMatching?.(normal);
            const workAreas = display ? [display.workArea] : screen.getAllDisplays().map(({ workArea }) => workArea);
            win.setBounds(visibleBounds({ ...normal, ...DEFAULT_STICKY_NOTE_SIZE }, workAreas));
            this.record(id, win);
        } catch (error) {
            console.error("[syplugin-peek-sticky-notes] reset window size failed", id, error);
            throw new Error(t("sticky.resetSizeFailed"));
        }
    }
    private waitForWindowMode(win: NativeWindow, event: "leave-full-screen" | "unmaximize", change: () => void) {
        // macOS full-screen transitions complete asynchronously.
        return new Promise<void>((resolve, reject) => {
            const cleanup = () => {
                clearTimeout(timer);
                this.stops.delete(complete);
                if (!win.isDestroyed()) {
                    win.removeListener(event, complete);
                    win.removeListener("closed", complete);
                }
            };
            const complete = () => { cleanup(); resolve(); };
            const timer = setTimeout(() => { cleanup(); reject(new Error(`Window did not emit ${event}`)); }, 3000);
            this.stops.add(complete);
            try {
                win.on(event, complete);
                win.on("closed", complete);
                change();
            } catch (error) { cleanup(); reject(error); }
        });
    }
    restoreOverride(id: string, restore: RestoreOverride) { this.storage.write(id, { restore }); }
    closeNative(id: string) { this.epochs.set(id, (this.epochs.get(id) ?? 0) + 1); this.storage.write(id, { open: false }); this.markClosing(id, false); this.windowFor(id)?.close(); }
    closeAttached(id: string, token?: string): boolean {
        if (!this.native || !token) return false;
        const value = this.registration(id);
        if (value.token !== token || value.phase === "released") return false;
        if (getFrontend() !== "desktop-window") {
            // 临时页签被主动关闭时取消尚未拆出的请求，避免随后仍弹出窗口。
            if (getFrontend() === "desktop" && value.phase === "opening") this.closeNative(id);
            return false;
        }
        const current = this.native.getCurrentWindow();
        if (!matchesWindowRequest(current, location.origin, this.plugin.name, { id, token })) return false;
        if (!current.isDestroyed()) {
            if (id !== "picker") this.closeNative(id);
            else { this.markClosing(id, false); current.close(); }
        }
        return true;
    }
    close(id: string) {
        if (this.mobile) return;
        this.closePanel(id);
        this.closeNative(id);
    }
    async recent(cycle = false) {
        const open = this.storage.all().filter(([id, state]) => state.open && this.windowFor(id))
            .sort((a, b) => b[1].lastFocused - a[1].lastFocused);
        const id = cycle && open.length > 1 ? open[open.length - 1][0] : open[0]?.[0];
        if (id) await this.open(id); else await this.picker();
    }
    async restoreStartup(group?: StickyGroup) {
        if (this.disposed || getFrontend() === "desktop-window") return;
        const { stickyRestore: policy } = this.settings.get();
        const panelSession = policy === "all" ? this.storage.readPanels() : [];
        for (const item of panelSession) this.panelRestores.set(item.id, item);
        this.savePanelSession();
        await this.restorePanels(panelSession);
        if (this.native && getFrontend() === "desktop") {
            for (const [id] of this.storage.all()) {
                if (this.disposed || this.quitting) return;
                const state = this.state(id);
                try {
                    if (!shouldRestore(state, policy)) {
                        if (state.open && this.surfaces(id)[0].state === "closed") this.storage.write(id, { open: false });
                        await this.finishClosing(id);
                        continue;
                    }
                    const note = await this.service.readFloating(id);
                    if (this.disposed || this.quitting) return;
                    const current = this.state(id);
                    if (!shouldRestore(current, policy)) continue;
                    if (isArchivedSticky(note)) { this.closeNative(id); continue; }
                    await this.openNative(id, true, note);
                } catch (error) {
                    if (error instanceof StickyNoteUnavailableError && !this.disposed && !this.quitting) this.closeNative(id);
                    else console.error("[syplugin-peek-sticky-notes] restore sticky failed", id, error);
                }
            }
        }
        if (policy === "group" && group && group.id === this.settings.get().stickyRestoreGroup) {
            const result = await this.openGroup(group.entries, { restoring: true });
            if (!this.disposed && !this.quitting && (result.failed || result.skipped)) {
                showMessage(t("groups.openResult", { name: group.name, ...result }), 7000, result.failed ? "error" : "info");
            }
        }
    }
    private async restorePanels(entries: readonly StickyPanelSessionEntry[]) {
        for (const { id } of entries) {
            if (this.disposed || this.quitting) return;
            if (!this.panelRestores.has(id)) continue;
            try {
                const note = await this.service.readFloating(id);
                if (this.disposed || this.quitting) return;
                const current = this.panels?.surface?.(id)?.state ?? "closed";
                if (this.panelRestores.has(id) && !isArchivedSticky(note) && current === "closed") {
                    this.windowDocuments.set(id, note);
                    this.openPanelView(id, this.backgroundPanelOptions(id, true));
                }
            } catch (error) {
                if (!(error instanceof StickyNoteUnavailableError)) {
                    console.error("[syplugin-peek-sticky-notes] restore panel failed", id, error);
                    continue;
                }
            }
            this.panelRestores.delete(id);
        }
        this.savePanelSession();
    }
    dispose() {
        if (this.disposed) return;
        this.disposed = true;
        this.stopFullscreenProbe();
        this.panels?.dispose();
        this.stopPanels?.(); this.stopPanels = undefined;
        for (const pending of this.surfaceRequests.values()) { clearTimeout(pending.timer); pending.reject(new Error(t("sticky.windowOpenFailed"))); }
        this.surfaceRequests.clear();
        if (this.native && getFrontend() === "desktop") {
            this.quitting = true;
            for (const id of [...this.storage.all().map(([id]) => id), "picker"]) {
                try {
                    const win = this.windowFor(id);
                    this.markClosing(id, true);
                    win?.close();
                } catch (error) { console.error("[syplugin-peek-sticky-notes] close sticky failed", error); }
            }
        }
        this.stopNativeObservers();
        for (const stop of [...this.stops]) stop();
        this.editorFlushes.clear();
        window.removeEventListener("storage", this.settingChanged);
        this.channel?.close();
        this.listeners.clear();
    }
}
