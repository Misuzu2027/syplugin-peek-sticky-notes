import { companionId } from "./model";
import { companionInset, dockArt, paintCompanion, randomLowPose } from "./companion-art";
import { mount, unmount } from "svelte";
import { writable, type Writable } from "svelte/store";
import type { PluginContext } from "@/context";
import { t } from "@/i18n";
import { layoutDockTitle, paintDockTitle } from "./dock-title";
import { DOCK_ENTER_DELAY, DOCK_LEAVE_DELAY, DOCK_MOTION_DURATION, expandDockTab, findDockPosition, findNearestDockPosition, getDockSegments, placeDockTab,
    type DockPosition, type DockSegment, type DockTab } from "./edge-dock";
import type { Bounds } from "./model";
import type { StickyPanelSurface } from "./windows";
import type { StickyPanelOpenOptions, StickySurface } from "./management";
import { createTitleIcon, paintTitleIcon, stickyIcon } from "./icon-value";
import StickyPanel from "./StickyPanel.svelte";

interface PanelGeometry {
    read(id: string): Bounds | undefined;
    write(id: string, bounds: Bounds): void;
    readDock?(id: string): DockPosition | undefined;
    writeDock?(id: string, dock: DockPosition | undefined): void;
}
interface PanelDock {
    lowPose: boolean;
    position: DockPosition;
    order: number;
    button: HTMLButtonElement;
    label: HTMLSpanElement;
    icon: HTMLSpanElement;
    observer?: MutationObserver;
    clearFocusListener?: () => void;
    placement?: DockTab;
    timer?: ReturnType<typeof setTimeout>;
    panelMotion?: Animation;
    tabMotion?: Animation;
    expanded?: boolean;
    over: boolean;
    peeking: boolean;
    pinned: boolean;
    waitForLeave?: boolean;
}
interface PanelEntry {
    host: HTMLDivElement;
    view: ReturnType<typeof mount>;
    title: string;
    icon?: string;
    dockTab: Writable<DockTab | undefined>;
    editorActivation?: Writable<boolean>;
    dock?: PanelDock;
    preview?: HTMLDivElement;
    pendingBounds?: Bounds;
    geometryTimer?: ReturnType<typeof setTimeout>;
}

const PANEL_DRAG_THRESHOLD = 5;
const PANEL_EDGE_TOLERANCE = 2;
// Floating panels keep an 8px gutter at the left, right, and bottom of the viewport.
const PANEL_GUTTER_TOLERANCE = 8 + PANEL_EDGE_TOLERANCE;

function findPanelHorizontalDock(bounds: Bounds, segments: readonly DockSegment[], occupied: readonly Bounds[], dy?: number) {
    const touching = segments.filter(({ side, edge }) => {
        if (side === "top") return bounds.y <= edge + PANEL_EDGE_TOLERANCE && (dy === undefined || dy <= -PANEL_DRAG_THRESHOLD);
        if (side === "bottom") return bounds.y + bounds.height >= edge - PANEL_GUTTER_TOLERANCE && (dy === undefined || dy >= PANEL_DRAG_THRESHOLD);
        return false;
    });
    return findNearestDockPosition(bounds, touching, 0, occupied, "horizontal");
}

