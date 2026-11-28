import { boundsOverlap, DOCK_SIDES, type Bounds, type DockPosition, type DockSide } from "./model";
export type { DockPosition, DockSide } from "./model";
export interface DockDisplay {
    id: number;
    bounds: Bounds;
    workArea: Bounds;
    /** All displays must supply these in the same coordinate space. */
    seamBounds?: Bounds;
}
export interface DockSegment {
    displayId: number;
    side: DockSide;
    edge: number;
    screenEdge: number;
    start: number;
    end: number;
    workArea: Bounds;
}
export interface DockTab { displayId: number; side: DockSide; bounds: Bounds; workArea: Bounds }

const TAB_THICKNESS = 44;
const TAB_LENGTH = 144;
const COMPACT_TAB_LENGTH = 88;
const MIN_TAB_LENGTH = 44;
const TAB_GAP = 6;
const DOCK_THRESHOLD = .5;
const POINTER_EDGE_TOLERANCE = 2;
const MIN_OVERHANG_AT_POINTER_LIMIT = 8;
const DESKTOP_EDGE_TOLERANCE = 2;
export const DOCK_ENTER_DELAY = 130;
export const DOCK_LEAVE_DELAY = 220;
export const DOCK_MOTION_DURATION = 210;

const horizontal = (side: DockSide) => side === "top" || side === "bottom";
const outwardDirection = (side: DockSide) => side === "top" || side === "left" ? -1 : 1;
const opposite: Record<DockSide, DockSide> = { top: "bottom", right: "left", bottom: "top", left: "right" };
const edgeOf = (area: Bounds, side: DockSide) => {
    switch (side) {
        case "top": return area.y;
        case "right": return area.x + area.width;
        case "bottom": return area.y + area.height;
        case "left": return area.x;
    }
};
const startOf = (area: Bounds, side: DockSide) => horizontal(side) ? area.x : area.y;
const lengthOf = (area: Bounds, side: DockSide) => horizontal(side) ? area.width : area.height;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

interface Interval { start: number; end: number }

function subtractIntervals(range: Interval, blocked: Interval[]): Interval[] {
    const available: Interval[] = [];
    let cursor = range.start;
    for (const interval of blocked.sort((left, right) => left.start - right.start)) {
        const start = Math.max(range.start, interval.start);
        const end = Math.min(range.end, interval.end);
        if (end <= cursor || end <= start) continue;
        if (start > cursor) available.push({ start: cursor, end: start });
        cursor = end;
    }
    if (cursor < range.end) available.push({ start: cursor, end: range.end });
    return available;
}

/** Shared edges come from full display bounds; the remaining tabs sit inside each work area. */
export function getDockSegments(displays: readonly DockDisplay[]): DockSegment[] {
    const physical = displays.every((display) => display.seamBounds);
    const topology = displays.map((display) => physical ? display.seamBounds! : display.bounds);
    return displays.flatMap((display, index) => DOCK_SIDES.flatMap((side) => {
        const { bounds, workArea } = display;
        const full = topology[index];
        const origin = startOf(full, side);
        const span = lengthOf(full, side);
        const start = startOf(workArea, side);
        const end = start + lengthOf(workArea, side);
        if (span <= 0 || end <= start || Math.min(workArea.width, workArea.height) < TAB_THICKNESS) return [];

        const blocked: Interval[] = [];
        for (const [otherIndex, other] of topology.entries()) {
            if (otherIndex === index || edgeOf(full, side) !== edgeOf(other, opposite[side])) continue;
            const overlapStart = Math.max(origin, startOf(other, side));
            const overlapEnd = Math.min(origin + span, startOf(other, side) + lengthOf(other, side));
            if (overlapEnd <= overlapStart) continue;

            // Convert physical seam coordinates to the current display's DIP axis.
            const project = (value: number) => startOf(bounds, side) + (value - origin) * lengthOf(bounds, side) / span;
            blocked.push({ start: Math.floor(project(overlapStart)), end: Math.ceil(project(overlapEnd)) });
        }

        return subtractIntervals({ start, end }, blocked).filter((part) => part.end - part.start >= MIN_TAB_LENGTH)
            .map((part): DockSegment => ({
                ...part, side, displayId: display.id, workArea,
                edge: edgeOf(workArea, side), screenEdge: edgeOf(bounds, side),
            }));
    }));
}

