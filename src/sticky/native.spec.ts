import { describe, expect, it, vi } from "vitest";
import type { Bounds } from "./model";
import { nativeSurfaceColor, nativeWindowDisplay, readNormalBounds, setNativeSurfaceColor, setWindowPinned, type NativeWindow } from "./native";

const savedBounds: Bounds = { x: 30, y: 50, width: 360, height: 420 };

function fakeWindow() {
    const state = { destroyed: false, minimized: false, maximized: false, fullScreen: false, visible: true, focused: true,
        pinned: true, zOrder: 10, bounds: { ...savedBounds } };
    const win = {
        id: 1,
        isDestroyed: () => state.destroyed, isMinimized: () => state.minimized, isMaximized: () => state.maximized,
        isFullScreen: () => state.fullScreen, isVisible: () => state.visible, isFocused: () => state.focused,
        isAlwaysOnTop: () => state.pinned,
        getBounds: vi.fn(() => ({ x: 0, y: 0, width: 2560, height: 1440 })),
        getNormalBounds: vi.fn(() => state.bounds),
        setAlwaysOnTop: vi.fn((pinned: boolean) => { state.pinned = pinned; state.zOrder = pinned ? 10 : -1; }),
        moveTop: vi.fn(() => { state.zOrder = 1; }),
        show: vi.fn(() => { state.visible = true; }), hide: vi.fn(() => { state.visible = false; }),
        focus: vi.fn(() => { state.focused = true; }), restore: vi.fn(), close: vi.fn(), setBounds: vi.fn(),
        setMinimumSize: vi.fn(), maximize: vi.fn(), unmaximize: vi.fn(), on: vi.fn(), removeListener: vi.fn(),
    } satisfies NativeWindow;
    return { state, win };
}

describe("normal native window bounds", () => {
    it("names the display with the greatest window overlap and falls back to its number", () => {
        const { state, win } = fakeWindow();
        state.bounds = { x: 900, y: 20, width: 360, height: 420 };
        win.getBounds.mockReturnValue(state.bounds);
        const displays = [
            { id: 1, label: "Left", workArea: { x: 0, y: 0, width: 1000, height: 800 } },
            { id: 7, label: "", workArea: { x: 1000, y: 0, width: 1000, height: 800 } },
        ];
        expect(nativeWindowDisplay(win, displays)).toBe("7");
        state.minimized = true; state.bounds = { x: 20, y: 20, width: 360, height: 420 };
        expect(nativeWindowDisplay(win, displays)).toBe("Left");
        state.destroyed = true; expect(nativeWindowDisplay(win, displays)).toBeUndefined();
    });
    it("reads a detached copy of normal bounds instead of current screen bounds", () => {
        const { state, win } = fakeWindow();
        const bounds = readNormalBounds(win);
        expect(bounds).toEqual(savedBounds);
        expect(bounds).not.toBe(state.bounds);
        expect(win.getBounds).not.toHaveBeenCalled();
    });

    it.each(["maximized", "fullScreen", "minimized"] as const)("preserves the saved note size while %s", (mode) => {
        const { state, win } = fakeWindow();
        state[mode] = true;
        state.bounds = { x: 0, y: 0, width: 2560, height: 1440 };
        const nextBounds = readNormalBounds(win) ?? savedBounds;
        expect(nextBounds).toEqual(savedBounds);
        expect(win.getNormalBounds).not.toHaveBeenCalled();
        state[mode] = false;
        state.bounds = { x: 100, y: 80, width: 400, height: 500 };
        expect(readNormalBounds(win)).toEqual(state.bounds);
    });

    it.each([
        { ...savedBounds, width: 0 }, { ...savedBounds, height: -1 },
        { ...savedBounds, x: NaN }, { ...savedBounds, y: Infinity },
    ])("ignores invalid geometry %j", (bounds) => {
        const { state, win } = fakeWindow(); state.bounds = bounds;
        expect(readNormalBounds(win)).toBeUndefined();
    });

    it("keeps previous bounds when a remote window closes during the read", () => {
        const { state, win } = fakeWindow();
        state.destroyed = true;
        expect(readNormalBounds(win)).toBeUndefined();
        expect(win.getNormalBounds).not.toHaveBeenCalled();
        state.destroyed = false;
        win.getNormalBounds.mockImplementation(() => { throw new Error("Object has been destroyed"); });
        expect(readNormalBounds(win)).toBeUndefined();
    });
});

