import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { PluginContext } from "@/context";
import { setI18n } from "@/i18n";
import zh from "../../public/i18n/zh-CN.json";
import type { Bounds } from "./model";
import { DOCK_ENTER_DELAY } from "./edge-dock";
import * as companionArt from "./companion-art";
import { StickyPanels } from "./panels";

type PanelProps = { id: string; initialBounds?: Bounds; onBoundsChange: (bounds: Bounds) => void;
    onClose: () => void; onDock: () => void; onFront: () => void; onTitleChange: (title: string, icon: string) => void };
type MountedPanel = { host: HTMLDivElement; editor: HTMLDivElement; props: PanelProps };
const rendering = vi.hoisted(() => ({ mount: vi.fn(), unmount: vi.fn() }));
vi.mock("svelte", () => rendering);
vi.mock("./StickyPanel.svelte", () => ({ default: {} }));

const managers: StickyPanels[] = [];
beforeEach(() => {
    vi.clearAllMocks();
    rendering.mount.mockImplementation((_component: unknown, { target, props }: { target: HTMLDivElement; props: PanelProps }) => {
        const panel = document.createElement("div");
        panel.className = "sn-sticky-panel";
        panel.getBoundingClientRect = () => new DOMRect(72, 96, 360, 420);
        target.append(panel);
        const editor = document.createElement("div");
        editor.className = "sn-sticky";
        editor.setAttribute("contenteditable", "true"); panel.append(editor);
        return { host: target, editor, props } satisfies MountedPanel;
    });
});
afterEach(() => {
    for (const manager of managers.splice(0)) manager.dispose();
    document.body.replaceChildren();
});
function fixture(geometry?: ConstructorParameters<typeof StickyPanels>[2]) {
    const views = new Set<ReturnType<typeof import("svelte").mount>>();
    const manager = new StickyPanels({} as PluginContext, views, geometry); managers.push(manager);
    const panel = (index: number) => rendering.mount.mock.results[index].value as MountedPanel;
    return { manager, views, panel };
}

function installLayerStyles() {
    const styles = document.createElement("style");
    const source = readFileSync("src/sticky/styles.scss", "utf8");
    styles.textContent = source.match(/^.*\.sn-sticky-panels \{[^}]+\}/gm)!.join("\n");
    document.head.append(styles);
    return styles;
}

