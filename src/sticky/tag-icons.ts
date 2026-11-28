import type { Plugin } from "siyuan";
import { writable } from "svelte/store";
import { t } from "@/i18n";
import { stickyIcon } from "./icon-value";

const FILE = "sticky-tag-icons.json";

export class StickyTagIcons {
    private readonly state = writable<ReadonlyMap<string, string>>(new Map());
    readonly subscribe = this.state.subscribe;
    private pending: Promise<void> = Promise.resolve();

    constructor(private readonly plugin: Pick<Plugin, "data" | "loadData" | "saveData" | "name">,
        private readonly changed: () => void = () => {}) {}

    private async read(): Promise<Map<string, string>> {
        delete this.plugin.data[FILE];
        const data: unknown = await this.plugin.loadData(FILE);
        const values = new Map<string, string>();
        if (data && typeof data === "object" && !Array.isArray(data)) {
            for (const [tag, icon] of Object.entries(data)) {
                if (tag && typeof icon === "string" && stickyIcon(icon)) values.set(tag, icon);
            }
        }
        return values;
    }

    private enqueue(action: () => Promise<void>) {
        const next = this.pending.catch(() => {}).then(action);
        this.pending = next;
        return next;
    }

    load() { return this.enqueue(async () => { this.state.set(await this.read()); }); }

    set(tag: string, icon: string): Promise<void> {
        return this.enqueue(async () => {
            if (icon && !stickyIcon(icon)) throw new Error(t("sticky.invalidIcon"));
            const write = async () => {
                const next = await this.read();
                if (icon) next.set(tag, icon);
                else next.delete(tag);
                await this.plugin.saveData(FILE, Object.fromEntries(next));
                this.state.set(next);
            };
            const locks = globalThis.navigator?.locks;
            if (locks) await locks.request(`${this.plugin.name}:${FILE}`, write);
            else await write();
            this.changed();
        });
    }

    flush() { return this.pending; }
}
