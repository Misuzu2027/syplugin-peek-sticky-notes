import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, expect, it, vi } from "vitest";
import type { NativeDesktop, NativeWindow } from "./native";
import { createWindowsBorderColor } from "./windows-border";

function setup(release = "10.0.26200") {
    const stdin = new PassThrough();
    const child = Object.assign(new EventEmitter(), { stdin, kill: vi.fn() });
    const spawn = vi.fn().mockReturnValue(child);
    const commands: string[] = [];
    stdin.setEncoding("utf8").on("data", (line) => commands.push(line));
    vi.stubGlobal("window", { require(module: string) {
        if (module === "node:os") return { release: () => release };
        if (module === "node:buffer") return { Buffer };
        if (module === "node:process") return { env: { SystemRoot: "C:\\Windows" } };
        if (module === "node:child_process") return { spawn };
    } });
    const native = { process: { platform: "win32", pid: 42 } } as NativeDesktop;
    return { child, spawn, native, commands };
}

function note(bytes?: Uint8Array, destroyed = false): NativeWindow {
    return { isDestroyed: () => destroyed, getNativeWindowHandle: () => bytes } as NativeWindow;
}

afterEach(() => vi.unstubAllGlobals());

it("uses a single hidden helper for ordered color and restore requests and closes its input on disposal", () => {
    const { native, child, spawn, commands } = setup();
    const border = createWindowsBorderColor(native)!;
    const handle32 = note(Buffer.from("78563412", "hex"));
    const handle64 = note(Buffer.from("ff78563412aa000000ff", "hex").subarray(1, 9));

    border.restore(handle32);
    border.setColor(note(), "#102938");
    border.setColor(note(Buffer.alloc(8)), "#102938");
    border.setColor(note(Buffer.alloc(3)), "#102938");
    border.setColor(note(Buffer.alloc(4, 1), true), "#102938");
    border.setColor(handle32, "transparent");
    expect(spawn).not.toHaveBeenCalled();

    border.setColor(handle32, "#102938");
    border.setColor(handle64, "#f7e6b5");
    border.restore(handle32);
    expect(spawn).toHaveBeenCalledOnce();
    const [executable, args, options] = spawn.mock.calls[0];
    expect(executable).toBe("C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe");
    expect(args.slice(0, 3)).toEqual(["-NoProfile", "-NonInteractive", "-EncodedCommand"]);
    expect(options).toEqual({ windowsHide: true, stdio: ["pipe", "ignore", "ignore"] });
    expect(Buffer.from(args[3], "base64").toString("utf16le")).toContain("[StickyWindowBorder]::Run([uint32]42)");
    expect(commands).toEqual(["color 305419896 102938\n", `color ${BigInt("0xaa12345678")} f7e6b5\n`, "restore 305419896\n"]);

    border.dispose();
    expect(child.stdin.writableEnded).toBe(true);
    border.setColor(handle32, "#102938");
    expect(commands).toHaveLength(3);
});

it("does not create a helper without Windows 11 support or a valid native process", () => {
    const { native, spawn } = setup("10.0.19045");
    expect(createWindowsBorderColor(native)).toBeUndefined();
    expect(createWindowsBorderColor({ ...native, process: { platform: "darwin", pid: 42 } })).toBeUndefined();
    expect(createWindowsBorderColor({ ...native, process: { platform: "win32", pid: -42 } })).toBeUndefined();
    expect(spawn).not.toHaveBeenCalled();
});

it("stops sending updates to a helper whose input fails", () => {
    const { native, child, spawn, commands } = setup();
    const border = createWindowsBorderColor(native)!;
    const window = note(Buffer.from("78563412", "hex"));

    border.setColor(window, "#102938");
    child.stdin.emit("error", new Error("broken pipe"));
    border.setColor(window, "#f7e6b5");
    border.restore(window);
    border.dispose();

    expect(commands).toEqual(["color 305419896 102938\n"]);
    expect(spawn).toHaveBeenCalledOnce();
});
