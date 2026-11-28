import { describe, expect, it } from "vitest";
import { expandDockTab, findDesktopDockPosition, findDockPosition, findNearestDockPosition, getDockSegments, placeDockTab, type DockDisplay } from "./edge-dock";
import { boundsOverlap, normalizeWindowState, type Bounds, type DockSide } from "./model";

const rect = (x: number, y: number, width: number, height: number): Bounds => ({ x, y, width, height });
const screen = (id: number, bounds: Bounds, workArea = bounds, seamBounds?: Bounds): DockDisplay =>
    ({ id, bounds, workArea, seamBounds });

describe("sticky edge docking", () => {
    const primary = screen(1, rect(0, 0, 1000, 800), rect(0, 0, 1000, 760));
    const single = getDockSegments([primary]);

    it("chooses the nearest vertical edge without dragging and preserves the center height", () => {
        expect(findNearestDockPosition(rect(40, 120, 360, 420), single, 1)).toEqual({ side: "left", displayId: 1, offset: 330 / 760 });
        expect(findNearestDockPosition(rect(530, 120, 360, 420), single, 1)?.side).toBe("right");
        expect(findNearestDockPosition(rect(320, 120, 360, 420), single, 1)?.side).toBe("left");
    });

    it("looks for the nearest available slot across exposed parts of the edge", () => {
        const segments = getDockSegments([primary, screen(2, rect(-900, 160, 900, 440))]);
        const position = findNearestDockPosition(rect(15, 230, 360, 420), segments, 1)!;
        expect(position).toEqual({ side: "left", displayId: 1, offset: 672 / 760 });
        expect(placeDockTab(position, segments)?.bounds).toEqual(rect(0, 600, 44, 144));
        const leftOccupied = [rect(0, 0, 44, 760)];
        expect(findNearestDockPosition(rect(15, 230, 360, 420), segments, 1, leftOccupied)?.side).toBe("right");
        expect(findNearestDockPosition(rect(15, 230, 360, 420), segments, 1, [...leftOccupied, rect(956, 0, 44, 760)])).toBeUndefined();
    });

    it("stays on the selected display even when both vertical edges are shared", () => {
        const segments = getDockSegments([primary, screen(2, rect(-800, 0, 800, 800)), screen(3, rect(1000, 0, 800, 800))]);
        expect(findNearestDockPosition(rect(320, 120, 360, 420), segments, 1)).toBeUndefined();
    });

    it.each<[DockSide, Bounds, Bounds]>([
        ["top", rect(320, -209, 360, 420), rect(320, -210, 360, 420)],
        ["right", rect(819, 136, 360, 420), rect(820, 136, 360, 420)],
        ["bottom", rect(320, 549, 360, 420), rect(320, 550, 360, 420)],
        ["left", rect(-179, 136, 360, 420), rect(-180, 136, 360, 420)],
    ])("docks halfway across the %s edge and expands over the tab footprint", (side, short, bounds) => {
        expect(findDockPosition(short, single)).toBeUndefined();
        const position = findDockPosition(bounds, single);
        expect(position).toMatchObject({ displayId: 1, side });
        const tab = placeDockTab(position!, single)!;
        const horizontal = side === "top" || side === "bottom";
        expect(tab.bounds).toMatchObject({ width: horizontal ? 144 : 44, height: horizontal ? 44 : 144 });
        const expanded = expandDockTab(tab, bounds);
        expect(boundsOverlap(tab.bounds, primary.workArea)).toBe(tab.bounds.width * tab.bounds.height);
        expect(boundsOverlap(expanded, primary.workArea)).toBe(expanded.width * expanded.height);
        expect(boundsOverlap(tab.bounds, expanded)).toBe(tab.bounds.width * tab.bounds.height);
    });

    it.each<[DockSide, Bounds, Bounds, Bounds]>([
        ["top", rect(320, 3, 360, 420), rect(320, 2, 360, 420), rect(320, 0, 360, 420)],
        ["right", rect(637, 136, 360, 420), rect(638, 136, 360, 420), rect(640, 136, 360, 420)],
        ["bottom", rect(320, 337, 360, 420), rect(320, 338, 360, 420), rect(320, 340, 360, 420)],
        ["left", rect(3, 136, 360, 420), rect(2, 136, 360, 420), rect(0, 136, 360, 420)],
    ])("docks the desktop note at the %s work-area edge with a two-DIP tolerance", (side, short, near, touching) => {
        expect(findDesktopDockPosition(short, single, 1)).toBeUndefined();
        expect(findDesktopDockPosition(near, single, 1)).toMatchObject({ displayId: 1, side });
        expect(findDesktopDockPosition(touching, single, 1)).toMatchObject({ displayId: 1, side });
        expect(findDockPosition(touching, single)).toBeUndefined();
    });

    it("chooses one desktop corner edge based on the direction of the drag", () => {
        const corner = rect(0, 0, 360, 420);
        const point = { x: 120, y: 20 };
        expect(findDesktopDockPosition(corner, single, 1, point, rect(60, 10, 360, 420))?.side).toBe("left");
        expect(findDesktopDockPosition(corner, single, 1, point, rect(10, 60, 360, 420))?.side).toBe("top");
        expect(findDesktopDockPosition(corner, single, 1, point, rect(60, 60, 360, 420))?.side).toBe("top");
    });

    it("leaves only the exposed parts of staggered screens eligible", () => {
        const segments = getDockSegments([primary, screen(2, rect(1000, 110, 840, 490))]);
        expect(segments.filter(({ displayId, side }) => displayId === 1 && side === "right").map(({ start, end }) => [start, end]))
            .toEqual([[0, 110], [600, 760]]);
        expect(segments.some(({ displayId, side }) => displayId === 2 && side === "left")).toBe(false);
        const note = rect(820, 20, 360, 420);
        expect(findDockPosition(note, segments, 1, { x: 992, y: 380 })).toBeUndefined();
        const exposed = findDockPosition(note, segments, 1, { x: 992, y: 87 })!;
        expect(placeDockTab(exposed, segments)?.bounds).toEqual(rect(956, 0, 44, 110));

        const touching = rect(640, 20, 360, 420);
        expect(findDesktopDockPosition(touching, segments, 1, { x: 999, y: 380 })).toBeUndefined();
        expect(findDesktopDockPosition(touching, segments, 1, { x: 999, y: 87 })).toEqual({ displayId: 1, side: "right", offset: 87 / 760 });
    });

    it("excludes a horizontal seam and leaves the exposed negative-coordinate edge", () => {
        const upper = screen(2, rect(-200, -600, 900, 600));
        const segments = getDockSegments([primary, upper]);
        expect(segments.filter(({ displayId, side }) => displayId === 1 && side === "top"))
            .toMatchObject([{ start: 700, end: 1000 }]);
        expect(segments.filter(({ displayId, side }) => displayId === 2 && side === "bottom"))
            .toMatchObject([{ start: -200, end: 0 }]);
        expect(findDockPosition(rect(200, -200, 350, 400), segments, 1)).toBeUndefined();
    });

    it("uses physical seams for mixed scale and the available area for placement", () => {
        const segments = getDockSegments([
            { ...primary, workArea: rect(0, 0, 970, 760), seamBounds: primary.bounds },
            screen(2, rect(1000, 0, 720, 530), undefined, rect(1000, 0, 1080, 800)),
        ]);
        expect(segments.some(({ displayId, side }) => displayId === 1 && side === "right" || displayId === 2 && side === "left"))
            .toBe(false);
        const bounds = rect(400, 550, 360, 420);
        const bottom = findDockPosition(bounds, segments, 1, { x: 600, y: 798 })!;
        expect(bottom.side).toBe("bottom");
        expect(placeDockTab(bottom, segments)?.bounds.y).toBe(716);
    });

    it("keeps neighboring tabs separate without placing either across the seam", () => {
        const segments = getDockSegments([primary, screen(2, rect(1000, 300, 800, 500))]);
        const position = { displayId: 1, side: "right", offset: .15 } as const;
        const first = placeDockTab(position, segments)!;
        const second = placeDockTab(position, segments, [first.bounds])!;
        expect(second.bounds.height).toBe(108);
        expect(boundsOverlap(first.bounds, second.bounds)).toBe(0);
        expect(second.bounds.y + second.bounds.height).toBeLessThanOrEqual(300);
        expect(placeDockTab({ ...position, offset: .7 }, segments)).toBeUndefined();
    });

    it("leaves touching windows floating, including with the cursor at the edge", () => {
        expect(findDockPosition(rect(420, 0, 360, 420), single, 1, { x: 600, y: 0 })).toBeUndefined();
        expect(findDockPosition(rect(640, 120, 360, 420), single, 1, { x: 999, y: 300 })).toBeUndefined();
    });

    it("allows a title bar dragged all the way to the cursor limit at the top edge", () => {
        const bounds = rect(420, -36, 360, 420);
        expect(findDockPosition(bounds, single, 1, { x: 600, y: 3 })).toBeUndefined();
        expect(findDockPosition(bounds, single, 1, { x: 600, y: 1 })?.side).toBe("top");
        expect(findDockPosition(rect(420, -7, 360, 420), single, 1, { x: 600, y: 1 })).toBeUndefined();
    });

    it("expands flush within the work area when the desktop enforces a thicker native tab", () => {
        const expanded = expandDockTab({
            displayId: primary.id, side: "bottom", bounds: rect(452, 712, 144, 48), workArea: primary.workArea,
        }, { width: 360, height: 760 });
        expect(expanded).toEqual(rect(344, 0, 360, 760));
    });

    it.each<[DockSide, Bounds, Bounds]>([
        ["top", rect(450, 0, 88, 36), rect(320, 0, 360, 420)],
        ["right", rect(964, 310, 36, 88), rect(640, 285, 360, 420)],
        ["bottom", rect(450, 724, 88, 36), rect(320, 340, 360, 420)],
        ["left", rect(0, 310, 36, 88), rect(0, 285, 360, 420)],
    ])("preserves the desktop note's along-edge origin on %s when it covers the tab", (side, bounds, expected) => {
        expect(expandDockTab({ displayId: 1, side, bounds, workArea: primary.workArea },
            { width: 360, height: 420 }, { x: 320, y: 285 })).toEqual(expected);
    });

    it.each<[DockSide, Bounds, Bounds]>([
        ["top", rect(100, 0, 88, 36), rect(100, 0, 360, 420)],
        ["right", rect(964, 100, 36, 88), rect(640, 100, 360, 420)],
        ["bottom", rect(810, 724, 88, 36), rect(538, 340, 360, 420)],
        ["left", rect(0, 660, 36, 88), rect(0, 328, 360, 420)],
    ])("moves the expanded note only far enough to cover the %s tab", (side, bounds, expected) => {
        const expanded = expandDockTab({ displayId: 1, side, bounds, workArea: primary.workArea },
            { width: 360, height: 420 }, { x: 320, y: 285 });
        expect(expanded).toEqual(expected);
        expect(boundsOverlap(expanded, bounds)).toBe(bounds.width * bounds.height);
    });

    it("fits a saved expanded origin to the current work area", () => {
        const tab = { displayId: 1, side: "right", bounds: rect(964, 672, 36, 88), workArea: primary.workArea } as const;
        expect(expandDockTab(tab, { width: 360, height: 420 }, { x: 910, y: 600 })).toEqual(rect(640, 340, 360, 420));
    });

    it("accepts valid saved anchors and discards malformed dock data", () => {
        const dock = { displayId: 1, offset: .25, side: "left" };
        expect(normalizeWindowState({ dock }).dock).toEqual(dock);
        expect(normalizeWindowState({ dock: { ...dock, offset: 2 } }).dock).toBeUndefined();
        expect(normalizeWindowState({ open: true }).dock).toBeUndefined();
    });
});