/** Snap once enough of the note passes an exposed edge. */
export function findDockPosition(bounds: Bounds, segments: readonly DockSegment[], preferredDisplayId?: number,
    point?: Pick<Bounds, "x" | "y">, threshold = DOCK_THRESHOLD): DockPosition | undefined {
    let best: DockPosition | undefined;
    let bestOverhang = -1;
    let bestOverlap = -1;
    for (const segment of segments) {
        const { side, edge, screenEdge, start, end, workArea, displayId } = segment;
        if (preferredDisplayId !== undefined && displayId !== preferredDisplayId) continue;
        const across = horizontal(side);
        const center = startOf(bounds, side) + lengthOf(bounds, side) / 2;
        const along = point ? across ? point.x : point.y : center;
        if (along < start || along >= end) continue;

        const outward = outwardDirection(side);
        const overhang = (edgeOf(bounds, side) - edge) * outward;
        const fraction = overhang / (across ? bounds.height : bounds.width);
        // A cursor on the outermost screen may not be able to move a title bar past the threshold.
        const reachedPointerLimit = point && (outward * ((across ? point.y : point.x) - screenEdge) >= -POINTER_EDGE_TOLERANCE);
        if (fraction < threshold && !(reachedPointerLimit && overhang >= MIN_OVERHANG_AT_POINTER_LIMIT)) continue;
        if (fraction < bestOverhang) continue;
        const overlap = boundsOverlap(bounds, workArea);
        if (fraction === bestOverhang && overlap <= bestOverlap) continue;
        const offset = clamp((along - startOf(workArea, side)) / lengthOf(workArea, side), 0, 1);
        best = { side, offset, displayId };
        bestOverhang = fraction;
        bestOverlap = overlap;
    }
    return best;
}

/** Desktop windows can dock when their dragged bounds reach an exposed work-area edge. */
export function findDesktopDockPosition(bounds: Bounds, segments: readonly DockSegment[], preferredDisplayId?: number,
    point?: Pick<Bounds, "x" | "y">, initial?: Bounds, edgeTolerance = DESKTOP_EDGE_TOLERANCE): DockPosition | undefined {
    let best: { position: DockPosition; approach: number; overhang: number; overlap: number } | undefined;
    for (const { side, edge, start, end, workArea, displayId } of segments) {
        if (preferredDisplayId !== undefined && displayId !== preferredDisplayId) continue;
        const along = point ? (horizontal(side) ? point.x : point.y) : startOf(bounds, side) + lengthOf(bounds, side) / 2;
        if (along < start || along >= end) continue;

        const outward = outwardDirection(side);
        const currentEdge = edgeOf(bounds, side);
        const overhang = (currentEdge - edge) * outward;
        if (overhang < -edgeTolerance) continue;
        const overlap = boundsOverlap(bounds, workArea);
        if (overlap === 0) continue;

        // At corners, prefer the edge the drag moved toward, then the amount crossing it.
        const approach = initial ? (currentEdge - edgeOf(initial, side)) * outward : 0;
        if (best && (approach < best.approach || approach === best.approach &&
            (overhang < best.overhang || overhang === best.overhang && overlap <= best.overlap))) continue;
        const offset = clamp((along - startOf(workArea, side)) / lengthOf(workArea, side), 0, 1);
        best = { position: { side, offset, displayId }, approach, overhang, overlap };
    }
    return best?.position;
}

