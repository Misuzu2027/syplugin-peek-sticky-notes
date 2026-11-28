import type { spawn as spawnProcess, SpawnOptionsWithStdioTuple } from "node:child_process";
import type { Bounds } from "./model";
import { nativeDockTimers } from "./native-dock";
import type { NativeDesktop } from "./native";
import macOSSource from "./fullscreen-macos.jxa?raw";
import windowsSource from "./fullscreen-windows.cs?raw";

type FullscreenDisplay = [x: number, y: number, width: number, height: number, fullscreen: boolean];
type FullscreenDisplays = ReadonlySet<number> | undefined;
type HostRequire = (name: string) => unknown;

function readSnapshot(line: string): FullscreenDisplay[] | undefined {
    try {
        const value: unknown = JSON.parse(line);
        if (Array.isArray(value) && value.length > 0 && value.every((display) =>
            Array.isArray(display) && display.length === 5 && display.slice(0, 4).every(Number.isFinite)
            && display[2] > 0 && display[3] > 0 && typeof display[4] === "boolean")) return value;
    } catch { /* The probe may exit while writing its last sample. */ }
}

function matchesBounds(display: FullscreenDisplay, { x, y, width, height }: Bounds): boolean {
    return [[display[0], x], [display[1], y], [display[2], width], [display[3], height]]
        .every(([observed, expected]) => Math.abs(observed - expected) <= 2);
}

function matchDisplays(native: NativeDesktop, snapshot: FullscreenDisplay[] | undefined): FullscreenDisplays {
    if (!snapshot) return;
    try {
        const result = new Set<number>();
        const displays = native.screen.getAllDisplays();
        if (!displays.length) return;
        for (const [index, display] of displays.entries()) {
            const bounds = display.bounds ?? display.workArea;
            const physical = native.process.platform === "win32" ? native.screen.dipToScreenRect?.(null, bounds) : bounds;
            const observed = snapshot.find((candidate) => matchesBounds(candidate, physical ?? bounds));
            // A display configuration change can make the last native sample stale.
            if (!observed) return;
            if (observed[4]) result.add(display.id ?? -1000 - index);
        }
        return result;
    } catch { /* The desktop might be reconfiguring its displays. */ }
}

function startProbe(platform: string, require: HostRequire) {
    if (platform !== "win32" && platform !== "darwin") return;
    const { spawn } = require("node:child_process") as { spawn: typeof spawnProcess };
    const options: SpawnOptionsWithStdioTuple<"ignore", "pipe", "pipe"> = {
        windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
    };
    if (platform === "darwin") return spawn("/usr/bin/osascript", ["-l", "JavaScript", "-e", macOSSource], options);
    const { env } = require("node:process") as Pick<NodeJS.Process, "env">;
    const { Buffer } = require("node:buffer") as typeof import("node:buffer");
    if (!env.SystemRoot) return;
    const command = `$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
${windowsSource}
'@ -ReferencedAssemblies 'System.Windows.Forms.dll'
[StickyFullscreen]::Run()`;
    const executable = `${env.SystemRoot}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
    return spawn(executable, ["-NoProfile", "-NonInteractive", "-Sta", "-EncodedCommand",
        Buffer.from(command, "utf16le").toString("base64")], options);
}

function sameDisplays(left: FullscreenDisplays, right: FullscreenDisplays): boolean {
    return left === right || Boolean(left && right && left.size === right.size && [...left].every((id) => right.has(id)));
}

/** Unknown samples suppress automatic dock presentation until all displays are identified. */
export function watchDesktopFullscreen(native: NativeDesktop, onChange: (displayIds: FullscreenDisplays) => void): () => void {
    const require = (window as unknown as { require?: HostRequire }).require;
    if (!require) return () => {};
    let probe: ReturnType<typeof startProbe>;
    try { probe = startProbe(native.process.platform, require); }
    catch (error) { console.error("[syplugin-peek-sticky-notes] start fullscreen probe failed", error); }
    if (!probe) return () => {};

    const timers = nativeDockTimers();
    let stopped = false, buffer = "";
    let observed: FullscreenDisplays, published: FullscreenDisplays;
    let snapshot: FullscreenDisplay[] | undefined;
    let lastLine: string | undefined;
    let heartbeat: ReturnType<typeof setTimeout> | undefined;
    let release: ReturnType<typeof setTimeout> | undefined;
    const publish = (next: FullscreenDisplays) => {
        if (stopped || sameDisplays(published, next)) return;
        published = next;
        onChange(next);
    };
    const reconcile = () => {
        const next = matchDisplays(native, snapshot);
        if (sameDisplays(observed, next)) return;
        observed = next;
        timers.clearTimeout(release);
        if (!next || !published) { publish(next); return; }
        // Enter immediately. A brief Alt+Tab or a mode change must not flash a dock.
        const protectedDisplays = new Set([...published, ...next]);
        publish(protectedDisplays);
        if (!stopped && !sameDisplays(protectedDisplays, next)) release = timers.setTimeout(() => publish(next), 180);
    };
    const loseSnapshot = () => {
        timers.clearTimeout(heartbeat);
        snapshot = undefined;
        lastLine = undefined;
        reconcile();
    };
    const sample = (line: string) => {
        timers.clearTimeout(heartbeat);
        heartbeat = timers.setTimeout(loseSnapshot, 2600);
        // Heartbeats keep a valid snapshot fresh without synchronously remapping the same displays.
        if (line === lastLine && observed !== undefined) return;
        lastLine = line;
        snapshot = readSnapshot(line);
        reconcile();
    };
    const consume = (chunk: string) => {
        if (stopped) return;
        buffer += chunk;
        const lines = buffer.split("\n");
        buffer = lines.pop()!;
        for (const line of lines) sample(line);
        if (buffer.length > 16384) { buffer = ""; loseSnapshot(); }
    };
    const events = ["display-added", "display-removed", "display-metrics-changed"];
    for (const event of events) native.screen.on?.(event, reconcile);
    probe.stdout.setEncoding("utf8").on("data", consume);
    probe.stderr.resume();
    probe.on("error", loseSnapshot);
    probe.on("close", loseSnapshot);
    return () => {
        if (stopped) return;
        stopped = true;
        timers.clearTimeout(heartbeat);
        timers.clearTimeout(release);
        for (const event of events) native.screen.removeListener?.(event, reconcile);
        probe.stdout.removeListener("data", consume);
        probe.kill();
    };
}
