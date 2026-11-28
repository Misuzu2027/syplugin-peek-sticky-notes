import type { ChildProcessByStdio, spawn as spawnProcess } from "node:child_process";
import type { Writable } from "node:stream";
import type { NativeDesktop, NativeWindow } from "./native";
import windowsSource from "./windows-border.cs?raw";

type HostRequire = (name: string) => unknown;

function windowHandle(win: NativeWindow): string | undefined {
    if (win.isDestroyed()) return;
    const bytes = win.getNativeWindowHandle?.();
    if (!bytes || (bytes.byteLength !== 4 && bytes.byteLength !== 8)) return;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const handle = bytes.byteLength === 8 ? view.getBigUint64(0, true) : BigInt(view.getUint32(0, true));
    if (handle !== 0n) return handle.toString();
}

export function createWindowsBorderColor(native: NativeDesktop): {
    setColor(win: NativeWindow, color: string): void;
    restore(win: NativeWindow): void;
    dispose(): void;
} | undefined {
    const { platform, pid } = native.process;
    if (platform !== "win32" || !Number.isInteger(pid) || pid <= 0 || pid > 0xffffffff) return;
    const require = typeof window !== "undefined" ? (window as unknown as { require?: HostRequire }).require : undefined;
    if (!require) return;

    let spawn: typeof spawnProcess, executable: string, encodedCommand: string;
    try {
        const { release } = require("node:os") as typeof import("node:os");
        const [major, minor, build] = release().split(".").map(Number);
        if (!(major > 10 || (major === 10 && minor === 0 && build >= 22000))) return;
        const { env } = require("node:process") as Pick<NodeJS.Process, "env">;
        if (!env.SystemRoot) return;
        ({ spawn } = require("node:child_process") as { spawn: typeof spawnProcess });
        if (typeof spawn !== "function") return;
        const { Buffer } = require("node:buffer") as typeof import("node:buffer");
        executable = `${env.SystemRoot}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
        encodedCommand = Buffer.from(`$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
${windowsSource}
'@
[StickyWindowBorder]::Run([uint32]${pid})`, "utf16le").toString("base64");
    } catch { return; }

    let helper: ChildProcessByStdio<Writable, null, null> | undefined;
    let unavailable = false;
    const stop = () => { unavailable = true; };
    const apply = (win: NativeWindow, color?: string) => {
        if (unavailable || (!color && !helper)) return;
        let handle: string | undefined;
        try { handle = windowHandle(win); } catch { return; }
        if (!handle) return;
        try {
            if (!helper) {
                helper = spawn(executable, ["-NoProfile", "-NonInteractive", "-EncodedCommand", encodedCommand],
                    { windowsHide: true, stdio: ["pipe", "ignore", "ignore"] });
                helper.on("error", stop).on("exit", stop);
                helper.stdin.on("error", stop);
            }
            if (helper.stdin.writable) helper.stdin.write(color ? `color ${handle} ${color.slice(1)}\n` : `restore ${handle}\n`);
        } catch { stop(); }
    };

    return {
        setColor(win, color) { if (/^#[\da-f]{6}$/i.test(color)) apply(win, color); },
        restore: (win) => apply(win),
        dispose() {
            stop();
            try {
                if (helper?.stdin.writable) helper.stdin.end();
                else helper?.kill();
            } catch { /* The process may already have exited. */ }
            helper = undefined;
        },
    };
}
