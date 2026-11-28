import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { watchDesktopFullscreen } from "./fullscreen";
import type { Bounds } from "./model";
import type { NativeDesktop, NativeDisplay } from "./native";

function setup() {
    vi.useFakeTimers();
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn() });
    const spawn = vi.fn().mockReturnValue(child);
    vi.stubGlobal("window", {
        require(module: string) {
            if (module === "node:child_process") return { spawn };
            if (module === "node:process") return { env: { SystemRoot: "C:\\Windows" } };
            if (module === "node:buffer") return { Buffer };
        },
    });
    const left = { x: -1280, y: 0, width: 1280, height: 720 };
    const right = { x: 0, y: 0, width: 1920, height: 1080 };
    const displays: NativeDisplay[] = [{ id: 7, bounds: left, workArea: left, scaleFactor: 1.25 },
        { id: 42, bounds: right, workArea: right, scaleFactor: 1 }];
    const screen = Object.assign(new EventEmitter(), {
        getAllDisplays: () => displays,
        dipToScreenRect: (_window: null, bounds: Bounds) => bounds === left ? { x: -1600, y: 0, width: 1600, height: 900 } : bounds,
    });
    const native = { screen, process: { platform: "win32" } } as unknown as NativeDesktop;
    const onchange = vi.fn();
    const stop = watchDesktopFullscreen(native, onchange);
    const report = (leftFullscreen: boolean, rightFullscreen: boolean) => child.stdout.write(
        JSON.stringify([[-1600, 0, 1600, 900, leftFullscreen], [0, 0, 1920, 1080, rightFullscreen]]) + "\r\n");
    return { child, spawn, screen, displays, onchange, stop, report };
}

afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

describe("desktop fullscreen detection", () => {
    it("maps physical native rectangles to the matching Electron display with mixed DPI", () => {
        const { child, spawn, onchange, report, stop } = setup();
        expect(spawn).toHaveBeenCalledWith("C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
            expect.arrayContaining(["-NonInteractive", "-EncodedCommand"]), { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
        child.stdout.write("[[-1600,0,1600,900,true],");
        expect(onchange).not.toHaveBeenCalled();
        child.stdout.write("[0,0,1920,1080,false]]\r\n");
        expect(onchange).toHaveBeenCalledWith(new Set([7]));
        report(true, false);
        expect(onchange).toHaveBeenCalledTimes(1);
        stop();
    });

    it("keeps the watchdog alive without reading Electron displays again for unchanged samples", () => {
        const { screen, onchange, report, stop } = setup();
        const displayReads = vi.spyOn(screen, "getAllDisplays");
        report(false, false);
        expect(displayReads).toHaveBeenCalledOnce();

        vi.advanceTimersByTime(2400);
        report(false, false);
        expect(displayReads).toHaveBeenCalledOnce();
        screen.emit("display-metrics-changed");
        expect(displayReads).toHaveBeenCalledTimes(2);

        vi.advanceTimersByTime(2599);
        expect(onchange).toHaveBeenLastCalledWith(new Set());
        vi.advanceTimersByTime(1);
        expect(onchange).toHaveBeenLastCalledWith(undefined);
        report(false, false);
        expect(displayReads).toHaveBeenCalledTimes(3);
        expect(onchange).toHaveBeenLastCalledWith(new Set());
        stop();
    });

    it("suppresses newly fullscreen displays immediately and waits before releasing other displays", () => {
        const { onchange, report, stop } = setup();
        report(true, false);
        report(false, true);
        expect(onchange).toHaveBeenLastCalledWith(new Set([7, 42]));
        vi.advanceTimersByTime(179);
        expect(onchange).toHaveBeenLastCalledWith(new Set([7, 42]));
        report(true, true);
        vi.advanceTimersByTime(1);
        expect(onchange).toHaveBeenLastCalledWith(new Set([7, 42]));
        report(false, true);
        vi.advanceTimersByTime(180);
        expect(onchange).toHaveBeenLastCalledWith(new Set([42]));
        stop();
    });

    it("fails closed while displays change or while the helper is unresponsive", () => {
        const { child, screen, displays, onchange, report, stop } = setup();
        report(false, false);
        expect(onchange).toHaveBeenLastCalledWith(new Set());
        const third = { x: 1920, y: 0, width: 800, height: 600 };
        displays.push({ id: 17, bounds: third, workArea: third });
        screen.emit("display-added");
        expect(onchange).toHaveBeenLastCalledWith(undefined);
        child.stdout.write("[[-1600,0,1600,900,false],[0,0,1920,1080,false],[1920,0,800,600,true]]\n");
        expect(onchange).toHaveBeenLastCalledWith(new Set([17]));
        vi.advanceTimersByTime(2600);
        expect(onchange).toHaveBeenLastCalledWith(undefined);
        stop();
        expect(child.kill).toHaveBeenCalledOnce();
        expect(screen.listenerCount("display-added")).toBe(0);
        child.stdout.write("[[0,0,1920,1080,false]]\n");
        expect(onchange).toHaveBeenCalledTimes(4);
    });
});