describe("native pinning", () => {
    it.each(["win32", "darwin", "linux"])("uses the host's always-on-top level on %s", (platform) => {
        const { state, win } = fakeWindow(); state.pinned = false;
        setWindowPinned(win, true, platform);
        expect(win.setAlwaysOnTop).toHaveBeenCalledWith(true, platform === "win32" ? "pop-up-menu" : "floating");
        setWindowPinned(win, false, platform);
        expect(win.setAlwaysOnTop).toHaveBeenLastCalledWith(false, "normal");
    });
    it.each([true, false])("keeps a visible unpinned note above normal windows without changing focus %s", (focused) => {
        const { state, win } = fakeWindow(); state.focused = focused;
        setWindowPinned(win, false, "win32");
        expect(state).toMatchObject({ pinned: false, zOrder: 1, visible: true, focused });
        expect(win.setAlwaysOnTop.mock.invocationCallOrder[0]).toBeLessThan(win.moveTop.mock.invocationCallOrder[0]);
        expect(win.show).not.toHaveBeenCalled(); expect(win.hide).not.toHaveBeenCalled(); expect(win.focus).not.toHaveBeenCalled();
    });

    it.each(["hidden", "minimized"] as const)("does not reveal a %s note when unpinning", (mode) => {
        const { state, win } = fakeWindow();
        if (mode === "hidden") state.visible = false; else state.minimized = true;
        setWindowPinned(win, false, "win32");
        expect(state.pinned).toBe(false);
        expect(win.moveTop).not.toHaveBeenCalled(); expect(win.show).not.toHaveBeenCalled(); expect(win.restore).not.toHaveBeenCalled();
    });

    it("does not raise an already unpinned window during initial setup", () => {
        const { state, win } = fakeWindow(); state.pinned = false;
        setWindowPinned(win, false, "win32");
        expect(win.moveTop).not.toHaveBeenCalled();
    });

    it("pins without an extra move or focus", () => {
        const { state, win } = fakeWindow(); state.pinned = false;
        setWindowPinned(win, true, "win32");
        expect(state.pinned).toBe(true);
        expect(win.moveTop).not.toHaveBeenCalled(); expect(win.focus).not.toHaveBeenCalled();
    });

    it("does not mutate a destroyed window", () => {
        const { state, win } = fakeWindow(); state.destroyed = true;
        setWindowPinned(win, false, "win32");
        expect(win.setAlwaysOnTop).not.toHaveBeenCalled(); expect(win.moveTop).not.toHaveBeenCalled();
    });
});

describe("native surface colors", () => {
    it.each([
        ["rgb(38, 43, 51)", "#262b33"], ["rgb(38 43 51 / 100%)", "#262b33"],
        ["rgba(38, 43, 51, 1)", "#262b33"], ["color(srgb 0.1 0.2 0.3)", "#1a334d"],
        ["color(srgb 1 0.5 0 / 1)", "#ff8000"], ["rgb(100% 0% 50%)", "#ff0080"],
        [" #ABC ", "#aabbcc"], ["#AABBCC", "#aabbcc"],
    ])("converts an opaque computed color %s to %s", (css, expected) => {
        expect(nativeSurfaceColor(css)).toBe(expected);
    });

    it.each([
        "transparent", "rgba(38, 43, 51, 0.5)", "rgb(38 43 51 / 0)", "color(srgb .1 .2 .3 / 99%)",
        "rgb(256, 0, 0)", "rgb(-1, 0, 0)", "color(srgb 2 0 0)", "rgb(NaN 0 0)",
        "rgb(0x26 43 51)", "rgb(38, 43)", "rgb(38 43 51 / 1 / 1)", "color(display-p3 1 0 0)",
        "color(srgb .1 .2 .3) garbage", "#ffffff00", "",
    ])("does not apply an unsupported or non-opaque color %s", (css) => {
        expect(nativeSurfaceColor(css)).toBeUndefined();
    });

    it("matches the native background without repainting the system border or moving the window", () => {
        const { win } = fakeWindow();
        const surface = { ...win, setBackgroundColor: vi.fn(), setAccentColor: vi.fn() };
        setNativeSurfaceColor(surface, "rgb(38, 43, 51)");
        expect(surface.setBackgroundColor).toHaveBeenCalledWith("#262b33");
        expect(surface.setAccentColor).not.toHaveBeenCalled();
        expect(win.focus).not.toHaveBeenCalled(); expect(win.setBounds).not.toHaveBeenCalled();
        expect(win.setMinimumSize).not.toHaveBeenCalled();
    });

    it("degrades safely when the native background API is missing or fails", () => {
        const { win } = fakeWindow();
        expect(() => setNativeSurfaceColor(win, "rgb(38, 43, 51)")).not.toThrow();
        const background = vi.fn(() => { throw new Error("Object has been destroyed"); });
        expect(() => setNativeSurfaceColor({ ...win, setBackgroundColor: background }, "rgb(38, 43, 51)")).not.toThrow();
    });

    it("ignores destroyed windows and invalid colors", () => {
        const { state, win } = fakeWindow();
        const background = vi.fn();
        const surface = { ...win, setBackgroundColor: background };
        state.destroyed = true; setNativeSurfaceColor(surface, "rgb(38, 43, 51)");
        state.destroyed = false; setNativeSurfaceColor(surface, "transparent");
        expect(background).not.toHaveBeenCalled();
    });
});
