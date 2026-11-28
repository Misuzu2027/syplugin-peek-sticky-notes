import { companionInset, dockArt, paintCompanion } from "./companion-art";
import type { Companion } from "./model";
import { t } from "@/i18n";
import { layoutDockTitle, paintDockTitle } from "./dock-title";
import dockTitleStyles from "./dock-title.css?inline";
import type { DockDisplay, DockSide, DockTab } from "./edge-dock";
import { paintTitleIcon, stickyIcon } from "./icon-value";
import type { Bounds } from "./model";
import { nativeSurfaceColor, type NativeDesktop, type NativeDockWindow, type NativeDockWindowConstructor, type NativeWindow } from "./native";

export interface DockAppearance { companion?: Companion | null; title?: string; color?: string; icon?: string }
type DockTimers = Pick<typeof globalThis, "setTimeout" | "clearTimeout">;
export const NATIVE_DOCK_MOTION_DURATION = 145;

/** Use the desktop renderer's Node timers when the owner window is in the background. */
export function nativeDockTimers(): DockTimers {
    try {
        const host = window as unknown as { require?: (name: string) => Partial<DockTimers> | undefined };
        const timers = host.require?.("node:timers");
        if (typeof timers?.setTimeout === "function" && typeof timers.clearTimeout === "function") {
            return { setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout };
        }
    } catch { /* The host may not expose Node timers. */ }
    return globalThis;
}

// 独立吸附页没有思源的 SVG 图标库。
const titleIcon = `<span class="document-icon" aria-hidden="true"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><path d="M4 1.5h5l3.5 3.5v8.5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-11a1 1 0 0 1 1-1Z M9 1.5V5h3.5"/></svg></span>`;
const page = `<!doctype html>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: http: https:; style-src 'unsafe-inline'">
<style>
    @property --motion-paper-opacity { syntax: "<number>"; inherits: true; initial-value: 0; }
    html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; }
    [hidden] { display: none !important; }
    button, #motion-grip {
        width: 100%; height: 100%; box-sizing: border-box; min-width: 0; min-height: 0;
        display: flex; align-items: center; justify-content: center; gap: 5px; padding: var(--sn-dock-tab-padding, 5px);
        background: color-mix(in srgb, var(--paper) 92%, var(--ink)); color: var(--ink);
        border: 1px solid color-mix(in srgb, var(--paper) 76%, var(--ink));
        font: 600 12px/1.15 system-ui, sans-serif; cursor: pointer; user-select: none;
    }
    #edge-tab { position: relative; }
    button[aria-expanded="true"], button:hover, #motion-grip[data-hovered="true"] { background: var(--paper); }
    button:focus-visible { outline: 2px solid currentColor; outline-offset: -4px; }
    [data-side=left] { border-radius: 0 8px 8px 0; }
    [data-side=right] { border-radius: 8px 0 0 8px; }
    [data-side=top] { border-radius: 0 0 8px 8px; }
    [data-side=bottom] { border-radius: 8px 8px 0 0; }
    .document-icon { display: inline-grid; place-items: center; flex: none; width: 1em; height: 1em; line-height: 1;
        font-family: "Segoe UI Emoji", "Apple Color Emoji", sans-serif; }
    .document-icon svg, .document-icon img { width: 100%; height: 100%; object-fit: contain; }
    .title { min-width: 0; min-height: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    #dock-motion-frame {
        position: absolute; inset: 0; overflow: hidden; background: var(--paper); color: var(--ink);
        will-change: clip-path; pointer-events: none;
    }
    #motion-paper {
        position: absolute; overflow: hidden; background: var(--paper);
        opacity: var(--motion-paper-opacity);
    }
    #motion-paper > img { width: 100%; height: 100%; display: block; }
    #motion-caption {
        display: flex; align-items: center; gap: 6px;
        padding: 13px 14px; border-bottom: 1px solid color-mix(in srgb, var(--ink) 14%, transparent);
        background: color-mix(in srgb, var(--paper) 94%, var(--ink));
        font: 600 13px/1.5 system-ui, sans-serif; white-space: nowrap; text-overflow: ellipsis; overflow: hidden;
    }
    #motion-grip { position: absolute; }
    ${dockTitleStyles}
</style>
<button id="edge-tab" type="button" hidden>${titleIcon}<span class="title sn-sticky-edge-tab__label"></span></button>
<div id="dock-motion-frame" hidden aria-hidden="true">
    <div id="motion-grip">${titleIcon}<span class="title sn-sticky-edge-tab__label"></span></div>
    <div id="motion-paper"><img alt="" hidden><div id="motion-caption">${titleIcon}<span class="title"></span></div></div>
</div>`;

