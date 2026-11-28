import { getFrontend } from "siyuan";
import { boundsOverlap, type Bounds } from "./model";

export interface NativeWindow {
    id: number;
    webContents?: NativeWebContents;
    isDestroyed(): boolean; isMinimized(): boolean; isVisible(): boolean; isFocused(): boolean; isAlwaysOnTop(): boolean;
    show(): void; showInactive?(): void; hide(): void; focus(): void; blur?(): void; restore(): void; close(): void;
    moveTop(): void;
    getNativeWindowHandle?(): Uint8Array;
    getBackgroundColor?(): string; setBackgroundColor?(color: string): void;
    setAlwaysOnTop(pinned: boolean, level?: "normal" | "floating" | "pop-up-menu"): void; setBounds(bounds: Bounds): void; getBounds(): Bounds; getNormalBounds(): Bounds;
    setMinimumSize(width: number, height: number): void;
    isMaximized(): boolean; isFullScreen(): boolean; isSnapped?(): boolean; maximize(): void; unmaximize(): void; setFullScreen?(enabled: boolean): void;
    isMinimizable?(): boolean; setMinimizable?(enabled: boolean): void;
    on(event: string, listener: (...args: unknown[]) => void): void;
    prependListener?(event: string, listener: (...args: unknown[]) => void): void;
    removeListener(event: string, listener: (...args: unknown[]) => void): void;
}
export interface NativeWebContents {
    getURL(): string;
    on?(event: string, listener: (...args: unknown[]) => void): void;
    removeListener?(event: string, listener: (...args: unknown[]) => void): void;
    executeJavaScript?(source: string): Promise<unknown>;
    getBackgroundThrottling?(): boolean;
    setBackgroundThrottling?(allowed: boolean): void;
    capturePage?(rect?: Bounds, options?: { stayHidden: boolean }): Promise<{ isEmpty(): boolean; toDataURL(): string }>;
}
export interface NativeDockWindow extends NativeWindow {
    webContents: NativeWebContents & { executeJavaScript(source: string): Promise<unknown> };
    loadURL(url: string): Promise<void>;
    setIgnoreMouseEvents?(ignore: boolean): void;
    destroy(): void;
}
interface NativeWindowLookup {
    fromId(id: number): NativeWindow | null;
    getAllWindows(): NativeWindow[];
}
export type NativeDockWindowConstructor = NativeWindowLookup & (new (options: Bounds & {
    show: false; frame: false; thickFrame: false; transparent: true; hasShadow: false; skipTaskbar: true; alwaysOnTop: true;
    resizable: false; minimizable: false; maximizable: false; fullscreenable: false; title: string;
    webPreferences: { sandbox: true; contextIsolation: true; nodeIntegration: false; backgroundThrottling: false };
}) => NativeDockWindow);
export interface NativeDesktop {
    getCurrentWindow(): NativeWindow;
    BrowserWindow: NativeWindowLookup | NativeDockWindowConstructor;
    screen: { getAllDisplays(): NativeDisplay[]; getDisplayMatching?(bounds: Bounds): NativeDisplay;
        getCursorScreenPoint?(): Pick<Bounds, "x" | "y">; getDisplayNearestPoint?(point: Pick<Bounds, "x" | "y">): NativeDisplay;
        dipToScreenRect?(window: null, rect: Bounds): Bounds;
        on?(event: string, listener: () => void): void; removeListener?(event: string, listener: () => void): void };
    app: { on(event: string, listener: () => void): void; removeListener(event: string, listener: () => void): void };
    process: { pid: number; platform: string; versions?: { electron?: string } };
}
export interface NativeDisplay { id?: number; label?: string; bounds?: Bounds; workArea: Bounds; scaleFactor?: number }

/** 跨屏时以最大可见面积确定所在显示器，不依赖枚举顺序。 */
export function nativeWindowDisplay(win: NativeWindow, displays: NativeDisplay[]): string | undefined {
    try {
        if (win.isDestroyed()) return;
        const bounds = win.isMinimized() ? win.getNormalBounds() : win.getBounds();
        let best: NativeDisplay | undefined, area = 0, index = -1;
        displays.forEach((display, candidate) => {
            const overlap = boundsOverlap(bounds, display.workArea);
            if (overlap > area) { best = display; area = overlap; index = candidate; }
        });
        if (best) return best.label?.trim() || String(best.id ?? index + 1);
    } catch { /* 显示器变更或远程窗口销毁时不猜测屏幕归属。 */ }
}