describe("sticky panel management", () => {
    it("keeps many raised panels below host dialogs in one stable stacking context", () => {
        const { manager, panel } = fixture();
        const styles = installLayerStyles();
        try {
            for (let i = 0; i < 30; i++) manager.open(String(i));
            const layer = document.querySelector<HTMLElement>(".sn-sticky-panels")!;
            const order = [...layer.children];
            const modal = document.createElement("div"); modal.style.cssText = "position: fixed; z-index: 12;";
            const save = document.createElement("button"); modal.append(save); document.body.append(modal); save.focus();
            for (let i = 29; i >= 0; i--) panel(i).props.onFront();
            expect(document.querySelectorAll(".sn-sticky-panels")).toHaveLength(1);
            expect([...layer.children]).toEqual(order);
            expect(order.every((host) => host.parentElement === layer)).toBe(true);
            expect(getComputedStyle(layer).position).toBe("fixed");
            expect(getComputedStyle(layer).zIndex).toBe("10");
            expect(Number(getComputedStyle(layer).zIndex)).toBeLessThan(Number(getComputedStyle(modal).zIndex));
            expect(Number(panel(0).host.style.zIndex)).toBe(30);
            expect(modal.parentElement).toBe(document.body); expect(document.activeElement).toBe(save);
            expect(rendering.mount).toHaveBeenCalledTimes(30); expect(rendering.unmount).not.toHaveBeenCalled();
            manager.dispose(); expect(document.querySelector(".sn-sticky-panels")).toBeNull();
        } finally { styles.remove(); }
    });

    it("tracks floating Dock layers and yields to open SiYuan dialogs", async () => {
        const { manager, panel } = fixture();
        const styles = installLayerStyles();
        try {
            const layouts = document.createElement("div");
            const dock = document.createElement("div");
            dock.className = "layout__dockr layout--float";
            dock.style.zIndex = "42";
            layouts.append(dock);
            document.body.append(layouts);
            manager.open("one");
            const layer = panel(0).host.parentElement!;
            const index = () => Number(getComputedStyle(layer).zIndex);
            expect(index()).toBe(42);
            expect(layouts.nextElementSibling).toBe(layer);

            const wrapper = document.createElement("div");
            const dialog = document.createElement("div");
            dialog.className = "b3-dialog";
            dialog.style.zIndex = "43";
            wrapper.append(dialog);
            document.body.append(wrapper);
            dock.style.zIndex = "44";
            await vi.waitFor(() => expect(layer.style.getPropertyValue("--sn-sticky-dock-z-index")).toBe("44"));
            expect(index()).toBeLessThan(Number(dialog.style.zIndex));

            wrapper.remove();
            expect(index()).toBe(44);
            dock.style.zIndex = "";
            await vi.waitFor(() => expect(index()).toBe(10));
            expect(rendering.mount).toHaveBeenCalledTimes(1);
        } finally { styles.remove(); }
    });

    it.each(["left", "right", "top", "bottom"] as const)("keeps the %s companion pose until actual collapse", async side => {
        const pose = vi.spyOn(companionArt, "randomLowPose").mockReturnValueOnce(false).mockReturnValue(true);
        try {
            const { manager, panel } = fixture({ read: () => undefined, write: vi.fn(), readDock: () => ({ side, offset: .5, displayId: 0 }) });
            manager.open("one");
            const { host, editor, props } = panel(0);
            const tab = host.querySelector<HTMLButtonElement>(".sn-sticky-edge-tab")!;
            editor.dataset.companion = "gpt";
            await vi.waitFor(() => expect(tab.hasAttribute("data-companion-art")).toBe(true));
            const head = () => tab.style.getPropertyValue("--sn-head");
            const first = head();
            props.onTitleChange("New title", "");
            window.dispatchEvent(new Event("resize"));
            expect(head()).toBe(first);
            expect(pose).toHaveBeenCalledTimes(1);
            tab.click();
            await manager.dock("one");
            expect(head()).not.toBe(first);
            expect(pose).toHaveBeenCalledTimes(2);
            delete editor.dataset.companion;
            await vi.waitFor(() => expect(tab.hasAttribute("data-companion-art")).toBe(false));
            expect(tab.title).toBe("New title");
        } finally { pose.mockRestore(); }
    });
    it("distinguishes closed, visible and docked panels", () => {
        const { manager, panel } = fixture();
        expect(manager.surface("missing")).toEqual({ kind: "in-app", state: "closed", pinned: false });
        manager.open("one");
        expect(manager.surface("one").state).toBe("visible");
        manager.dock("one");
        expect(manager.surface("one").state).toBe("docked");
        const icon = panel(0).host.querySelector(".sn-sticky-edge-tab .sn-title-icon")!;
        expect(icon.querySelector("use")?.getAttribute("href")).toBe("#iconFile");
        panel(0).props.onTitleChange("Note", "1f4cc");
        expect(icon.textContent).toBe("📌");
        expect(panel(0).host.querySelector(".sn-sticky-edge-tab__label")?.textContent).toBe("Note");
        panel(0).props.onTitleChange("Note", "");
        expect(icon.textContent).toBe("");
        expect(manager.list()).toEqual([{ id: "one" }]);
        manager.locate("one");
        expect(manager.surface("one").state).toBe("visible");
    });

    it.each(["left", "right"] as const)("lays out title rows on the %s and reserves a separate continuation row", (side) => {
        setI18n(zh);
        vi.stubGlobal("innerWidth", 1200);
        vi.stubGlobal("innerHeight", 136);
        try {
            const { manager, panel } = fixture({ read: () => undefined, write: vi.fn(),
                readDock: () => ({ side, offset: .5, displayId: 0 }) });
            manager.open("one");
            const { host, props } = panel(0);
            const tab = host.querySelector<HTMLButtonElement>(".sn-sticky-edge-tab")!;
            const lines = () => Array.from(tab.querySelectorAll(".sn-sticky-edge-tab__line"), (line) => line.textContent);
            const continuation = () => tab.querySelector(".sn-sticky-edge-tab__continuation");
            const title = "项目复盘·API v2";
            props.onTitleChange(title, "");
            expect(tab.dataset.dockSide).toBe(side);
            expect(tab.style.height).toBe("88px");
            expect(tab.title).toBe(title);
            expect(tab.getAttribute("aria-label")).toContain(title);
            expect(lines()).toEqual(["项", "目", "复", "盘"]);
            expect(continuation()?.textContent).toBe("…");

            vi.stubGlobal("innerHeight", 900);
            window.dispatchEvent(new Event("resize"));
            expect(tab.style.height).toBe("144px");
            expect(lines()).toEqual(["项", "目", "复", "盘", "API", "v2"]);
            expect(continuation()).toBeNull();

            props.onTitleChange("2026-11-23 发布窗口", "");
            expect(lines()).toEqual(["2026-11-23", "发", "布", "窗", "口"]);
            expect(continuation()).toBeNull();
        } finally { vi.unstubAllGlobals(); setI18n({}); }
    });

    it("publishes local dock and close actions and stops publishing after unsubscribe", () => {
        const { manager, panel } = fixture();
        const states: string[] = [];
        const stop = manager.subscribe(() => states.push(manager.surface("one").state));
        manager.open("one");
        panel(0).props.onDock();
        manager.locate("one");
        panel(0).props.onClose();
        expect(states).toEqual(["visible", "docked", "visible", "closed"]);
        expect(panel(0).host.isConnected).toBe(false);
        stop(); manager.open("two");
        expect(states).toHaveLength(4);
    });

    it.each([
        { side: "top", x: 8, y: 48, tabY: 48 },
        { side: "bottom", x: 832, y: 472, tabY: 856 },
    ])("collapses to the $side at the panel's horizontal center even at a corner", ({ side, x, y, tabY }) => {
        vi.stubGlobal("innerWidth", 1200);
        vi.stubGlobal("innerHeight", 900);
        try {
            const { manager, panel } = fixture();
            manager.open("one");
            const { editor, host, props } = panel(0);
            editor.parentElement!.getBoundingClientRect = () => new DOMRect(x, y, 360, 420);
            props.onDock();

            const tab = host.querySelector<HTMLButtonElement>(".sn-sticky-edge-tab")!;
            expect(tab.dataset.dockSide).toBe(side);
            expect(parseFloat(tab.style.top)).toBe(tabY);
            expect(parseFloat(tab.style.left) + parseFloat(tab.style.width) / 2).toBe(x + 180);
        } finally { vi.unstubAllGlobals(); }
    });

    it("collapses to the nearest side when there is still a gap to the bottom", () => {
        vi.stubGlobal("innerWidth", 1200);
        vi.stubGlobal("innerHeight", 900);
        try {
            const { manager, panel } = fixture();
            manager.open("one");
            const { editor, host, props } = panel(0);
            editor.parentElement!.getBoundingClientRect = () => new DOMRect(750, 469, 360, 420);
            props.onDock();

            const tab = host.querySelector<HTMLButtonElement>(".sn-sticky-edge-tab")!;
            expect(tab.dataset.dockSide).toBe("right");
        } finally { vi.unstubAllGlobals(); }
    });

    it("does not create panels through dock or locate actions", () => {
        const { manager } = fixture();
        const located = vi.fn(); window.addEventListener("sticky-note-locate", located);
        try {
            manager.dock("missing"); manager.locate("missing");
            expect(manager.surface("missing").state).toBe("closed");
            expect(rendering.mount).not.toHaveBeenCalled();
            expect(located).not.toHaveBeenCalled();
        } finally { window.removeEventListener("sticky-note-locate", located); }
    });

    it("removes a failed panel mount without publishing it as open and can retry", () => {
        const { manager, views } = fixture({ read: () => undefined, write: vi.fn() });
        const changed = vi.fn(); manager.subscribe(changed);
        rendering.mount.mockImplementationOnce(() => { throw new Error("mount failed"); });
        expect(() => manager.open("one")).toThrow("mount failed");
        expect(manager.surface("one").state).toBe("closed");
        expect(document.querySelector(".sn-sticky-panels")).toBeNull();
        expect(views.size).toBe(0);
        expect(changed).not.toHaveBeenCalled();
        manager.open("one");
        expect(manager.surface("one").state).toBe("visible");
        expect(changed).toHaveBeenCalledTimes(1);
    });

    it("locates an existing docked panel by raising it, focusing its editor and emitting its identity", () => {
        const { manager, panel } = fixture();
        manager.open("one"); manager.open("two"); manager.dock("one");
        const located = vi.fn(); window.addEventListener("sticky-note-locate", located);
        try {
            manager.locate("one");
            expect(manager.surface("one").state).toBe("visible");
            expect(Number(panel(0).host.style.zIndex)).toBeGreaterThan(Number(panel(1).host.style.zIndex));
            expect(document.activeElement).toBe(panel(0).editor);
            expect(located).toHaveBeenCalledTimes(1);
            expect((located.mock.calls[0][0] as CustomEvent).detail).toEqual({ id: "one", surface: "in-app" });
            expect(rendering.mount).toHaveBeenCalledTimes(2);
        } finally { window.removeEventListener("sticky-note-locate", located); }
    });

    it("docks and expands existing editors without remounting and publishes each resulting state", () => {
        const { manager, views, panel } = fixture();
        manager.open("one"); manager.open("two");
        const changed = vi.fn(); manager.subscribe(changed);
        manager.dock("one"); manager.dock("two");
        expect([manager.surface("one").state, manager.surface("two").state]).toEqual(["docked", "docked"]);
        manager.locate("one"); manager.locate("two");
        expect([manager.surface("one").state, manager.surface("two").state]).toEqual(["visible", "visible"]);
        expect(panel(0).editor.isConnected).toBe(true); expect(panel(1).editor.isConnected).toBe(true);
        expect(views.size).toBe(2); expect(rendering.mount).toHaveBeenCalledTimes(2);
        expect(rendering.unmount).not.toHaveBeenCalled(); expect(changed).toHaveBeenCalledTimes(4);
        manager.dispose();
        expect(manager.surface("one").state).toBe("closed"); expect(manager.surface("two").state).toBe("closed");
        expect(views.size).toBe(0); expect(rendering.unmount).toHaveBeenCalledTimes(2);
    });

    it("returns expanded panels to their original tab and keeps repeated docking quiet", () => {
        const { manager, panel } = fixture();
        manager.open("one"); manager.open("two"); panel(1).editor.focus();
        const changed = vi.fn(); manager.subscribe(changed);
        manager.dock("one");
        const tab = panel(0).host.querySelector(".sn-sticky-edge-tab");
        manager.dock("one");
        manager.locate("one"); panel(1).editor.focus();
        manager.dock("one");
        expect(panel(0).host.querySelector(".sn-sticky-edge-tab")).toBe(tab);
        expect(document.activeElement).toBe(panel(1).editor);
        expect(changed).toHaveBeenCalledTimes(3);
        expect(rendering.mount).toHaveBeenCalledTimes(2);
    });

    it("combines native and document fullscreen and blocks hover until the pointer leaves the restored tab", () => {
        const { manager, panel } = fixture();
        let fullscreenElement: HTMLElement | null = null;
        const fullscreen = Object.getOwnPropertyDescriptor(document, "fullscreenElement");
        Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => fullscreenElement });
        vi.useFakeTimers();
        try {
            manager.open("one"); manager.dock("one");
            const { host, editor } = panel(0);
            const tab = host.querySelector<HTMLButtonElement>(".sn-sticky-edge-tab")!;
            const anchor = tab.style.cssText;
            const pointer = { pointerType: "mouse", clientX: 5, clientY: 300 };
            const hover = () => host.dispatchEvent(new PointerEvent("pointerenter", pointer));
            hover(); vi.advanceTimersByTime(DOCK_ENTER_DELAY);
            expect(host.hasAttribute("data-dock-collapsed")).toBe(false);

            fullscreenElement = document.body;
            document.dispatchEvent(new Event("fullscreenchange"));
            expect(host.hidden).toBe(true);
            expect(tab.hidden).toBe(true);
            expect(host.hasAttribute("data-dock-collapsed")).toBe(true);
            tab.click(); hover(); vi.advanceTimersByTime(DOCK_ENTER_DELAY);
            expect(manager.surface("one").state).toBe("docked");

            manager.setFullscreen(true);
            fullscreenElement = null;
            document.dispatchEvent(new Event("fullscreenchange"));
            expect(host.hidden).toBe(true);
            manager.setFullscreen(false);
            expect(host.hidden).toBe(false);
            expect(tab.hidden).toBe(false);
            expect(tab.style.cssText).toBe(anchor);
            hover(); vi.advanceTimersByTime(DOCK_ENTER_DELAY);
            expect(tab.hidden).toBe(false);
            host.dispatchEvent(new PointerEvent("pointerleave", pointer));
            hover(); vi.advanceTimersByTime(DOCK_ENTER_DELAY);
            expect(tab.hidden).toBe(true);
            expect(panel(0).editor).toBe(editor);
            expect(rendering.mount).toHaveBeenCalledTimes(1);
        } finally {
            if (fullscreen) Object.defineProperty(document, "fullscreenElement", fullscreen);
            else Reflect.deleteProperty(document, "fullscreenElement");
            vi.useRealTimers();
        }
    });

    it("leaves the floating panel accessible if no vertical slot fits", () => {
        const { manager, panel } = fixture();
        vi.stubGlobal("innerHeight", 80);
        try {
            manager.open("one");
            expect(() => manager.dock("one")).toThrow();
            expect(manager.surface("one").state).toBe("visible");
            expect(panel(0).host.querySelector(".sn-sticky-edge-tab")).toBeNull();
        } finally { vi.unstubAllGlobals(); }
    });

    it("mounts at stored bounds and saves settled geometry separately from visibility", () => {
        vi.useFakeTimers();
        const original = { x: 120, y: 140, width: 400, height: 480 };
        const read = vi.fn(() => original), write = vi.fn();
        const { manager, panel } = fixture({ read, write });
        try {
            manager.open("one");
            expect(read).toHaveBeenCalledWith("one");
            expect(panel(0).props.initialBounds).toEqual(original);
            const changed = vi.fn(); manager.subscribe(changed);
            panel(0).props.onBoundsChange({ ...original, x: 140 });
            vi.advanceTimersByTime(100);
            panel(0).props.onBoundsChange({ ...original, x: 160 });
            vi.advanceTimersByTime(100);
            expect(write).not.toHaveBeenCalled();
            vi.advanceTimersByTime(50);
            expect(write).toHaveBeenCalledExactlyOnceWith("one", { ...original, x: 160 });
            expect(changed).not.toHaveBeenCalled();
        } finally { vi.useRealTimers(); }
    });

    it("flushes pending geometry when the renderer hides, a panel closes, or the manager disposes", () => {
        const write = vi.fn();
        const { manager, panel } = fixture({ read: () => undefined, write });
        const bounds = { x: 120, y: 140, width: 400, height: 480 };
        manager.open("one");
        panel(0).props.onBoundsChange(bounds);
        window.dispatchEvent(new Event("pagehide"));
        expect(write).toHaveBeenNthCalledWith(1, "one", bounds);
        panel(0).props.onBoundsChange({ ...bounds, x: 140 });
        manager.close("one");
        expect(write).toHaveBeenNthCalledWith(2, "one", { ...bounds, x: 140 });
        manager.open("two");
        panel(1).props.onBoundsChange({ ...bounds, height: 420 });
        manager.dispose();
        expect(write).toHaveBeenNthCalledWith(3, "two", { ...bounds, height: 420 });
    });

    it("restores dock tabs and assigns separate slots when multiple notes share an edge", () => {
        const readDock = vi.fn(() => ({ side: "top" as const, offset: .5, displayId: 0 }));
        const writeDock = vi.fn();
        const { manager, panel } = fixture({ read: () => undefined, write: vi.fn(), readDock, writeDock });
        manager.open("one"); manager.open("two", { focus: false });
        const first = panel(0).host.querySelector<HTMLButtonElement>(".sn-sticky-edge-tab")!;
        const second = panel(1).host.querySelector<HTMLButtonElement>(".sn-sticky-edge-tab")!;
        expect(first.dataset.dockSide).toBe("top");
        expect(first.style.top).toBe("48px");
        expect(first.getAttribute("aria-expanded")).toBe("false");
        expect(second.hidden).toBe(false);
        expect(second.style.top).toBe("48px");
        expect(Math.abs(parseFloat(first.style.left) - parseFloat(second.style.left))).toBeGreaterThanOrEqual(parseFloat(first.style.width));
        expect(second.getAttribute("aria-expanded")).toBe("false");
        expect(panel(1).editor.isConnected).toBe(true);
        expect(rendering.mount).toHaveBeenCalledTimes(2);
        expect(writeDock).not.toHaveBeenCalled();
    });
});
