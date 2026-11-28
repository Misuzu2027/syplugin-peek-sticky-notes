import { writable, get } from "svelte/store";
import type { Plugin } from "siyuan";
import { normalizeTarget, type StickyTarget } from "./model";

export const STICKY_FILE = "sticky-notes.json";
export class StickyTargetStore {
    private readonly state = writable<StickyTarget>(normalizeTarget(null));
    readonly subscribe = this.state.subscribe;
    private pending: Promise<unknown> = Promise.resolve();
    constructor(private readonly plugin: Plugin) {}
    get(): StickyTarget { return get(this.state); }
    async load() { delete this.plugin.data[STICKY_FILE]; this.state.set(normalizeTarget(await this.plugin.loadData(STICKY_FILE))); }
    async update(target: StickyTarget): Promise<void> {
        const next = normalizeTarget(target);
        const write = this.pending.catch(() => {}).then(() => this.plugin.saveData(STICKY_FILE, next));
        this.pending = write;
        await write;
        this.state.set(next);
    }
    async reload() { await this.pending; await this.load(); }
    async flush() { await this.pending; }
}