/** 最大化、全屏和最小化的过渡事件不能覆盖已保存的普通窗口尺寸。 */
export function readNormalBounds(win: NativeWindow): Bounds | undefined {
    try {
        if (win.isDestroyed() || win.isMaximized() || win.isFullScreen() || win.isMinimized()) return;
        const bounds = win.getNormalBounds();
        if (![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite) || bounds.width <= 0 || bounds.height <= 0) return;
        return { ...bounds };
    } catch {
        // 远程窗口可能在检查后已关闭，此时继续保留上次的有效尺寸。
        return;
    }
}

/** 取消置顶后保留可见窗口的前后关系，不通过激活窗口来抢回焦点。 */
export function setWindowPinned(win: NativeWindow, pinned: boolean, platform: string): void {
    if (win.isDestroyed()) return;
    const keepVisible = !pinned && win.isAlwaysOnTop() && win.isVisible() && !win.isMinimized();
    // 与思源建窗的层级一致；Windows 的 floating 层可能被任务栏等系统窗口压住。
    win.setAlwaysOnTop(pinned, pinned ? (platform === "win32" ? "pop-up-menu" : "floating") : "normal");
    if (keepVisible) win.moveTop();
}

/** computedStyle 可能使用现代 color(srgb)；原生背景统一接收不透明 RGB。 */
export function nativeSurfaceColor(cssColor: string): string | undefined {
    const value = cssColor.trim().toLowerCase();
    if (/^#[\da-f]{6}$/.test(value)) return value;
    if (/^#[\da-f]{3}$/.test(value)) return "#" + [...value.slice(1)].map((digit) => digit + digit).join("");
    const rgb = /^rgba?\((.*)\)$/.exec(value);
    const srgb = /^color\(\s*srgb\s+([^()]*)\)$/.exec(value);
    if (!rgb && !srgb) return;
    let channels: string[], alpha: string | undefined;
    if (rgb && rgb[1].includes(",")) {
        const parts = rgb[1].split(",").map((part) => part.trim());
        if (parts.length !== 3 && parts.length !== 4) return;
        channels = parts.slice(0, 3); alpha = parts[3];
    } else {
        const parts = (rgb?.[1] ?? srgb![1]).split("/");
        if (parts.length > 2) return;
        channels = parts[0].trim().split(/\s+/); alpha = parts[1]?.trim();
    }
    const number = (part: string, scale: number) => {
        const percent = part.endsWith("%");
        const raw = percent ? part.slice(0, -1) : part;
        if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/.test(raw)) return NaN;
        return percent ? Number(raw) / 100 * scale : Number(raw);
    };
    if (channels.length !== 3 || (alpha !== undefined && number(alpha, 1) !== 1)) return;
    const scale = srgb ? 1 : 255;
    const values = channels.map((part) => number(part, scale));
    if (values.some((channel) => !Number.isFinite(channel) || channel < 0 || channel > scale)) return;
    return "#" + values.map((channel) => Math.round(channel / scale * 255).toString(16).padStart(2, "0")).join("");
}

/** 同步网页与原生背景，系统边框由窗口管理器单独处理。 */
export function setNativeSurfaceColor(win: NativeWindow, cssColor: string): void {
    const color = nativeSurfaceColor(cssColor);
    if (!color) return;
    try {
        if (!win.isDestroyed()) win.setBackgroundColor?.(color);
    } catch { /* 窗口可能在跨进程调用时已关闭。 */ }
}

/** Electron 只在原生桌面提供，不能让浏览器打包或加载原生模块。 */
export function nativeDesktop(): NativeDesktop | undefined {
    if (getFrontend() !== "desktop" && getFrontend() !== "desktop-window") return;
    try {
        const host = window as unknown as { require?: (name: string) => NativeDesktop };
        return host.require?.("@electron/remote");
    } catch (error) { console.error("[syplugin-peek-sticky-notes] native window unavailable", error); }
}