export function nativeDockAvailable(native: NativeDesktop): native is NativeDesktop & { BrowserWindow: NativeDockWindowConstructor } {
    return (native.process.platform === "win32" || native.process.platform === "darwin")
        && typeof native.BrowserWindow === "function" && typeof native.screen.getCursorScreenPoint === "function";
}

export function desktopDockDisplays(native: NativeDesktop): DockDisplay[] {
    const displays = native.screen.getAllDisplays();
    const result = displays.map((display, index) => ({
        id: display.id ?? -1000 - index, bounds: display.bounds ?? display.workArea, workArea: display.workArea,
    }));
    const screen = native.screen;
    if (native.process.platform !== "win32" || !screen.dipToScreenRect || displays.length < 2) return result;
    try {
        const converted = result.map((display) => screen.dipToScreenRect!(null, display.bounds));
        if (converted.every((bounds, index) => {
            const scale = displays[index].scaleFactor;
            const dip = result[index].bounds;
            return [bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite) && bounds.width > 0 && bounds.height > 0
                && (!scale || Math.abs(bounds.width - dip.width * scale) <= 2 && Math.abs(bounds.height - dip.height * scale) <= 2);
        })) return result.map((display, index) => ({ ...display, seamBounds: converted[index] }));
    } catch { /* 旧版 Electron 或显示器正在切换时使用 DIP 布局。 */ }
    return result;
}

export function createNativeDockTab(native: NativeDesktop, layout: DockTab, title: string): NativeDockWindow | undefined {
    if (!nativeDockAvailable(native)) return;
    return new native.BrowserWindow({
        // On Windows the thick frame adds a system fade on top of the dock animation.
        ...layout.bounds, show: false, frame: false, thickFrame: false, transparent: true, hasShadow: false,
        skipTaskbar: true, alwaysOnTop: true, resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
        title, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
    });
}

/** Windows can enforce a larger non-client minimum for the frameless window. */
export function alignNativeDockTab(tab: NativeDockWindow, layout: DockTab): DockTab {
    const actual = tab.getBounds();
    const { bounds: placement, side, workArea } = layout;
    const { width, height } = actual;
    const right = workArea.x + workArea.width;
    const bottom = workArea.y + workArea.height;
    const x = side === "right" ? right - width : Math.max(workArea.x, Math.min(placement.x, right - width));
    const y = side === "bottom" ? bottom - height : Math.max(workArea.y, Math.min(placement.y, bottom - height));
    const bounds = { x, y, width, height };
    if (x !== actual.x || y !== actual.y) tab.setBounds(bounds);
    return { ...layout, bounds };
}

export function loadNativeDockTab(tab: NativeDockWindow): Promise<void> {
    return tab.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(page));
}

export async function waitForNativeDockPaint(win: NativeWindow): Promise<unknown> {
    if (win.isDestroyed()) return;
    return win.webContents?.executeJavaScript?.("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))");
}

