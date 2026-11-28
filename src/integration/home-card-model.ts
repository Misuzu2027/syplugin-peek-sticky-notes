import type { PluginContext } from "@/context";
import type { QueryState } from "@/data/query-runtime";
import { t } from "@/i18n";
import type { DocumentOpenModifiers } from "@/sticky/document-open";
import { sortNotes } from "@/sticky/manager-model";
import { filterNotes, type StickyNote } from "@/sticky/model";
import { stickySurfaceForClick, type StickySurface, type StickySurfaceKind } from "@/sticky/management";
import { readThrownMessage } from "@/utils/thrown-message";
import type { HomeConfig, HomeConfigResult, HomeRefreshReason } from "./home-api";

export const HOME_CARD_SCOPES = ["active", "archived", "all"] as const;
export const HOME_CARD_STATES = ["all", "visible", "docked", "closed", "pinned"] as const;
export type StickyHomeConfig = {
    search: string; scope: string; state: string; view: StickySurfaceKind;
    starred: boolean; showSummary: boolean;
};
type GlobalAction = "manager" | "settings" | "create";
type NoteAction = "document" | "openSticky" | "show" | "dock" | "close" | "pin" | "unpin";
type ActionOptions = { noteId?: string; modifiers?: DocumentOpenModifiers };
const DEFAULT_FILTERS = { search: "", scope: "active", state: "all", starred: false };

/** 首页各卡片独立保存筛选，窗口能力则按当前思源前端读取，不能沿用另一设备的桌面状态。 */
export function readHomeCardConfig(config: HomeConfig, desktop: boolean): StickyHomeConfig {
    return {
        search: typeof config.search === "string" ? config.search : DEFAULT_FILTERS.search,
        scope: HOME_CARD_SCOPES.some((value) => value === config.scope) ? String(config.scope) : DEFAULT_FILTERS.scope,
        state: HOME_CARD_STATES.some((value) => value === config.state) && (desktop || config.state !== "pinned") ? String(config.state) : DEFAULT_FILTERS.state,
        view: config.view === "desktop" && desktop ? "desktop" : "in-app",
        starred: config.starred === true,
        showSummary: config.showSummary !== false,
    };
}

/** 未打开要求两种视图都关闭；置顶不能把关闭前残留的窗口标志当成有效窗口。 */
export function matchesHomeCardState(surfaces: StickySurface[], state: string): boolean {
    if (state === "all") return true;
    if (state === "closed") return surfaces.every((surface) => surface.state === "closed");
    if (state === "pinned") return surfaces.some((surface) => surface.state !== "closed" && surface.pinned);
    return surfaces.some((surface) => surface.state === state);
}

/**
 * 只保存卡片业务状态，不描述宿主控件。查询订阅沿用 StickyResources，窗口通知只重算内存筛选，
 * 避免每次展开、吸附或置顶都重新读取文档正文。
 */
export class StickyHomeCardModel {
    private config: StickyHomeConfig;
    private notes: StickyNote[] = [];
    private query: QueryState<StickyNote[]> = { status: "loading", refreshing: false, stale: false };
    private actionError = "";
    private busy = false;
    private blocked = false;
    private disposed = false;
    private rowState?: { rows: StickyNote[]; surfaces: Record<string, StickySurface[]> };
    private readonly listeners = new Set<() => void>();
    private readonly stops: (() => void)[] = [];

    constructor(private readonly ctx: PluginContext, config: HomeConfig) {
        this.config = readHomeCardConfig(config, ctx.sticky.windows.mobile || ctx.sticky.windows.supported);
        try {
            this.stops.push(ctx.resources.watch(ctx.sticky.service.source, { itemId: "", values: {}, limit: 0 }, (next) => {
                if (this.disposed) return;
                // 后台刷新的通知可能携带同一份数据，只有结果实际变化才重算行。
                this.query = next;
                if (next.data !== undefined && this.notes !== next.data) {
                    this.notes = next.data;
                    this.rowState = undefined;
                }
                this.notify();
            }));
            if (!ctx.sticky.windows.mobile) this.stops.push(ctx.sticky.windows.subscribe(() => {
                if (this.disposed) return;
                this.rowState = undefined;
                this.notify();
            }));
        } catch (error) { this.dispose(); throw error; }
    }

    subscribe(listener: () => void): () => void {
        if (this.disposed) return () => {};
        this.listeners.add(listener);
        return () => { this.listeners.delete(listener); };
    }

    getState() {
        const { rows, surfaces } = this.getRows();
        return {
            ...this.config, rows, surfaces, busy: this.busy, blocked: this.blocked,
            mobile: this.ctx.sticky.windows.mobile,
            state: this.ctx.sticky.windows.mobile ? "all" : this.config.state,
            desktop: this.ctx.sticky.windows.supported,
            loading: this.query.status === "loading" && !this.notes.length,
            refreshing: this.query.refreshing || this.query.status === "loading" && Boolean(this.notes.length),
            stale: this.query.stale,
            error: this.actionError || (this.query.error ? readThrownMessage(this.query.error, t("sticky.failed")) : ""),
        };
    }

    change<K extends keyof StickyHomeConfig>(key: K, value: StickyHomeConfig[K]): void {
        this.updateConfig({ [key]: value });
    }

    clearFilters(): void {
        this.updateConfig(DEFAULT_FILTERS);
    }

    setInteractionBlocked(blocked: boolean): void {
        if (this.disposed || this.blocked === blocked) return;
        this.blocked = blocked; this.notify();
    }

