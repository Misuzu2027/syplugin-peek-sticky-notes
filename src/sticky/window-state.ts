import { isBlockId } from "@/utils/sql-util";
import { normalizeDockPosition, normalizeWindowState, type Bounds, type DockPosition, type StickyWindowState } from "./model";
import type { StickyPanelSessionEntry } from "./management";

export class StickyWindowStorage {
    readonly prefix: string;
    private readonly listeners = new Set<() => void>();
    constructor(private readonly storage: Storage, pluginName: string, scope: string) { this.prefix = `${pluginName}:sticky:${scope}:`; }
    read(id: string, pinned = false): StickyWindowState {
        try { return normalizeWindowState(JSON.parse(this.storage.getItem(this.prefix + id) ?? "null"), pinned); }
        catch { return normalizeWindowState(null, pinned); }
    }
    write(id: string, patch: Partial<StickyWindowState>, pinned = false): StickyWindowState {
        const next = normalizeWindowState({ ...this.read(id, pinned), ...patch }, pinned);
        const value = JSON.stringify(next), key = this.prefix + id;
        if (this.storage.getItem(key) !== value) {
            this.storage.setItem(key, value);
            for (const listener of this.listeners) listener();
        }
        return next;
    }
    subscribe(listener: () => void): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener); }
    readPanels(): StickyPanelSessionEntry[] {
        try {
            const stored: unknown = JSON.parse(this.storage.getItem(this.prefix + "session:in-app") ?? "null");
            if (!Array.isArray(stored)) return [];
            const entries = new Map<string, StickyPanelSessionEntry>();
            for (const item of stored) if (item && isBlockId(item.id)) entries.set(item.id, { id: item.id });
            return [...entries.values()];
        } catch { return []; }
    }
    writePanels(entries: readonly StickyPanelSessionEntry[]) {
        const key = this.prefix + "session:in-app", value = JSON.stringify(entries);
        if (this.storage.getItem(key) !== value) this.storage.setItem(key, value);
    }
    readPanelBounds(id: string): Bounds | undefined {
        if (!isBlockId(id)) return;
        try {
            const bounds: Partial<Bounds> | null = JSON.parse(this.storage.getItem(this.prefix + "panel-bounds:" + id) ?? "null");
            if (!bounds) return;
            const { x, y, width, height } = bounds;
            if (typeof x === "number" && typeof y === "number" && typeof width === "number" && typeof height === "number"
                && [x, y, width, height].every(Number.isFinite) && width > 0 && height > 0) return { x, y, width, height };
        } catch { return; }
    }
    writePanelBounds(id: string, bounds: Bounds) {
        if (!isBlockId(id)) return;
        const key = this.prefix + "panel-bounds:" + id, value = JSON.stringify(bounds);
        if (this.storage.getItem(key) !== value) this.storage.setItem(key, value);
    }
    readPanelDock(id: string): DockPosition | undefined {
        if (!isBlockId(id)) return;
        try {
            return normalizeDockPosition(JSON.parse(this.storage.getItem(this.prefix + "panel-dock:" + id) ?? "null"));
        } catch { return; }
    }
    writePanelDock(id: string, dock: DockPosition | undefined) {
        if (!isBlockId(id)) return;
        const key = this.prefix + "panel-dock:" + id;
        if (dock) this.storage.setItem(key, JSON.stringify(dock));
        else this.storage.removeItem(key);
    }
    all(): [string, StickyWindowState][] {
        const result: [string, StickyWindowState][] = [];
        for (let i = 0; i < this.storage.length; i++) {
            const key = this.storage.key(i);
            if (!key?.startsWith(this.prefix)) continue;
            const id = key.slice(this.prefix.length);
            if (isBlockId(id)) result.push([id, this.read(id)]);
        }
        return result;
    }
}
