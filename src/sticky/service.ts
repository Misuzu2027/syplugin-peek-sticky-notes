import { t } from "@/i18n";
import type { DeviceSettings, DeviceSettingsStore } from "@/settings";
import type { StickyDataSource } from "@/data/sources";
import { isBlockId } from "@/utils/sql-util";
import { STICKY_COLOR, STICKY_COMPANION, type Companion, STICKY_FONT, STICKY_STATE, STICKY_MANAGER_PIN,
    stickyColor, stickyFontSize, type StickyColor, type StickyNote } from "./model";
import { initialStickyAttrs, stickyRepository, StickyCreationError, type DocumentTagPatch } from "./repository";
import type { StickyTargetStore } from "./target-store";
import { stickyIcon } from "./icon-value";

interface Allocation { color: StickyColor; companion?: Companion; rotateColor: boolean }

export interface StickyBatchResult {
    succeeded: string[];
    failed: { id: string; error: unknown }[];
}

export interface DocumentRemovalGroup {
    id: string;
    descendants: string[];
    selected: string[];
}

export function readChangedDocuments(value: unknown): ReadonlySet<string> | undefined {
    // Legacy or partial notifications can affect a different document than the IDs they carry.
    if (!Array.isArray(value) || !value.length) return;
    const documents = new Set<string>();
    for (const id of value) {
        if (typeof id !== "string" || !isBlockId(id)) return;
        documents.add(id);
    }
    return documents;
}

