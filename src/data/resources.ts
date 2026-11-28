import type { StickyNote } from "@/sticky/model";
import { QueryRuntime, queryKey, type QueryState } from "./query-runtime";
import type { StickyDataSource, StickyQuery } from "./sources";

function sameNote(left: StickyNote, right: StickyNote): boolean {
    const keys = Object.keys(left) as (keyof StickyNote)[];
    return keys.length === Object.keys(right).length && keys.every((key) => {
        const a = left[key], b = right[key];
        return a === b || (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, i) => item === b[i]));
    });
}

function reuseNotes(previous: StickyNote[] | undefined, incoming: StickyNote[]): StickyNote[] {
    if (!previous) return incoming;
    const byId = new Map(previous.map((note) => [note.id, note]));
    const notes = incoming.map((note) => {
        const existing = byId.get(note.id);
        return existing && sameNote(existing, note) ? existing : note;
    });
    return notes.length === previous.length && notes.every((note, i) => note === previous[i]) ? previous : notes;
}

/** 编辑事务只合并失效通知；查询结果保留至新结果提交，窗口状态不经过此读取链。 */
export class StickyResources {
    readonly queries = new QueryRuntime();

    watch(source: StickyDataSource, query: StickyQuery, listener: (state: QueryState<StickyNote[]>) => void): () => void {
        let notes: StickyNote[] | undefined;
        // 无范围的通知要求下一次执行全量查询。
        let dirty: Set<string> | undefined;
        let revision = 0;
        const load = async () => {
            const started = revision;
            // A superseded result cannot clear IDs still needed by the next read.
            const documents = dirty?.size && notes && source.queryDocuments ? new Set(dirty) : undefined;
            let next: StickyNote[];
            if (documents && notes && source.queryDocuments) {
                const changed = await source.queryDocuments(documents);
                next = notes.filter((note) => !documents.has(note.id)).concat(changed);
                next.sort((a, b) => b.updated.localeCompare(a.updated) || a.id.localeCompare(b.id));
            } else next = await source.query(query);
            if (started === revision) {
                notes = next;
                dirty = new Set();
            }
            return next;
        };
        return this.queries.watch(`${source.plugin}/${source.id}/${queryKey(query)}`, load, listener, {
            reconcile: reuseNotes,
            subscribe: (refresh) => {
                let timer: ReturnType<typeof setTimeout> | undefined;
                const stop = source.subscribe((documents) => {
                    revision++;
                    if (!documents) dirty = undefined;
                    else if (dirty) for (const id of documents) dirty.add(id);
                    clearTimeout(timer);
                    timer = setTimeout(() => { timer = undefined; refresh(); }, 140);
                });
                return () => { clearTimeout(timer); stop(); };
            },
        });
    }

    dispose() { this.queries.dispose(); }
}
