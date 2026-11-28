<script lang="ts">
    import { onMount, untrack } from "svelte";
    import type { Readable } from "svelte/store";
    import type { PluginContext } from "@/context";
    import { t } from "@/i18n";
    import { expandDockTab, type DockTab } from "./edge-dock";
    import { DEFAULT_STICKY_NOTE_SIZE, visibleBounds, type Bounds } from "./model";
    import StickyNote from "./StickyNote.svelte";

    let { ctx, id, offset = 0, initialBounds, dockTab, editorActivation, onBoundsChange, onDragStart, onDragMove, onDragEnd, onDragCancel, onTitleChange, onClose, onDock, onFront }: {
        ctx: PluginContext; id: string; offset?: number; dockTab: Readable<DockTab | undefined>; editorActivation?: Readable<boolean>;
        initialBounds?: Bounds; onBoundsChange?: (bounds: Bounds) => void;
        onDragStart: () => void;
        onDragMove: (bounds: Bounds, point: Pick<Bounds, "x" | "y">, dx: number, dy: number) => void;
        onDragEnd: (bounds: Bounds, point: Pick<Bounds, "x" | "y">, dx: number, dy: number) => void;
        onDragCancel: () => void;
        onTitleChange: (title: string, icon: string) => void;
        onClose: () => void; onDock: () => void; onFront: () => void } = $props();
    const fit = (value: Bounds) => visibleBounds(value, [{ x: 8, y: 48, width: Math.max(1, innerWidth - 16), height: Math.max(1, innerHeight - 56) }]);
    let preferredBounds = untrack(() => initialBounds ?? { x: 72 + offset, y: 96 + offset, ...DEFAULT_STICKY_NOTE_SIZE });
    let bounds = $state.raw<Bounds>(fit(preferredBounds));
    let dragBounds = $state.raw<Bounds>();
    const shownBounds = $derived(dragBounds ?? ($dockTab ? expandDockTab($dockTab, bounds) : bounds));
    let title = $state(t("sticky.label"));
    let panelElement: HTMLDivElement;
    onMount(() => { if (!initialBounds) onBoundsChange?.(preferredBounds); });
    function updateBounds(next: Bounds) {
        preferredBounds = next;
        bounds = fit(next);
        onBoundsChange?.(next);
    }
    function applySize(element: HTMLElement) {
        element.style.width = `${shownBounds.width}px`;
        element.style.height = `${shownBounds.height}px`;
    }
    function resetSize() {
        updateBounds({ ...preferredBounds, ...DEFAULT_STICKY_NOTE_SIZE });
        // CSS resize can change the inline size before ResizeObserver updates bounds.
        applySize(panelElement);
    }
    function panel(element: HTMLDivElement) {
        panelElement = element;
        const doc = element.ownerDocument;
        let drag: { pointer: number; x: number; y: number; origin: Bounds; point?: Pick<Bounds, "x" | "y"> } | undefined;
        const down = (event: PointerEvent) => {
            onFront();
            if (drag || event.button !== 0 || !(event.target instanceof Element) || !event.target.closest("[data-sticky-drag]")) return;
            if (event.target.closest("button")) return;
            drag = { pointer: event.pointerId, x: event.clientX, y: event.clientY, origin: shownBounds };
            // Keep dragging inside SiYuan if pointer capture is lost when the cursor crosses the panel.
            doc.addEventListener("pointermove", move, true);
            doc.addEventListener("pointerup", up, true);
            doc.addEventListener("pointercancel", up, true);
            doc.defaultView?.addEventListener("blur", cancelDrag);
            element.setPointerCapture(event.pointerId); event.preventDefault();
        };
        const move = (event: PointerEvent) => {
            if (!drag || drag.pointer !== event.pointerId) return;
            if (event.pointerType === "mouse" && !(event.buttons & 1)) { cancelDrag(); return; }
            const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
            if (!drag.point) {
                if (Math.hypot(dx, dy) < 5) return;
                onDragStart();
            }
            drag.point = { x: event.clientX, y: event.clientY };
            dragBounds = { ...drag.origin, x: drag.origin.x + dx, y: drag.origin.y + dy };
            onDragMove(dragBounds, drag.point, dx, dy);
        };
        const up = (event: PointerEvent) => {
            if (drag?.pointer !== event.pointerId) return;
            const { point, x, y } = drag;
            const dropped = dragBounds;
            stopDrag();
            if (event.type !== "pointerup" || !point || !dropped) { onDragCancel(); return; }
            const fitted = fit(dropped);
            if (fitted.x !== bounds.x || fitted.y !== bounds.y) {
                updateBounds({ ...preferredBounds, x: fitted.x === bounds.x ? preferredBounds.x : fitted.x,
                    y: fitted.y === bounds.y ? preferredBounds.y : fitted.y });
            }
            onDragEnd(dropped, point, point.x - x, point.y - y);
        };
        const cancelDrag = () => { stopDrag(); onDragCancel(); };
        const stopDrag = () => {
            if (!drag) return;
            const { pointer } = drag;
            drag = undefined;
            dragBounds = undefined;
            doc.removeEventListener("pointermove", move, true);
            doc.removeEventListener("pointerup", up, true);
            doc.removeEventListener("pointercancel", up, true);
            doc.defaultView?.removeEventListener("blur", cancelDrag);
            if (element.hasPointerCapture(pointer)) element.releasePointerCapture(pointer);
        };
        const observer = new ResizeObserver(() => {
            const rect = element.getBoundingClientRect();
            if (rect.width <= 0 || rect.height <= 0) return;
            // The browser writes inline dimensions on a resize-handle drag. A viewport change can resize the rendered box via CSS alone.
            const width = Number.parseFloat(element.style.width), height = Number.parseFloat(element.style.height);
            const changedWidth = Number.isFinite(width) && Math.round(width) !== Math.round(shownBounds.width);
            const changedHeight = Number.isFinite(height) && Math.round(height) !== Math.round(shownBounds.height);
            if (!changedWidth && !changedHeight) return;
            updateBounds({ ...preferredBounds, width: changedWidth ? rect.width : preferredBounds.width,
                height: changedHeight ? rect.height : preferredBounds.height });
            applySize(element);
        });
        observer.observe(element);
        element.addEventListener("pointerdown", down); element.addEventListener("focusin", onFront);
        return () => {
            cancelDrag(); observer.disconnect(); element.removeEventListener("pointerdown", down); element.removeEventListener("focusin", onFront);
        };
    }
</script>

<svelte:window onresize={() => {
    bounds = fit(preferredBounds);
    applySize(panelElement);
}} />
<div class="sn-sticky-panel" role="dialog" aria-modal="false" aria-label={title} tabindex="-1" data-note-id={id}
    style:left={`${shownBounds.x}px`} style:top={`${shownBounds.y}px`} style:width={`${shownBounds.width}px`} style:height={`${shownBounds.height}px`}
    style:min-width={$dockTab ? `${Math.min(280, shownBounds.width)}px` : undefined}
    style:min-height={$dockTab ? `${Math.min(220, shownBounds.height)}px` : undefined} {@attach panel}>
    <StickyNote {ctx} {id} inAppPanel {editorActivation} {onClose} {onDock} onResetSize={resetSize}
        onTitleChange={(value, icon) => { title = value; onTitleChange(value, icon); }} />
</div>
