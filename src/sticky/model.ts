import { isBlockId } from "@/utils/sql-util";
import { searchWords } from "@/utils/text-search";

// 文档属性保持稳定；独立插件只更换运行时与界面命名空间。
export const STICKY_MARK = "custom-home-sticky";
export const STICKY_STATE = "custom-home-sticky-state";
export const STICKY_COLOR = "custom-home-sticky-color";
export const STICKY_FONT = "custom-home-sticky-font";
/** 管理页置顶，与原生窗口 always-on-top 状态分别保存。 */
export const STICKY_MANAGER_PIN = "custom-home-sticky-manager-pin";
// Existing IDs, including lavender for Amethyst, are stored on note documents.
export const STICKY_COLORS = ["theme", "yellow", "orange", "red", "pink", "lavender", "blue", "teal", "green", "shell-gray", "rain-gray"] as const;
export const PAPER_COLORS = STICKY_COLORS.filter(color => color !== "theme");
export const COMPANION_GROUPS = [
    { name: "original", ids: ["bear", "dragon", "cat", "bunny", "fox"] },
    { name: "ai", ids: ["whale", "whalePot", "amber", "claude", "gpt"] },
] as const;
export type Companion = typeof COMPANION_GROUPS[number]["ids"][number];
export const COMPANIONS: readonly Companion[] = COMPANION_GROUPS.flatMap(group => [...group.ids] as Companion[]);
export function companionId(value: unknown): Companion | undefined {
    return COMPANIONS.find(id => id === value);
}
export const STICKY_COMPANION = "custom-home-sticky-companion";
export type StickyColor = typeof STICKY_COLORS[number];
export type StickyOpenMode = "in-app" | "floating" | "document";
export type RestorePolicy = "all" | "pinned" | "none" | "group";
export type RestoreOverride = "follow" | "always" | "never";
export interface StickyNote {
    id: string; title: string; summary: string; updated: string; hpath: string;
    notebookName?: string; created?: string; icon?: string;
    companion?: Companion; archived: boolean; color: StickyColor; fontSize: number | null;
    /** 文档标签与该文档正文内的标签。 */
    tags: string[];
    /** 仅文档自身的 tags 属性；不能用聚合 tags 写回文档。 */
    documentTags?: string[];
    /** 便签星标沿用已有属性，与原生窗口置顶独立。 */
    managerPinned?: boolean;
    /** 未标记的普通文档也能悬浮。 */
    isSticky: boolean;
}
export interface StickyTarget { notebook: string; parentId: string }
export interface Bounds { x: number; y: number; width: number; height: number }
// 宽度容纳完整工具栏，并为拖动区、贴边按钮和 Windows 标题栏按钮留出空间。
export const DEFAULT_STICKY_NOTE_SIZE = { width: 370, height: 380 } as const;
export const DOCK_SIDES = ["top", "right", "bottom", "left"] as const;
export type DockSide = typeof DOCK_SIDES[number];
export interface DockPosition { side: DockSide; offset: number; displayId: number }
export interface StickyWindowState {
    open: boolean; pinned: boolean; restore: RestoreOverride;
    normalBounds?: Bounds; dock?: DockPosition; lastFocused: number;
}

export function isArchivedSticky(note: StickyNote) {
    return note.isSticky && note.archived;
}

export function stickyColor(value: unknown): StickyColor {
    return STICKY_COLORS.includes(value as StickyColor) ? value as StickyColor : "theme";
}
export const DEFAULT_STICKY_FONT_SIZE = 13;
export function stickyFontSize(value: unknown, fallback = DEFAULT_STICKY_FONT_SIZE): number {
    if (value === null || value === "" || typeof value === "boolean") return fallback;
    const n = Number(value);
    return Number.isFinite(n) ? Math.min(32, Math.max(10, Math.round(n))) : fallback;
}
export function normalizeTarget(raw: unknown): StickyTarget {
    const value = (raw ?? {}) as Partial<StickyTarget>;
    return { notebook: isBlockId(value.notebook) ? value.notebook : "", parentId: isBlockId(value.parentId) ? value.parentId : "" };
}
export function normalizeDockPosition(raw: unknown): DockPosition | undefined {
    if (!raw || typeof raw !== "object") return;
    const { side, offset, displayId } = raw as Partial<DockPosition>;
    if (side === undefined || !DOCK_SIDES.includes(side) || typeof offset !== "number" || !Number.isFinite(offset) ||
        offset < 0 || offset > 1 || typeof displayId !== "number" || !Number.isInteger(displayId)) return;
    return { side, offset, displayId };
}
export function normalizeWindowState(raw: unknown, pinned = false): StickyWindowState {
    const value = (raw ?? {}) as Partial<StickyWindowState>;
    const b = value.normalBounds;
    const validBounds = b && [b.x, b.y, b.width, b.height].every(Number.isFinite) && b.width > 0 && b.height > 0;
    return {
        open: value.open === true, pinned: typeof value.pinned === "boolean" ? value.pinned : pinned,
        restore: value.restore === "always" || value.restore === "never" ? value.restore : "follow",
        normalBounds: validBounds ? { x: b.x, y: b.y, width: Math.max(280, b.width), height: Math.max(220, b.height) } : undefined,
        dock: normalizeDockPosition(value.dock),
        lastFocused: Number.isFinite(value.lastFocused) ? value.lastFocused : 0,
    };
}
export function shouldRestore(state: StickyWindowState, policy: RestorePolicy): boolean {
    if (!state.open || state.restore === "never" || policy === "group") return false;
    if (state.restore === "always") return true;
    return policy === "all" || (policy === "pinned" && state.pinned);
}
export function boundsOverlap(bounds: Bounds, area: Bounds): number {
    return Math.max(0, Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x))
        * Math.max(0, Math.min(bounds.y + bounds.height, area.y + area.height) - Math.max(bounds.y, area.y));
}
export function visibleBounds(bounds: Bounds, displays: Bounds[]): Bounds {
    let display = displays[0], bestOverlap = 0, totalOverlap = 0;
    if (!display) return bounds;
    for (const area of displays) {
        const overlap = boundsOverlap(bounds, area);
        if (overlap > bestOverlap) {
            display = area;
            bestOverlap = overlap;
        }
        totalOverlap += overlap;
    }
    // 正好跨在相邻屏幕之间的窗口可保留其位置。其余窗口收进重叠最大的屏幕。
    if (bestOverlap === bounds.width * bounds.height || totalOverlap === bounds.width * bounds.height) return { ...bounds };
    const width = Math.min(bounds.width, display.width), height = Math.min(bounds.height, display.height);
    return { x: Math.max(display.x, Math.min(bounds.x, display.x + display.width - width)),
        y: Math.max(display.y, Math.min(bounds.y, display.y + display.height - height)), width, height };
}
export function filterNotes(notes: StickyNote[], search: string, scope: string, selectedTags: readonly string[] = []): StickyNote[] {
    const words = searchWords(search);
    return notes.filter((note) => (scope === "all" || note.archived === (scope === "archived"))
        && selectedTags.every((tag) => note.tags.includes(tag))
        && words.every((word) => `${note.title}\n${note.summary}\n${note.tags.map((tag) => `#${tag}#`).join(" ")}`.toLocaleLowerCase().includes(word)))
        .sort((a, b) => b.updated.localeCompare(a.updated) || a.id.localeCompare(b.id));
}