    async action(action: GlobalAction | NoteAction, options: ActionOptions = {}): Promise<void> {
        if (this.disposed || this.busy || this.blocked) return;
        const { sticky } = this.ctx;
        const { view } = this.config;
        let run: (() => void | Promise<void>) | undefined;
        if (action === "manager") run = () => this.ctx.openManager();
        else if (action === "settings") run = () => this.ctx.openSettings("sticky");
        else if (action === "create") run = () => sticky.create(sticky.windows.mobile ? "document" : view === "desktop" ? "floating" : "in-app");
        else run = this.resolveNoteAction(action, options);
        if (!run) return;
        await this.run(run);
    }

    async editNote(id: string, operation: (note: StickyNote, sticky: PluginContext["sticky"]) => void | Promise<void>): Promise<void> {
        if (this.disposed || this.blocked || this.busy) return;
        const note = this.getRows().rows.find((row) => row.id === id);
        const { sticky } = this.ctx;
        if (!note || !sticky.windows.mobile && !matchesHomeCardState(sticky.windows.surfaces(id), this.config.state)) return;
        await this.run(() => operation(note, sticky));
    }

    reportError(error: unknown): void {
        if (this.disposed) return;
        this.actionError = readThrownMessage(error, t("sticky.failed"));
        this.notify();
    }

    private async run(run: () => void | Promise<void>): Promise<void> {
        this.busy = true; this.actionError = ""; this.notify();
        try { await run(); }
        catch (error) { if (!this.disposed) this.actionError = readThrownMessage(error, t("sticky.failed")); }
        finally { if (!this.disposed) { this.busy = false; this.notify(); } }
    }

    refresh(reason: HomeRefreshReason): void {
        if (this.disposed || reason === "initial") return;
        if (reason === "retry" && this.actionError) {
            this.actionError = "";
            this.notify();
        }
        // 首页显式请求时复用在途列表读取，不失效其他便签编辑器。
        if (reason === "visible") this.ctx.resources.queries.refresh();
        else this.ctx.sticky.service.invalidate(false);
    }

    exportConfig(): HomeConfigResult { return { ok: true, config: { ...this.config } }; }

    dispose(): void {
        if (this.disposed) return;
        this.disposed = true;
        for (const stop of this.stops.splice(0)) { try { stop(); } catch { /* 单个订阅异常不能阻止释放其它卡片资源。 */ } }
        this.listeners.clear();
    }

    private updateConfig(changes: Partial<StickyHomeConfig>): void {
        if (this.disposed || this.blocked) return;
        const previous = this.config;
        const next = readHomeCardConfig({ ...previous, ...changes }, this.ctx.sticky.windows.mobile || this.ctx.sticky.windows.supported);
        const keys = Object.keys(changes) as (keyof StickyHomeConfig)[];
        if (keys.every((key) => previous[key] === next[key])) return;
        if (previous.search !== next.search || previous.scope !== next.scope || previous.state !== next.state || previous.starred !== next.starred) this.rowState = undefined;
        this.config = next;
        this.notify();
    }

    private resolveNoteAction(action: NoteAction, { noteId, modifiers }: ActionOptions): (() => void | Promise<void>) | undefined {
        if (!noteId) return;
        const note = this.getRows().rows.find((item) => item.id === noteId);
        if (!note) return;
        const { windows } = this.ctx.sticky;
        if (windows.mobile) return action === "document" ? () => windows.openDocument(noteId) : undefined;
        const surfaces = windows.surfaces(noteId);
        // 原生菜单打开后，窗口可能已经改变。执行时重新核对筛选及操作对应的视图。
        if (!matchesHomeCardState(surfaces, this.config.state)) return;
        if (action === "document") {
            return modifiers ? () => windows.openDocument(noteId, modifiers) : () => windows.openDocument(noteId);
        }
        if (note.archived) return;
        if (action === "openSticky") return () => windows.locate(noteId, stickySurfaceForClick(windows.supported, modifiers));
        const { view } = this.config;
        const surface = surfaces.find((item) => item.kind === view);
        if (!surface) return;
        if (action === "show" && !["visible", "opening"].includes(surface.state)) return () => windows.locate(noteId, view);
        if (action === "dock" && surface.state === "visible" && surface.dockAvailable !== false) return () => windows.dockSurface(noteId, view);
        if (action === "close" && surface.state !== "closed") return () => windows.closeSurface(noteId, view);
        if ((action === "pin" || action === "unpin") && view === "desktop" && !["closed", "opening"].includes(surface.state)) {
            const pinned = action === "pin";
            if (surface.pinned !== pinned) return () => windows.pin(noteId, pinned);
        }
    }

    /** 忙碌和展示选项不改变命中行，不能为这些通知重复过滤、排序或跨原生窗口读取状态。 */
    private getRows(): { rows: StickyNote[]; surfaces: Record<string, StickySurface[]> } {
        if (this.rowState) return this.rowState;
        const surfaces: Record<string, StickySurface[]> = {};
        // ID 的创建顺序不随正文编辑变化，不能让较早便签在编辑后跳到列表顶部。
        const rows = sortNotes(filterNotes(this.notes, this.config.search, this.config.scope).filter((note) => {
            if (this.config.starred && !note.managerPinned) return false;
            if (this.ctx.sticky.windows.mobile) { surfaces[note.id] = []; return true; }
            const current = surfaces[note.id] = this.ctx.sticky.windows.surfaces(note.id);
            return matchesHomeCardState(current, this.config.state);
        }));
        return this.rowState = { rows, surfaces };
    }
    private notify(): void { if (!this.disposed) for (const listener of this.listeners) listener(); }
}