export async function prepareRestoredDockFrame(win: NativeWindow, timers: DockTimers): Promise<boolean> {
    if (win.isDestroyed()) return false;
    const content = win.webContents;
    if (!content?.executeJavaScript) return false;
    const deadline = 400;
    let resumeThrottling = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
        // Electron pauses animation frames in hidden windows. Let the initial editor layout run once.
        if (!win.isVisible() && content.getBackgroundThrottling?.() && content.setBackgroundThrottling) {
            content.setBackgroundThrottling(false);
            resumeThrottling = true;
        }
        const frame = content.executeJavaScript(`new Promise(resolve => {
            const note = document.querySelector(".sn-sticky[data-window-chrome='true']");
            if (!note) { resolve(false); return; }
            let frame = 0;
            const finish = (ready) => {
                observer.disconnect();
                cancelAnimationFrame(frame);
                clearTimeout(timeout);
                resolve(ready);
            };
            const check = () => {
                if (!note.querySelector("[data-sticky-editor-ready], .sn-sticky__error")) return;
                observer.disconnect();
                frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => finish(true)); });
            };
            const observer = new MutationObserver(check);
            const timeout = setTimeout(() => finish(false), ${deadline});
            observer.observe(note, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-sticky-editor-ready"] });
            check();
        })`);
        return await Promise.race([frame, new Promise<false>((resolve) => {
            timeout = timers.setTimeout(() => resolve(false), deadline + 50);
        })]) === true;
    } catch {
        return false;
    } finally {
        if (timeout !== undefined) timers.clearTimeout(timeout);
        if (resumeThrottling) {
            try { if (!win.isDestroyed()) content.setBackgroundThrottling?.(true); } catch { /* Window closed during layout. */ }
        }
    }
}

export async function clearNativeDockMotion(overlay: NativeDockWindow): Promise<void> {
    await overlay.webContents.executeJavaScript(`(() => {
        const frame = document.getElementById("dock-motion-frame");
        frame.hidden = true;
        for (const animation of frame.getAnimations()) animation.cancel();
        frame.querySelector("#motion-paper > img").removeAttribute("src");
    })()`);
    await waitForNativeDockPaint(overlay);
}

