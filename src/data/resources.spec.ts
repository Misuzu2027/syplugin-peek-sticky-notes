import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StickyResources } from "./resources";
import type { StickyDataSource, StickyQuery } from "./sources";
import type { QueryState } from "./query-runtime";
import type { StickyNote } from "@/sticky/model";

const query: StickyQuery = { itemId: "", values: {}, limit: 0 };
const note: StickyNote = { id: "20261118000000-aaaaaaa", title: "Note", summary: "Text", color: "blue", fontSize: null,
    archived: false, hpath: "/Note", updated: "20261118000000", tags: [], isSticky: true };
const instances: StickyResources[] = [];
beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal("document", Object.assign(new EventTarget(), { visibilityState: "visible" })); });
afterEach(() => { for (const resources of instances.splice(0)) resources.dispose(); vi.useRealTimers(); vi.unstubAllGlobals(); });
function fixture() {
    const listeners = new Set<(documents?: ReadonlySet<string>) => void>();
    const source: StickyDataSource = { plugin: "notes", id: "notes", resource: "sticky", label: "Notes", capabilities: ["list"],
        query: vi.fn().mockResolvedValue([note]), subscribe: vi.fn((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }) };
    const resources = new StickyResources(); instances.push(resources);
    return { source, resources, invalidate: (documents?: ReadonlySet<string>) => { for (const listener of listeners) listener(documents); } };
}
describe("sticky shared list reads", () => {
    it("coalesces edit notifications and keeps committed rows throughout the next read", async () => {
        const { source, resources, invalidate } = fixture();
        const states: QueryState<StickyNote[]>[] = [];
        const stop = resources.watch(source, query, (state) => states.push(state));
        await vi.runAllTimersAsync();
        const committed = states[states.length - 1].data;
        let resolve!: (value: StickyNote[]) => void;
        vi.mocked(source.query).mockReturnValueOnce(new Promise((done) => { resolve = done; }));
        invalidate(); invalidate(); invalidate();
        await vi.advanceTimersByTimeAsync(139); expect(source.query).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(1); expect(source.query).toHaveBeenCalledTimes(2);
        expect(states[states.length - 1]).toMatchObject({ status: "ready", refreshing: true, data: committed });
        expect(states[states.length - 1].data).toBe(committed);
        resolve([{ ...note, summary: "Edited" }]); await vi.runAllTimersAsync();
        expect(states[states.length - 1]).toMatchObject({ status: "ready", refreshing: false, data: [{ summary: "Edited" }] });
        stop();
    });
    it("shares a read and subscription between manager, picker and homepage consumers", async () => {
        const { source, resources, invalidate } = fixture();
        const first = vi.fn(), second = vi.fn();
        const stopA = resources.watch(source, query, first), stopB = resources.watch(source, query, second);
        await vi.runAllTimersAsync();
        expect(source.query).toHaveBeenCalledTimes(1); expect(source.subscribe).toHaveBeenCalledTimes(1);
        expect(first.mock.lastCall[0].data).toBe(second.mock.lastCall[0].data);
        stopA(); invalidate(); await vi.runAllTimersAsync();
        expect(source.query).toHaveBeenCalledTimes(2);
        stopB(); invalidate(); await vi.runAllTimersAsync();
        expect(source.query).toHaveBeenCalledTimes(2);
    });
    it("ignores renderer visibility changes and reuses unchanged rows after document invalidation", async () => {
        const { source, resources, invalidate } = fixture();
        const other = { ...note, id: "20261118000000-bbbbbbb", tags: ["Work"], documentTags: ["Work"] };
        vi.mocked(source.query).mockResolvedValueOnce([note, other]);
        const listener = vi.fn();
        resources.watch(source, query, listener);
        await vi.runAllTimersAsync();
        const first = listener.mock.lastCall![0].data;
        document.dispatchEvent(new Event("visibilitychange"));
        await vi.runAllTimersAsync();
        expect(source.query).toHaveBeenCalledTimes(1);
        vi.mocked(source.query).mockResolvedValueOnce([{ ...note }, { ...other, tags: ["Work"], documentTags: ["Work"] }]);
        invalidate(); await vi.runAllTimersAsync();
        expect(listener.mock.lastCall![0].data).toBe(first);
        vi.mocked(source.query).mockResolvedValueOnce([{ ...note, summary: "Updated" }, { ...other, tags: ["Work"] }]);
        invalidate(); await vi.runAllTimersAsync();
        expect(listener.mock.lastCall![0].data[0]).not.toBe(note);
        expect(listener.mock.lastCall![0].data[1]).toBe(other);
    });
    it("cancels delayed refresh after the last consumer leaves", async () => {
        const { source, resources, invalidate } = fixture();
        const stop = resources.watch(source, query, () => {});
        await vi.runAllTimersAsync(); invalidate(); stop(); await vi.runAllTimersAsync();
        expect(source.query).toHaveBeenCalledTimes(1);
    });

    it("rereads only affected rows, including newly marked and removed documents", async () => {
        const { source, resources, invalidate } = fixture();
        const kept = { ...note, id: "20261118000000-bbbbbbb" };
        const added = { ...note, id: "20261119000000-ccccccc", updated: "20261119000000" };
        vi.mocked(source.query).mockResolvedValueOnce([note, kept]);
        source.queryDocuments = vi.fn().mockResolvedValue([added]);
        const listener = vi.fn();
        resources.watch(source, query, listener);
        await vi.runAllTimersAsync();
        invalidate(new Set([note.id]));
        invalidate(new Set([added.id]));
        await vi.runAllTimersAsync();
        expect(source.queryDocuments).toHaveBeenCalledExactlyOnceWith(new Set([note.id, added.id]));
        expect(source.query).toHaveBeenCalledTimes(1);
        expect(listener.mock.lastCall![0].data).toEqual([added, kept]);
        expect(listener.mock.lastCall![0].data[1]).toBe(kept);
        invalidate();
        invalidate(new Set([kept.id]));
        await vi.runAllTimersAsync();
        expect(source.query).toHaveBeenCalledTimes(2);
        expect(source.queryDocuments).toHaveBeenCalledTimes(1);
    });

    it("keeps IDs from an invalidated partial read for the next read", async () => {
        const { source, resources, invalidate } = fixture();
        const other = { ...note, id: "20261118000000-bbbbbbb" };
        const edited = { ...note, summary: "Edited" };
        const editedOther = { ...other, summary: "Also edited" };
        let resolve!: (value: StickyNote[]) => void;
        const lookup = vi.fn().mockReturnValueOnce(new Promise((done) => { resolve = done; }))
            .mockResolvedValueOnce([edited, editedOther]);
        source.queryDocuments = lookup;
        vi.mocked(source.query).mockResolvedValueOnce([note, other]);
        const listener = vi.fn();
        resources.watch(source, query, listener);
        await vi.runAllTimersAsync();
        invalidate(new Set([note.id]));
        await vi.runAllTimersAsync();
        invalidate(new Set([other.id]));
        await vi.runAllTimersAsync();
        expect(lookup).toHaveBeenCalledExactlyOnceWith(new Set([note.id]));
        resolve([{ ...note, summary: "Stale" }]);
        await vi.runAllTimersAsync();
        expect(lookup).toHaveBeenLastCalledWith(new Set([note.id, other.id]));
        expect(listener.mock.lastCall![0].data).toEqual([edited, editedOther]);
    });
});