function positionEdgeElement(element: HTMLElement, { x, y, width, height }: Bounds) {
    Object.assign(element.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
}
function containsPoint({ x, y, width, height }: Bounds, point?: Pick<Bounds, "x" | "y">) {
    return !!point && point.x >= x && point.x < x + width && point.y >= y && point.y < y + height;
}
function playDockMotion(element: HTMLElement, frames: Keyframe[], easing: string) {
    const motion = element.animate(frames, { duration: DOCK_MOTION_DURATION, easing });
    // A drag, resize, or newer hover transition can supersede this motion.
    void motion.finished.catch(() => {});
    return motion;
}

function observeDockStacking(layer: HTMLDivElement) {
    const docks = layer.ownerDocument.querySelectorAll<HTMLElement>(
        ".layout__dockl, .layout__dockr, .layout__dockb, #dockLeft, #dockRight, #dockBottom",
    );
    const update = () => {
        // The layer is appended after the docks, so it wins ties and leaves the next z-index to SiYuan overlays.
        const index = Math.max(10, ...Array.from(docks, (dock) => Number(getComputedStyle(dock).zIndex) || 0));
        const value = String(index);
        if (layer.style.getPropertyValue("--sn-sticky-dock-z-index") !== value) {
            layer.style.setProperty("--sn-sticky-dock-z-index", value);
        }
    };
    const observer = new MutationObserver(update);
    for (const dock of docks) observer.observe(dock, { attributes: true, attributeFilter: ["class", "style"] });
    update();
    return observer;
}

export class StickyPanels implements StickyPanelSurface {
    private readonly entries = new Map<string, PanelEntry>();
    private readonly listeners = new Set<() => void>();
    private layer?: HTMLDivElement;
    private dockStackingObserver?: MutationObserver;
    private dockOrder = 0;
    private nativeFullscreen = false;
    private fullscreen = false;
    private pointer?: Pick<Bounds, "x" | "y">;
    constructor(private readonly ctx: PluginContext, private readonly views: Set<ReturnType<typeof mount>>,
        private readonly geometry?: PanelGeometry) {}
    surface(id: string): StickySurface {
        const entry = this.entries.get(id);
        const dock = entry?.dock;
        return { kind: "in-app", state: entry ? dock?.placement && !dock.pinned ? "docked" : "visible" : "closed", pinned: false };
    }
    list() { return [...this.entries.keys()].map((id) => ({ id })); }
    subscribe(listener: () => void) {
        this.listeners.add(listener);
        return () => { this.listeners.delete(listener); };
    }
    private changed() { for (const listener of this.listeners) listener(); }
    private getLayer() {
        if (!this.layer) {
            this.layer = document.createElement("div");
            this.layer.className = "sn-sticky-panels";
            document.body.append(this.layer);
            this.dockStackingObserver = observeDockStacking(this.layer);
            const doc = this.layer.ownerDocument;
            if (this.geometry) doc.defaultView?.addEventListener("pagehide", this.flushGeometry);
            doc.defaultView?.addEventListener("resize", this.onResize);
            doc.defaultView?.addEventListener("keydown", this.onKeyDown);
            doc.addEventListener("fullscreenchange", this.syncFullscreen);
            doc.addEventListener("pointermove", this.trackPointer, { passive: true, capture: true });
            this.syncFullscreen();
        }
        return this.layer;
    }
    private releaseLayer() {
        if (this.entries.size || !this.layer) return;
        const doc = this.layer.ownerDocument;
        if (this.geometry) doc.defaultView?.removeEventListener("pagehide", this.flushGeometry);
        doc.defaultView?.removeEventListener("resize", this.onResize);
        doc.defaultView?.removeEventListener("keydown", this.onKeyDown);
        doc.removeEventListener("fullscreenchange", this.syncFullscreen);
        doc.removeEventListener("pointermove", this.trackPointer, true);
        this.dockStackingObserver?.disconnect();
        this.dockStackingObserver = undefined;
        this.layer.remove();
        this.layer = undefined;
        this.pointer = undefined;
    }
    open(id: string, { focus = true, deferDockedEditor = false }: StickyPanelOpenOptions = {}) {
        const existing = this.entries.get(id);
        if (existing) {
            this.front(id);
            if (focus) this.focusEditor(existing);
            return;
        }
        const initialBounds = this.geometry?.read(id);
        const savedDock = this.geometry?.readDock?.(id);
        const editorActivation = deferDockedEditor && savedDock ? writable(false) : undefined;
        const host = document.createElement("div");
        host.className = "sn-sticky-panel-host";
        this.getLayer().append(host);
        const dockTab = writable<DockTab | undefined>(undefined);
        let view: ReturnType<typeof mount>;
        try {
            view = mount(StickyPanel, { target: host, props: { ctx: this.ctx, id, offset: this.entries.size % 6 * 24,
                initialBounds, dockTab, editorActivation, onBoundsChange: (bounds) => this.scheduleBounds(id, host, bounds),
                onDragStart: () => this.undock(id),
                onDragMove: (bounds, point, dx, dy) => this.previewDrag(id, bounds, point, dx, dy),
                onDragEnd: (bounds, point, dx, dy) => this.finishDrag(id, bounds, point, dx, dy),
                onDragCancel: () => this.clearDragPreview(id),
                onTitleChange: (title, icon) => this.setTitle(id, title, icon),
                onClose: () => this.close(id), onDock: () => this.dock(id), onFront: () => this.front(id) } });
        } catch (error) {
            host.remove();
            this.releaseLayer();
            throw error;
        }
        const entry = { host, view, title: t("sticky.label"), dockTab, editorActivation };
        this.entries.set(id, entry);
        if (savedDock) {
            this.attachDock(id, entry, { ...savedDock, displayId: 0 });
            this.layoutTabs();
        }
        this.views.add(view); this.front(id); this.changed();
    }
    private scheduleBounds(id: string, host: HTMLDivElement, bounds: Bounds) {
        const entry = this.entries.get(id);
        if (!this.geometry || entry?.host !== host) return;
        entry.pendingBounds = bounds;
        clearTimeout(entry.geometryTimer);
        entry.geometryTimer = setTimeout(() => this.writeBounds(id, entry), 150);
    }
    private writeBounds(id: string, entry: PanelEntry) {
        clearTimeout(entry.geometryTimer);
        entry.geometryTimer = undefined;
        if (!entry.pendingBounds) return;
        try {
            this.geometry?.write(id, entry.pendingBounds);
            entry.pendingBounds = undefined;
        } catch (error) { console.error("[syplugin-peek-sticky-notes] save panel position failed", id, error); }
    }
    private readonly flushGeometry = () => {
        for (const [id, entry] of this.entries) this.writeBounds(id, entry);
    };
    dock(id: string) {
        const entry = this.entries.get(id);
        if (!entry) return;
        if (entry.dock?.placement) {
            const focused = entry.host.contains(entry.host.ownerDocument.activeElement);
            this.collapse(entry, entry.dock);
            if (focused && !this.fullscreen) entry.dock.button.focus({ preventScroll: true });
            return;
        }
        const bounds = entry.host.querySelector<HTMLElement>(".sn-sticky-panel")?.getBoundingClientRect();
        if (!bounds?.width || !bounds.height) throw new Error(t("sticky.dock.unavailable"));
        const segments = this.segments(), occupied = this.occupiedTabs();
        const position = findPanelHorizontalDock(bounds, segments, occupied) ?? findNearestDockPosition(bounds, segments, 0, occupied);
        const tab = position && placeDockTab(position, segments, occupied);
        if (!position || !tab) throw new Error(t("sticky.dock.unavailable"));
        if (entry.dock) this.releaseDock(entry);
        this.finishDock(id, entry, { position, tab }, bounds, this.pointer);
    }
    locate(id: string) {
        const entry = this.entries.get(id);
        if (!entry) return;
        if (entry.host.hidden) throw new Error(t("sticky.dock.fullscreen"));
        this.front(id);
        this.focusEditor(entry);
        window.dispatchEvent(new CustomEvent("sticky-note-locate", { detail: { id, surface: "in-app" } }));
    }
    private front(id: string) {
        const entry = this.entries.get(id);
        if (!entry) return;
        this.entries.delete(id); this.entries.set(id, entry);
        let index = 1;
        for (const { host } of this.entries.values()) host.style.zIndex = String(index++);
    }
    close(id: string) {
        const entry = this.entries.get(id);
        if (!entry) return;
        this.writeBounds(id, entry);
        this.clearDragPreview(id);
        this.releaseDock(entry);
        this.entries.delete(id);
        if (this.views.delete(entry.view)) void unmount(entry.view);
        entry.host.remove();
        this.layoutTabs();
        this.releaseLayer();
        this.changed();
    }
    setFullscreen(fullscreen: boolean) {
        this.nativeFullscreen = fullscreen;
        this.syncFullscreen();
    }
    private readonly trackPointer = ({ pointerType, clientX, clientY }: PointerEvent) => {
        if (pointerType !== "touch") this.pointer = { x: clientX, y: clientY };
    };
    private readonly syncFullscreen = () => {
        const fullscreen = this.nativeFullscreen || Boolean(this.layer?.ownerDocument.fullscreenElement);
        if (this.fullscreen === fullscreen) return;
        this.fullscreen = fullscreen;
        for (const [id, entry] of this.entries) {
            this.clearDragPreview(id);
            const { dock } = entry;
            if (!dock) continue;
            clearTimeout(dock.timer);
            this.cancelDockMotion(dock);
            dock.over = dock.peeking = false;
            dock.waitForLeave = Boolean(dock.placement && containsPoint(dock.placement.bounds, this.pointer));
            this.renderDock(entry, dock, false);
        }
    };
    dispose() {
        for (const id of [...this.entries.keys()]) this.close(id);
        this.releaseLayer();
        this.listeners.clear();
    }

    private segments() {
        const bounds = { x: 0, y: 0, width: innerWidth, height: innerHeight };
        const workArea = { ...bounds, y: 48, height: Math.max(0, innerHeight - 48) };
        return getDockSegments([{ id: 0, bounds, workArea }]);
    }
    private readonly onResize = () => { if (this.layoutTabs()) this.changed(); };
    private layoutTabs() {
        const segments = this.segments();
        const occupied: Bounds[] = [];
        let changed = false;
        const entries = [...this.entries.values()].filter((entry) => entry.dock).sort((a, b) => a.dock!.order - b.dock!.order);
        for (const entry of entries) {
            const dock = entry.dock!;
            const wasDocked = Boolean(dock.placement && !dock.pinned);
            dock.placement = placeDockTab(dock.position, segments, occupied);
            entry.dockTab.set(dock.placement);
            if (dock.placement) {
                occupied.push(dock.placement.bounds);
                positionEdgeElement(dock.button, dock.placement.bounds);
            } else {
                clearTimeout(dock.timer);
                this.cancelDockMotion(dock);
                dock.over = dock.peeking = dock.pinned = false;
            }
            this.renderDock(entry, dock);
            changed ||= wasDocked !== Boolean(dock.placement && !dock.pinned);
        }
        return changed;
    }

    private occupiedTabs() {
        return [...this.entries.values()].flatMap(({ dock }) => dock?.placement ? [dock.placement.bounds] : []);
    }

    private dragTarget(bounds: Bounds, point: Pick<Bounds, "x" | "y">, dx: number, dy: number) {
        const directionX = dx > 0 ? "right" : "left";
        const segments = this.segments(), occupied = this.occupiedTabs();
        const sides = segments.filter(({ side }) => Math.abs(dx) >= PANEL_DRAG_THRESHOLD && side === directionX);
        const position = findPanelHorizontalDock(bounds, segments, occupied, dy) ??
            findDockPosition(bounds, sides, 0, point, -PANEL_GUTTER_TOLERANCE / bounds.width);
        if (!position) return;
        const tab = placeDockTab(position, segments, occupied);
        if (tab) return { position, tab };
    }
    private previewDrag(id: string, bounds: Bounds, point: Pick<Bounds, "x" | "y">, dx: number, dy: number) {
        const entry = this.entries.get(id);
        if (!entry || this.fullscreen) return;
        const target = this.dragTarget(bounds, point, dx, dy);
        if (!target) { this.clearDragPreview(id); return; }
        if (!entry.preview) {
            entry.preview = entry.host.ownerDocument.createElement("div");
            entry.preview.className = "sn-sticky-dock-preview sn-sticky-paper";
            entry.preview.setAttribute("aria-hidden", "true");
            entry.preview.dataset.color = entry.host.querySelector<HTMLElement>(".sn-sticky")?.dataset.color ?? "theme";
            entry.host.append(entry.preview);
        }
        entry.preview.dataset.dockSide = target.tab.side;
        positionEdgeElement(entry.preview, target.tab.bounds);
    }
    private clearDragPreview(id: string) {
        const entry = this.entries.get(id);
        if (!entry?.preview) return;
        entry.preview.remove();
        entry.preview = undefined;
    }
    private finishDrag(id: string, bounds: Bounds, point: Pick<Bounds, "x" | "y">, dx: number, dy: number) {
        const entry = this.entries.get(id);
        if (!entry) return;
        this.clearDragPreview(id);
        if (this.fullscreen) return;
        const target = this.dragTarget(bounds, point, dx, dy);
        if (target) this.finishDock(id, entry, target, bounds, point);
    }
    private finishDock(id: string, entry: PanelEntry, target: { position: DockPosition; tab: DockTab }, bounds: Bounds,
        point?: Pick<Bounds, "x" | "y">) {
        const focused = entry.host.contains(entry.host.ownerDocument.activeElement);
        const dock = this.attachDock(id, entry, target.position);
        dock.waitForLeave = containsPoint(target.tab.bounds, point);
        this.layoutTabs();
        this.animateDock(entry, dock, bounds);
        this.writeDock(id, target.position);
        if (focused && !this.fullscreen) dock.button.focus({ preventScroll: true });
        this.changed();
    }
    private attachDock(id: string, entry: PanelEntry, position: DockPosition) {
        const { host } = entry;
        const button = document.createElement("button"), label = document.createElement("span"), icon = createTitleIcon(document);
        button.type = "button";
        button.className = "sn-sticky-edge-tab sn-sticky-paper";
        button.dataset.dockSide = position.side;
        label.className = "sn-sticky-edge-tab__label";
        button.append(icon, label);
        paintTitleIcon(icon, stickyIcon(entry.icon));
        const panel = host.querySelector<HTMLElement>(".sn-sticky-panel");
        if (panel) {
            panel.id = `sn-sticky-panel-${id}`;
            button.setAttribute("aria-controls", panel.id);
        }
        const dock: PanelDock = { lowPose: randomLowPose(), position, order: ++this.dockOrder, button, label, icon, over: false, peeking: false, pinned: false };
        entry.dock = dock;
        host.append(button);
        const paper = host.querySelector<HTMLElement>(".sn-sticky");
        if (paper) {
            const color = () => {
                button.dataset.color = paper.dataset.color ?? "theme";
                if (dock.placement) this.renderDock(entry, dock, false);
            };
            dock.observer = new MutationObserver(color);
            dock.observer.observe(paper, { attributes: true, attributeFilter: ["data-color", "data-companion"] });
            color();
        }
        const onFocusOut = () => this.scheduleCollapse(entry, dock);
        host.addEventListener("focusout", onFocusOut);
        dock.clearFocusListener = () => host.removeEventListener("focusout", onFocusOut);
        this.watchDock(id, entry, dock);
        return dock;
    }
    private watchDock(id: string, entry: PanelEntry, dock: PanelDock) {
        dock.button.onclick = () => {
            if (this.fullscreen || !dock.placement) return;
            this.pinDock(entry, dock);
            this.front(id);
            entry.host.querySelector<HTMLElement>(".sn-sticky-panel")?.focus({ preventScroll: true });
        };
        entry.host.onpointerdown = (event) => {
            if (event.button === 0 && dock.peeking && !dock.pinned) this.pinDock(entry, dock);
        };
        entry.host.onpointerenter = (event) => {
            if (this.fullscreen || !dock.placement || event.pointerType === "touch") return;
            this.trackPointer(event);
            dock.over = true;
            clearTimeout(dock.timer);
            if (dock.peeking || dock.pinned || dock.waitForLeave) return;
            dock.timer = setTimeout(() => {
                if (this.fullscreen) return;
                dock.peeking = true;
                this.renderDock(entry, dock);
                this.front(id);
            }, DOCK_ENTER_DELAY);
        };
        entry.host.onpointerleave = () => {
            dock.over = false;
            dock.waitForLeave = false;
            this.scheduleCollapse(entry, dock);
        };
    }
    private scheduleCollapse(entry: PanelEntry, dock: PanelDock) {
        if (dock.over) return;
        clearTimeout(dock.timer);
        if (dock.pinned || !dock.peeking) return;
        dock.timer = setTimeout(() => {
            const focused = entry.host.ownerDocument.activeElement;
            if (!entry.host.contains(focused) || focused === dock.button) this.collapse(entry, dock);
        }, DOCK_LEAVE_DELAY);
    }
    private renderDock(entry: PanelEntry, dock: PanelDock, animate = true) {
        const expanded = dock.peeking || dock.pinned;
        entry.host.hidden = this.fullscreen;
        if (!this.fullscreen && (expanded || !dock.placement)) entry.editorActivation?.set(true);
        entry.host.toggleAttribute("data-dock-collapsed", Boolean(dock.placement && !expanded));
        const panel = entry.host.querySelector<HTMLElement>(".sn-sticky-panel");
        if (panel) panel.inert = Boolean(dock.placement && !expanded);
        dock.button.hidden = this.fullscreen || !dock.placement || expanded;
        dock.button.setAttribute("aria-expanded", String(expanded));
        dock.button.setAttribute("aria-label", t("sticky.dock.open", { title: entry.title }));
        dock.button.title = entry.title;
        if (!expanded && dock.expanded) dock.lowPose = randomLowPose();
        const companion = companionId(entry.host.querySelector<HTMLElement>(".sn-sticky")?.dataset.companion);
        if (dock.placement) {
            const { side, bounds } = dock.placement;
            const inset = companionInset(bounds.height);
            paintCompanion(dock.button, dockArt(companion, dock.lowPose), inset);
            paintDockTitle(dock.label, entry.title, layoutDockTitle(entry.title, side, bounds.height - (companion ? 2 * inset : 0)));
        }
        const previous = dock.expanded;
        dock.expanded = expanded;
        if (animate && previous !== undefined && previous !== expanded) this.animateDock(entry, dock);
    }
    private cancelDockMotion(dock: PanelDock) {
        dock.panelMotion?.cancel();
        dock.tabMotion?.cancel();
        dock.panelMotion = dock.tabMotion = undefined;
    }
    private animateDock(entry: PanelEntry, dock: PanelDock, dropped?: Bounds) {
        const panel = entry.host.querySelector<HTMLElement>(".sn-sticky-panel");
        const view = entry.host.ownerDocument.defaultView;
        const tab = dock.placement;
        const current = panel && dock.panelMotion?.playState === "running" ? view?.getComputedStyle(panel) : undefined;
        const interrupted = current && { clipPath: current.clipPath, opacity: current.opacity, transform: current.transform, visibility: "visible" };
        this.cancelDockMotion(dock);
        if (!panel?.animate || !tab || entry.host.hidden || view?.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        const size = dropped ?? panel.getBoundingClientRect();
        if (!size.width || !size.height) return;
        const full = expandDockTab(tab, size);
        const edge = tab.bounds;
        const insets = [edge.y - full.y, full.x + full.width - edge.x - edge.width,
            full.y + full.height - edge.y - edge.height, edge.x - full.x];
        const clip = `inset(${insets.map((value) => Math.max(0, value) + "px").join(" ")} round 8px)`;
        const open: Keyframe = { clipPath: "inset(0px round 8px)", opacity: 1, transform: "translate(0px, 0px)", visibility: "visible" };
        const closed: Keyframe = { clipPath: clip, opacity: dock.expanded ? .8 : .18, transform: "translate(0px, 0px)", visibility: "visible" };
        const release = dropped && { ...open, transform: `translate(${dropped.x - full.x}px, ${dropped.y - full.y}px)` };
        const frames = dock.expanded ? [interrupted ?? closed, open] : [interrupted ?? release ?? open, closed];
        dock.panelMotion = playDockMotion(panel, frames, "cubic-bezier(.2, .7, .2, 1)");
        if (!dock.expanded && dock.button.animate) {
            dock.tabMotion = playDockMotion(dock.button, [{ opacity: 0 }, { opacity: 0, offset: .55 }, { opacity: 1 }], "ease-out");
        }
    }
    private collapse(entry: PanelEntry, dock: PanelDock) {
        const wasPinned = dock.pinned;
        clearTimeout(dock.timer);
        dock.waitForLeave = dock.over;
        dock.peeking = dock.pinned = false;
        this.renderDock(entry, dock);
        if (wasPinned) this.changed();
    }
    private pinDock(entry: PanelEntry, dock: PanelDock) {
        if (this.fullscreen || !dock.placement || dock.pinned) return;
        clearTimeout(dock.timer);
        dock.pinned = true;
        this.renderDock(entry, dock);
        this.changed();
    }
    private focusEditor(entry: PanelEntry) {
        if (entry.host.hidden) return;
        if (entry.dock?.placement) this.pinDock(entry, entry.dock);
        const target = entry.host.querySelector<HTMLElement>('[contenteditable="true"]')
            ?? (entry.editorActivation && entry.host.querySelector<HTMLElement>(".sn-sticky-panel"));
        target?.focus();
    }
    private readonly onKeyDown = (event: KeyboardEvent) => {
        if (event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
        const focused = this.layer?.ownerDocument.activeElement;
        const entries = [...this.entries.values()].reverse().filter(({ host, dock }) => !host.hidden && dock?.placement && (dock.peeking || dock.pinned));
        const active = entries.find(({ host }) => host.contains(focused ?? null)) ?? entries.find(({ dock }) => dock!.over);
        if (!active?.dock) return;
        this.collapse(active, active.dock);
        if (active.host.contains(focused ?? null)) active.dock.button.focus();
        event.preventDefault();
    };
    private setTitle(id: string, title: string, icon: string) {
        const entry = this.entries.get(id);
        if (!entry) return;
        entry.title = title;
        const changedIcon = entry.icon !== icon;
        entry.icon = icon;
        if (entry.dock) {
            if (changedIcon) paintTitleIcon(entry.dock.icon, stickyIcon(icon));
            this.renderDock(entry, entry.dock);
        }
    }
    private undock(id: string) {
        const entry = this.entries.get(id);
        if (!entry?.dock) return;
        const wasDocked = Boolean(entry.dock.placement && !entry.dock.pinned);
        this.releaseDock(entry);
        const changed = this.layoutTabs();
        this.writeDock(id, undefined);
        if (wasDocked || changed) this.changed();
    }
    private releaseDock(entry: PanelEntry) {
        if (!entry.dock) return;
        clearTimeout(entry.dock.timer);
        this.cancelDockMotion(entry.dock);
        entry.dock.observer?.disconnect();
        entry.dock.clearFocusListener?.();
        entry.dock.button.remove();
        entry.dock = undefined;
        entry.dockTab.set(undefined);
        entry.host.hidden = false;
        entry.host.removeAttribute("data-dock-collapsed");
        const panel = entry.host.querySelector<HTMLElement>(".sn-sticky-panel");
        if (panel) panel.inert = false;
        entry.host.onpointerenter = entry.host.onpointerleave = entry.host.onpointerdown = null;
    }
    private writeDock(id: string, position: DockPosition | undefined) {
        try { this.geometry?.writeDock?.(id, position); }
        catch (error) { console.error("[syplugin-peek-sticky-notes] save panel docking failed", id, error); }
    }
}