export function findNearestDockPosition(bounds: Bounds, segments: readonly DockSegment[], displayId: number,
    occupied: readonly Bounds[] = [], axis: "horizontal" | "vertical" = "vertical"): DockPosition | undefined {
    let best: { position: DockPosition; across: number; along: number } | undefined;
    for (const segment of segments) {
        const { side, start, end, edge, workArea } = segment;
        if (segment.displayId !== displayId || horizontal(side) !== (axis === "horizontal")) continue;
        const center = startOf(bounds, side) + lengthOf(bounds, side) / 2;
        const halfTab = Math.min(TAB_LENGTH, end - start) / 2;
        const anchor = clamp(center, start + halfTab, end - halfTab);
        const position = { side, displayId, offset: (anchor - startOf(workArea, side)) / lengthOf(workArea, side) };
        const tab = placeDockTab(position, [segment], occupied);
        if (!tab) continue;
        const across = Math.abs(edge - edgeOf(bounds, side));
        const along = Math.abs(startOf(tab.bounds, side) + lengthOf(tab.bounds, side) / 2 - center);
        if (!best || across < best.across || across === best.across &&
            (along < best.along || along === best.along && side === "left")) best = { position, across, along };
    }
    return best?.position;
}

export function placeDockTab(position: DockPosition, segments: readonly DockSegment[],
    occupied: readonly Bounds[] = []): DockTab | undefined {
    for (const segment of segments) {
        const { side, start, end, workArea, edge, displayId } = segment;
        if (side !== position.side || displayId !== position.displayId) continue;
        const center = startOf(workArea, side) + position.offset * lengthOf(workArea, side);
        if (center < start || center > end) continue;
        const across = horizontal(side);
        const cross = side === "top" || side === "left" ? edge : edge - TAB_THICKNESS;
        const blocked: Interval[] = [];
        for (const tab of occupied) {
            const tabCross = across ? tab.y : tab.x;
            const crossSize = across ? tab.height : tab.width;
            if (tabCross >= cross + TAB_THICKNESS || tabCross + crossSize <= cross) continue;
            const tabStart = startOf(tab, side);
            blocked.push({ start: tabStart - TAB_GAP, end: tabStart + lengthOf(tab, side) + TAB_GAP });
        }
        const minimumLength = Math.min(COMPACT_TAB_LENGTH, end - start);
        let best: { along: number; length: number; distance: number } | undefined;
        for (const slot of subtractIntervals({ start, end }, blocked)) {
            const first = Math.ceil(slot.start);
            const slotEnd = Math.floor(slot.end);
            const length = Math.min(TAB_LENGTH, slotEnd - first);
            if (length < minimumLength) continue;
            const last = slotEnd - length;
            const along = clamp(Math.round(center - length / 2), first, last);
            const distance = Math.abs(along + length / 2 - center);
            if (best && (length < best.length || length === best.length && distance >= best.distance)) continue;
            best = { along, length, distance };
        }
        if (!best) continue;
        const { along, length } = best;
        const bounds = across ? { x: along, y: cross, width: length, height: TAB_THICKNESS } :
            { x: cross, y: along, width: TAB_THICKNESS, height: length };
        return { displayId, side, bounds, workArea };
    }
}

export function expandDockTab(tab: DockTab, size: Pick<Bounds, "width" | "height">, preferredOrigin?: Pick<Bounds, "x" | "y">): Bounds {
    const { side, bounds, workArea } = tab;
    const across = horizontal(side);
    const width = Math.min(size.width, workArea.width);
    const height = Math.min(size.height, workArea.height);
    const tabStart = startOf(bounds, side);
    const tabLength = lengthOf(bounds, side);
    const noteLength = across ? width : height;
    const workStart = startOf(workArea, side);
    const preferred = across ? preferredOrigin?.x : preferredOrigin?.y;
    const endAlignedOrigin = tabStart + tabLength - noteLength;
    // Keep the tab inside the expanded footprint so the pointer can move straight into the note.
    const aligned = clamp(preferred ?? Math.round(tabStart + (tabLength - noteLength) / 2),
        Math.min(tabStart, endAlignedOrigin), Math.max(tabStart, endAlignedOrigin));
    const along = clamp(aligned, workStart, workStart + lengthOf(workArea, side) - noteLength);
    return {
        x: across ? along : side === "left" ? workArea.x : workArea.x + workArea.width - width,
        y: !across ? along : side === "top" ? workArea.y : workArea.y + workArea.height - height,
        width, height,
    };
}

