import type { Plugin } from "siyuan";
import { get, writable } from "svelte/store";
import { t } from "@/i18n";
import { isBlockId } from "@/utils/sql-util";
import type { StickySurfaceKind } from "./management";

const FILE = "sticky-groups.json";
const VERSION = 1;
const NAME_LENGTH = 80;

export interface StickyGroupEntry {
    readonly id: string;
    readonly surface: StickySurfaceKind;
}

export interface StickyGroup {
    readonly id: string;
    readonly name: string;
    readonly entries: readonly StickyGroupEntry[];
}

function normalizeEntries(raw: unknown): StickyGroupEntry[] {
    if (!Array.isArray(raw)) return [];
    const entries = new Map<string, StickyGroupEntry>();
    for (const entry of raw) {
        if (!entry || typeof entry.id !== "string" || !isBlockId(entry.id)
            || (entry.surface !== "desktop" && entry.surface !== "in-app")) continue;
        const key = `${entry.surface}:${entry.id}`;
        if (!entries.has(key)) entries.set(key, { id: entry.id, surface: entry.surface });
    }
    return [...entries.values()];
}

function hasMixedSurfaces(entries: readonly StickyGroupEntry[]): boolean {
    return entries.some(({ surface }) => surface !== entries[0].surface);
}

function normalizeName(raw: unknown): string {
    const name = typeof raw === "string" ? raw.trim() : "";
    return [...name].length <= NAME_LENGTH ? name : "";
}

function nameKey(name: string): string { return name.normalize("NFKC").toLowerCase(); }

function readGroups(raw: unknown): StickyGroup[] {
    if (raw == null || raw === "") return [];
    if (typeof raw !== "object" || !("version" in raw) || raw.version !== VERSION
        || !("groups" in raw) || !Array.isArray(raw.groups)) throw new Error(t("groups.invalidData"));
    const groups = new Map<string, StickyGroup>();
    for (const group of raw.groups) {
        if (!group || typeof group.id !== "string" || !group.id.trim() || groups.has(group.id)) continue;
        const name = normalizeName(group.name);
        const entries = normalizeEntries(group.entries);
        if (hasMixedSurfaces(entries)) throw new Error(t("groups.invalidData"));
        if (name && entries.length) groups.set(group.id, { id: group.id, name, entries });
    }
    return [...groups.values()];
}

// Some mobile WebViews lack Web Locks. The fallback still orders all writers in the current renderer.
let pendingWithoutLocks: Promise<unknown> = Promise.resolve();

export class StickyGroups {
    private readonly state = writable<readonly StickyGroup[]>([]);
    readonly subscribe = this.state.subscribe;
    private pending: Promise<unknown> = Promise.resolve();
    private readExistingFile = false;

    constructor(private readonly plugin: Pick<Plugin, "data" | "loadData" | "saveData" | "name">,
        private readonly changed: () => void = () => {}) {}

    get(): readonly StickyGroup[] { return get(this.state); }

    private async read(): Promise<StickyGroup[]> {
        delete this.plugin.data[FILE];
        const raw: unknown = await this.plugin.loadData(FILE);
        // SiYuan can return an empty string for a failed read as well as a missing file.
        const missing = raw == null || raw === "";
        if (missing && this.readExistingFile) throw new Error(t("groups.invalidData"));
        const groups = readGroups(raw);
        this.readExistingFile = !missing;
        return groups;
    }

    private enqueue<T>(action: () => Promise<T>): Promise<T> {
        const next = this.pending.catch(() => {}).then(action);
        this.pending = next;
        return next;
    }

    load(): Promise<void> { return this.enqueue(async () => { this.state.set(await this.read()); }); }

    private async withFileLock<T>(write: () => Promise<T>): Promise<T> {
        const locks = globalThis.navigator?.locks;
        if (locks) return locks.request(`${this.plugin.name}:${FILE}`, write);
        const next = pendingWithoutLocks.catch(() => {}).then(write);
        pendingWithoutLocks = next;
        return next;
    }

    private mutate<T>(update: (groups: StickyGroup[]) => T): Promise<T> {
        return this.enqueue(async () => {
            const result = await this.withFileLock(async () => {
                const groups = await this.read();
                const updated = update(groups);
                const response: unknown = await this.plugin.saveData(FILE, { version: VERSION, groups });
                if (response && typeof response === "object" && "code" in response && response.code !== 0) throw response;
                this.readExistingFile = true;
                this.state.set(groups);
                return updated;
            });
            this.changed();
            return result;
        });
    }

    private validateName(name: string, groups: readonly StickyGroup[], ownId?: string): string {
        const trimmed = normalizeName(name);
        if (!trimmed) throw new Error(t("groups.invalidName"));
        const key = nameKey(trimmed);
        if (groups.some((group) => group.id !== ownId && nameKey(group.name) === key)) throw new Error(t("groups.duplicateName"));
        return trimmed;
    }

    private validateEntries(entries: readonly StickyGroupEntry[]): StickyGroupEntry[] {
        const valid = normalizeEntries(entries);
        if (!valid.length) throw new Error(t("groups.empty"));
        if (hasMixedSurfaces(valid)) throw new Error(t("groups.singleSurface"));
        return valid;
    }

    private groupIndex(groups: readonly StickyGroup[], id: string): number {
        const index = groups.findIndex((group) => group.id === id);
        if (index < 0) throw new Error(t("groups.notFound"));
        return index;
    }

    create(name: string, entries: readonly StickyGroupEntry[]): Promise<StickyGroup> {
        return this.mutate((groups) => {
            const group: StickyGroup = { id: crypto.randomUUID(), name: this.validateName(name, groups), entries: this.validateEntries(entries) };
            groups.push(group);
            return group;
        });
    }

    rename(id: string, name: string): Promise<void> {
        return this.mutate((groups) => {
            const index = this.groupIndex(groups, id);
            groups[index] = { ...groups[index], name: this.validateName(name, groups, id) };
        });
    }

    replace(id: string, entries: readonly StickyGroupEntry[]): Promise<void> {
        return this.mutate((groups) => {
            const index = this.groupIndex(groups, id);
            groups[index] = { ...groups[index], entries: this.validateEntries(entries) };
        });
    }

    remove(id: string): Promise<void> {
        return this.mutate((groups) => { groups.splice(this.groupIndex(groups, id), 1); });
    }

    async flush(): Promise<void> { await this.pending; }
}