export class StickyService {
    private listeners = new Set<{ listener: (documents?: ReadonlySet<string>) => void; docId?: string }>();
    private pendingCreate?: Promise<string>;
    private partialCreate?: { id: string; allocation: Allocation };
    private readonly rotationKey: string;
    private readonly unsavedCursor = new Map<string, string>();
    private startEvents?: () => () => void;
    private stopEvents?: () => void;
    readonly source: StickyDataSource<"sticky">;
    readonly libraryIndex: StickyDataSource;
    constructor(readonly target: StickyTargetStore, private readonly settings: DeviceSettingsStore,
        private readonly repository = stickyRepository, private readonly broadcast: (documents?: ReadonlySet<string>) => void = () => {},
        private readonly flushDocumentEdits?: (id: string) => Promise<void>) {
        this.rotationKey = `${settings.key}:color-rotation`;
        this.source = { plugin: "syplugin-peek-sticky-notes", id: "sticky", label: t("sticky.label"), resource: "sticky", capabilities: ["list", "open"],
            query: () => repository.list(), queryDocuments: (documents) => repository.list(documents), subscribe: (listener) => this.subscribe(listener) };
        this.libraryIndex = { ...this.source, id: "library-index",
            query: () => repository.list(undefined, false), queryDocuments: (ids) => repository.list(ids, false) };
    }
    libraryPage(ids: ReadonlySet<string>): StickyDataSource {
        return { ...this.source, id: "library-page", query: () => this.repository.list(ids), queryDocuments: undefined,
            subscribe: (refresh) => this.subscribe((changed) => {
                if (!changed || [...changed].some((id) => ids.has(id))) refresh();
            }) };
    }
    useEvents(start: () => () => void) {
        this.stopEvents?.(); this.startEvents = start;
        if (this.listeners.size) this.stopEvents = start();
    }
    subscribe(listener: (documents?: ReadonlySet<string>) => void, docId?: string): () => void {
        const subscription = { listener, docId };
        this.listeners.add(subscription);
        if (this.listeners.size === 1) this.stopEvents = this.startEvents?.();
        return () => {
            if (!this.listeners.delete(subscription)) return;
            if (!this.listeners.size) { this.stopEvents?.(); this.stopEvents = undefined; }
        };
    }
    invalidate(broadcast = true, documents?: ReadonlySet<string>): void {
        if (documents?.size === 0) return;
        for (const { listener, docId } of this.listeners) {
            if (!documents || !docId || documents.has(docId)) listener(documents);
        }
        if (broadcast) this.broadcast(documents);
    }
    read(id: string) { return this.repository.read(id); }
    readFloating(id: string) { return this.repository.readFloating(id); }
    async makeSticky(id: string) {
        await this.repository.makeSticky(id, this.settings.get().stickyColor);
        this.invalidate(true, new Set([id]));
    }
    async detach(id: string) { await this.repository.detach(id); this.invalidate(true, new Set([id])); }
    documentTags(id: string) { return this.repository.documentTags(id); }
    async updateDocumentTags(id: string, patch: DocumentTagPatch) {
        const { tags, changed } = await this.repository.updateDocumentTags(id, patch);
        if (changed) this.invalidate(true, new Set([id]));
        return tags;
    }
    async setDocumentIcon(id: string, icon: string) {
        if (icon && !stickyIcon(icon)) throw new Error(t("sticky.invalidIcon"));
        await this.repository.attrs(id, { icon });
        this.invalidate(true, new Set([id]));
    }
    create(): Promise<string> {
        if (this.pendingCreate) return this.pendingCreate;
        const create = () => this.createNote();
        const locks = globalThis.navigator?.locks;
        this.pendingCreate = (locks ? locks.request(this.rotationKey, create) : create())
            .finally(() => { this.pendingCreate = undefined; });
        return this.pendingCreate;
    }
    private async createNote(): Promise<string> {
        const partial = this.partialCreate;
        const settings = this.settings.get();
        const allocation = partial?.allocation ?? this.allocate(settings);
        const { color, companion } = allocation;
        let id: string;
        if (partial) {
            id = partial.id;
            await this.repository.attrs(id, initialStickyAttrs(color, companion));
            this.partialCreate = undefined;
        } else {
            const titleTemplate = settings.stickyTitleTemplate || t("sticky.newTitleTemplate");
            try {
                id = await this.repository.create(this.target.get(), titleTemplate, color, companion);
            } catch (error) {
                if (error instanceof StickyCreationError) this.partialCreate = { id: error.docId, allocation };
                throw error;
            }
        }
        if (allocation.rotateColor) this.saveCursor(this.rotationKey, color);
        if (companion) this.saveCursor(this.companionKey, companion);
        this.invalidate(true, new Set([id]));
        return id;
    }
    private get companionKey() { return `${this.settings.key}:companion-rotation`; }
    private allocate(settings: DeviceSettings): Allocation {
        return {
            color: settings.stickyRotateColors ? this.nextInQueue(settings.colorQueue, this.rotationKey) : settings.stickyColor,
            rotateColor: settings.stickyRotateColors,
            companion: settings.rotateCompanions ? this.nextInQueue(settings.companionQueue, this.companionKey) : undefined,
        };
    }
    private nextInQueue<T extends string>(queue: readonly T[], key: string): T {
        let previous = this.unsavedCursor.get(key);
        if (previous === undefined) {
            try { previous = localStorage.getItem(key) ?? undefined; } catch { /* storage unavailable */ }
        }
        return queue[(queue.findIndex(value => value === previous) + 1) % queue.length];
    }
    private saveCursor(key: string, value: string) {
        try { localStorage.setItem(key, value); this.unsavedCursor.delete(key); }
        catch { this.unsavedCursor.set(key, value); }
    }
    async rename(id: string, title: string) {
        const trimmed = title.trim();
        if (!trimmed || /[\\/:*?"<>|]/.test(trimmed)) throw new Error(t("sticky.invalidTitle"));
        await this.repository.rename(id, trimmed); this.invalidate();
    }
    async update(id: string, patch: Partial<Pick<StickyNote, "companion" | "color" | "fontSize" | "archived" | "managerPinned">>) {
        if (patch.archived === true) await this.flushDocumentEdits?.(id);
        const attrs: Record<string, string> = {};
        if ("companion" in patch) attrs[STICKY_COMPANION] = patch.companion ?? "";
        if (patch.color !== undefined) attrs[STICKY_COLOR] = stickyColor(patch.color);
        if (patch.fontSize !== undefined) attrs[STICKY_FONT] = patch.fontSize === null ? "" : String(stickyFontSize(patch.fontSize));
        if (patch.archived !== undefined) attrs[STICKY_STATE] = patch.archived ? "archived" : "active";
        if (patch.managerPinned !== undefined) attrs[STICKY_MANAGER_PIN] = patch.managerPinned ? "1" : "";
        await this.repository.attrs(id, attrs); this.invalidate(true, new Set([id]));
    }
    async batchArchive(ids: readonly string[], archived: boolean): Promise<StickyBatchResult & { changed: string[] }> {
        return this.batch(ids, async (id) => {
            if (archived) await this.flushDocumentEdits?.(id);
            return this.repository.setArchived(id, archived);
        });
    }
    async batchAddTags(ids: readonly string[], tags: readonly string[]): Promise<StickyBatchResult> {
        const { succeeded, failed } = await this.batch(ids, async (id) => (await this.repository.updateDocumentTags(id, { add: tags }, { stickyOnly: true })).changed);
        return { succeeded, failed };
    }
    batchDetach(ids: readonly string[]) {
        return this.batch(ids, async (id) => { await this.repository.detach(id); return true; });
    }
    async planDocumentRemoval(ids: readonly string[]): Promise<DocumentRemovalGroup[]> {
        const selected = new Set(ids);
        const nested = new Set<string>();
        const groups: DocumentRemovalGroup[] = [];
        for (const id of selected) {
            const descendants = await this.repository.descendantIds(id);
            const children = descendants.filter((child) => selected.has(child));
            for (const child of children) nested.add(child);
            groups.push({ id, descendants, selected: [id, ...children] });
        }
        const roots = groups.filter(({ id }) => !nested.has(id));
        const covered = roots.flatMap((group) => group.selected);
        if (covered.length !== selected.size || new Set(covered).size !== selected.size) {
            throw new Error(t("sticky.deleteDocumentCountChanged"));
        }
        return roots;
    }
    async removeDocumentGroups(groups: readonly DocumentRemovalGroup[]) {
        const result: StickyBatchResult = { succeeded: [], failed: [] };
        const removed = new Set<string>();
        for (const group of groups) {
            try {
                const documents = [group.id, ...group.descendants];
                for (const id of documents) await this.flushDocumentEdits?.(id);
                await this.repository.remove(group.id, group.descendants);
                for (const id of documents) removed.add(id);
                result.succeeded.push(...group.selected);
            } catch (error) {
                for (const id of group.selected) result.failed.push({ id, error });
            }
        }
        if (removed.size) this.invalidate(true, removed);
        return { ...result, removed };
    }
    private async batch(ids: readonly string[], write: (id: string) => Promise<boolean>) {
        const result: StickyBatchResult & { changed: string[] } = { succeeded: [], failed: [], changed: [] };
        for (const id of new Set(ids)) {
            try {
                if (await write(id)) result.changed.push(id);
                result.succeeded.push(id);
            }
            catch (error) { result.failed.push({ id, error }); }
        }
        if (result.changed.length) this.invalidate(true, new Set(result.changed));
        return result;
    }
    descendantCount(id: string) { return this.repository.descendantCount(id); }
    async remove(id: string, expectedDescendants: number) {
        await this.flushDocumentEdits?.(id);
        await this.repository.remove(id, expectedDescendants);
        this.invalidate();
    }
    dispose() { this.stopEvents?.(); this.stopEvents = undefined; this.listeners.clear(); }
}