function tabAppearance(appearance: DockAppearance) {
    const title = appearance.title || t("sticky.manager");
    const paper = nativeSurfaceColor(appearance.color ?? "") ?? "#f7e6b5";
    const channels = [1, 3, 5].map((index) => parseInt(paper.slice(index, index + 2), 16) / 255);
    const luminance = channels.map((value) => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
    const ink = luminance[0] * .2126 + luminance[1] * .7152 + luminance[2] * .0722 > .179 ? "#151515" : "#ffffff";
    const label = t("sticky.dock.open", { title });
    return { title, label, paper, ink };
}

function nativeTitleIcon(value: string | undefined) {
    const icon = stickyIcon(value);
    if (!icon?.src?.startsWith("/")) return icon;
    const origin = globalThis.location?.origin;
    return origin && origin !== "null" ? { src: new URL(icon.src, origin).href } : undefined;
}

export function renderNativeDockTab(tab: NativeDockWindow, layout: DockTab, appearance: DockAppearance, expanded: boolean, low = false): Promise<unknown> {
    const { title, label, paper, ink } = tabAppearance(appearance);
    const inset = companionInset(layout.bounds.height);
    const values = JSON.stringify({ title, label, paper, ink, icon: nativeTitleIcon(appearance.icon), side: layout.side, inset,
        art: dockArt(appearance.companion ?? undefined, low), rows: layoutDockTitle(title, layout.side, layout.bounds.height - (appearance.companion ? 2 * inset : 0)), expanded: String(expanded) });
    return tab.webContents.executeJavaScript(`(({ title, label, icon, side, paper, ink, expanded, rows, art, inset }, paintIcon, paintTitle, paintArt) => {
        const button = document.getElementById("edge-tab");
        paintArt(button, art, inset);
        button.dataset.side = side;
        button.style.setProperty("--paper", paper);
        button.style.setProperty("--ink", ink);
        button.setAttribute("aria-label", label);
        button.setAttribute("aria-expanded", expanded);
        button.title = title;
        paintTitle(button.querySelector(".title"), title, rows);
        paintIcon(button.querySelector(".document-icon"), icon);
    })(${values}, ${paintTitleIcon}, ${paintDockTitle}, ${paintCompanion})`);
}

export function setNativeDockTabVisible(tab: NativeDockWindow, visible: boolean): Promise<unknown> {
    return tab.webContents.executeJavaScript(`((visible) => {
        document.getElementById("edge-tab").hidden = !visible;
    })(${visible})`);
}

export function showNativeDockPreview(win: NativeWindow, side: DockSide | undefined, appearance?: DockAppearance, committed = false) {
    const values = JSON.stringify({ side: side ?? "", committed, ...tabAppearance(appearance ?? {}) });
    return win.webContents?.executeJavaScript?.(`(({ side, paper, ink, committed }) => {
        let overlay = document.getElementById("sn-native-dock-preview");
        if (!side && !overlay) return;
        const alreadyVisible = overlay?.dataset.dockSide === side && getComputedStyle(overlay).opacity === "1";
        if (!overlay) {
            overlay = document.createElement("div");
            overlay.id = "sn-native-dock-preview";
            overlay.setAttribute("aria-hidden", "true");
            overlay.style.cssText = "position:fixed;inset:0;z-index:2147483647;pointer-events:none;opacity:0;border-radius:inherit;transition:opacity 100ms ease;";
            document.body.append(overlay);
        }
        overlay.dataset.dockSide = side;
        const tint = "color-mix(in srgb, " + paper + " 55%, " + ink + ")";
        overlay.style.background = "color-mix(in srgb, " + tint + " 18%, transparent)";
        overlay.style.boxShadow = "inset 0 0 0 2px color-mix(in srgb, " + tint + " 48%, transparent)";
        if (committed) overlay.style.transition = "none";
        overlay.style.opacity = side ? "1" : "0";
        return alreadyVisible;
    })(${values})`).catch(() => { /* The note may close before the renderer receives the preview. */ });
}

export function clearNativeDockPreview(win: NativeWindow): void {
    void win.webContents?.executeJavaScript?.('document.getElementById("sn-native-dock-preview")?.remove()')
        .catch(() => { /* The note may already be closing. */ });
}

export async function nativeDockDropSnapshot(win: NativeWindow, side: DockSide, appearance: DockAppearance, timers: DockTimers) {
    const alreadyVisible = await showNativeDockPreview(win, side, appearance, true);
    if (!alreadyVisible) await waitForNativeDockPaint(win);
    if (win.isDestroyed() || !win.isVisible()) return;
    return nativeDockSnapshot(win, timers);
}

export async function nativeDockSnapshot(win: NativeWindow, timers: DockTimers = globalThis): Promise<string | undefined> {
    const content = win.webContents;
    if (!content?.capturePage) return;
    let cancel = () => {};
    try {
        const capture = content.capturePage(undefined, { stayHidden: true });
        const image = await Promise.race([capture, new Promise<undefined>((resolve) => {
            const timer = timers.setTimeout(resolve, 90);
            cancel = () => timers.clearTimeout(timer);
        })]);
        if (image && !image.isEmpty()) {
            const data = image.toDataURL();
            if (data.startsWith("data:image/png;base64,")) return data;
        }
    } catch { /* The color and title still represent a protected or closing note. */ }
    finally { cancel(); }
}

export function nativeDockMotionCanvas(from: Bounds, to: Bounds, area: Bounds): Bounds {
    const x = Math.max(area.x, Math.min(from.x, to.x));
    const y = Math.max(area.y, Math.min(from.y, to.y));
    const right = Math.min(area.x + area.width, Math.max(from.x + from.width, to.x + to.width));
    const bottom = Math.min(area.y + area.height, Math.max(from.y + from.height, to.y + to.height));
    return { x, y, width: right - x, height: bottom - y };
}

const gripCorners: Record<DockSide, string> = {
    left: "0px 8px 8px 0px", right: "8px 0px 0px 8px", top: "0px 0px 8px 8px", bottom: "8px 8px 0px 0px",
};

function motionClip(canvas: Bounds, bounds: Bounds, corners: string): string {
    const insets = [bounds.y - canvas.y, canvas.x + canvas.width - bounds.x - bounds.width,
        canvas.y + canvas.height - bounds.y - bounds.height, bounds.x - canvas.x];
    return `inset(${insets.map((value) => `${Math.max(0, value)}px`).join(" ")} round ${corners})`;
}

export function prepareNativeDockMotion(overlay: NativeDockWindow, layout: DockTab, canvas: Bounds, from: Bounds, to: Bounds,
    expanded: boolean, appearance: DockAppearance, snapshot?: string, low = false): Promise<unknown> {
    const relativeRect = ({ x, y, width, height }: Bounds) => ({ left: x - canvas.x, top: y - canvas.y, width, height });
    const { title, paper, ink } = tabAppearance(appearance);
    const inset = companionInset(layout.bounds.height);
    const values = JSON.stringify({ title, paper, ink, icon: nativeTitleIcon(appearance.icon), side: layout.side, snapshot,
        art: dockArt(appearance.companion ?? undefined, low), inset,
        rows: layoutDockTitle(title, layout.side, layout.bounds.height - (appearance.companion ? 2 * inset : 0)),
        clipStart: motionClip(canvas, from, expanded ? gripCorners[layout.side] : "9px"),
        clipEnd: motionClip(canvas, to, expanded ? "9px" : gripCorners[layout.side]),
        grip: relativeRect(layout.bounds), content: relativeRect(expanded ? to : from), expanded });
    return overlay.webContents.executeJavaScript(`(async ({ side, title, icon, paper, ink, snapshot, clipStart, clipEnd, grip, content, expanded, rows, art, inset }, paintIcon, paintTitle, paintArt) => {
        const frame = document.getElementById("dock-motion-frame");
        const shell = document.getElementById("motion-paper");
        const image = shell.querySelector(":scope > img");
        const caption = document.getElementById("motion-caption");
        const label = document.getElementById("motion-grip");
        const setRect = (element, rect) => {
            Object.entries(rect).forEach(([key, value]) => { element.style[key] = value + "px"; });
        };
        frame.style.setProperty("--paper", paper);
        frame.style.setProperty("--ink", ink);
        frame.style.setProperty("--motion-paper-opacity", expanded ? "0" : "1");
        frame.style.clipPath = clipStart;
        frame.dataset.clipEnd = clipEnd;
        setRect(shell, content);
        image.hidden = true;
        caption.hidden = false;
        caption.querySelector(".title").textContent = title;
        paintIcon(caption.querySelector(".document-icon"), icon);
        paintArt(label, art, inset);
        label.dataset.side = side;
        label.dataset.hovered = String(expanded);
        paintTitle(label.querySelector(".title"), title, rows);
        paintIcon(label.querySelector(".document-icon"), icon);
        setRect(label, grip);
        if (snapshot) {
            image.src = snapshot;
            let timer;
            const deadline = new Promise(resolve => { timer = setTimeout(() => resolve(false), 25); });
            const decoded = await Promise.race([image.decode().then(() => true, () => false), deadline]);
            clearTimeout(timer);
            image.hidden = !decoded;
            caption.hidden = decoded;
            if (!decoded) image.removeAttribute("src");
        }
    })(${values}, ${paintTitleIcon}, ${paintDockTitle}, ${paintCompanion})`);
}

export async function revealNativeDockMotion(overlay: NativeDockWindow): Promise<void> {
    await overlay.webContents.executeJavaScript(`(() => {
        const frame = document.getElementById("dock-motion-frame");
        frame.hidden = false;
    })()`);
    await waitForNativeDockPaint(overlay);
}

export function playNativeDockMotion(overlay: NativeDockWindow): Promise<unknown> {
    return overlay.webContents.executeJavaScript(`((duration) => {
        const frame = document.getElementById("dock-motion-frame");
        const paperOpacity = frame.style.getPropertyValue("--motion-paper-opacity");
        if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) duration = 0;
        // The grip stays opaque behind the paper. Both changes follow the same progress.
        return frame.animate([
            { clipPath: frame.style.clipPath, "--motion-paper-opacity": paperOpacity },
            { clipPath: frame.dataset.clipEnd, "--motion-paper-opacity": paperOpacity === "1" ? "0" : "1" },
        ], { duration, fill: "forwards", easing: "cubic-bezier(.33, 1, .68, 1)" }).finished.then(() => undefined);
    })(${NATIVE_DOCK_MOTION_DURATION})`);
}
