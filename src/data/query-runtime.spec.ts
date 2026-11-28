import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryRuntime, queryKey, type QueryState } from "./query-runtime";

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
}
const settle = async () => { for (let index = 0; index < 10; index++) await Promise.resolve(); };

describe("QueryRuntime", () => {
    afterEach(() => vi.useRealTimers());

    it("shares initial reads, notifications and polling until the last subscriber leaves", async () => {
        vi.useFakeTimers();
        const detach = vi.fn();
        const stopEvents = vi.fn();
        const startEvents = vi.fn(() => stopEvents);
        const subscribe = vi.fn(() => detach);
        const load = vi.fn(async () => 1);
        const runtime = new QueryRuntime(startEvents);
        const first = vi.fn();
        const second = vi.fn();
        const stopFirst = runtime.watch("tasks", load, first, { interval: 1000, subscribe });
        const stopSecond = runtime.watch("tasks", load, second, { interval: 1000, subscribe });
        await vi.advanceTimersByTimeAsync(0);
        expect(load).toHaveBeenCalledTimes(1);
        expect(subscribe).toHaveBeenCalledTimes(1);
        stopFirst();
        await vi.advanceTimersByTimeAsync(1000);
        expect(load).toHaveBeenCalledTimes(2);
        expect(detach).not.toHaveBeenCalled();
        stopSecond();
        await vi.advanceTimersByTimeAsync(2000);
        expect(load).toHaveBeenCalledTimes(2);
        expect(detach).toHaveBeenCalledTimes(1);
        expect(startEvents).toHaveBeenCalledTimes(1);
        expect(stopEvents).toHaveBeenCalledTimes(1);
    });

    it("coalesces invalidations during a read into one follow-up and rejects the older response", async () => {
        const old = deferred<number>();
        const fresh = deferred<number>();
        const load = vi.fn().mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise);
        const runtime = new QueryRuntime();
        const received: QueryState<number>[] = [];
        const stop = runtime.watch<number>("source/query", load, (state) => received.push(state));
        await settle();
        runtime.invalidate("source/");
        await settle();
        runtime.invalidate("source/");
        await settle();
        expect(load).toHaveBeenCalledTimes(1);
        old.resolve(1);
        await settle();
        expect(load).toHaveBeenCalledTimes(2);
        fresh.resolve(2);
        await settle();
        expect(received[received.length - 1]?.data).toBe(2);
        expect(received.some((state) => state.data === 1)).toBe(false);
        stop();
    });

    it("clears obsolete data immediately without starting a parallel read", async () => {
        const pending = deferred<number>();
        const load = vi.fn().mockReturnValueOnce(pending.promise).mockResolvedValueOnce(3);
        const runtime = new QueryRuntime();
        const listener = vi.fn<(state: QueryState<number>) => void>();
        const stop = runtime.watch<number>("source", load, listener, { initialData: 1 });
        await settle();
        runtime.invalidate("source", true);
        expect(listener.mock.lastCall?.[0]).toEqual({ status: "loading", refreshing: true, stale: false });
        expect(load).toHaveBeenCalledTimes(1);
        pending.resolve(2);
        await settle();
        expect(listener.mock.lastCall?.[0].data).toBe(3);
        expect(listener.mock.calls.some(([state]) => state.data === 2)).toBe(false);
        stop();
    });

    it("keeps stale results on refresh failure but clears them on connection changes", async () => {
        const load = vi.fn().mockResolvedValueOnce(["previous"]).mockRejectedValue(new Error("offline"));
        const runtime = new QueryRuntime();
        let current: QueryState<string[]> | undefined;
        const stop = runtime.watch<string[]>("tasks/1", load, (state) => { current = state; });
        await settle();
        runtime.refresh();
        await settle();
        expect(current).toMatchObject({ data: ["previous"], status: "error", stale: true, refreshing: false });
        runtime.invalidate("tasks/", true);
        await settle();
        expect(current?.data).toBeUndefined();
        expect(current?.stale).toBe(false);
        stop();
    });

    it("isolates query switches and ignores results after unsubscribe or disposal", async () => {
        const pending = deferred<number>();
        const runtime = new QueryRuntime();
        const old = vi.fn();
        const stop = runtime.watch("old", () => pending.promise, old);
        await settle();
        stop();
        let latest: QueryState<number> | undefined;
        runtime.watch("new", async () => 2, (state) => { latest = state; });
        await settle();
        const count = old.mock.calls.length;
        pending.resolve(1);
        await settle();
        expect(old).toHaveBeenCalledTimes(count);
        expect(latest?.data).toBe(2);
        runtime.dispose();
        runtime.refresh();
    });

    it("changes the polling interval without duplicating subscriptions", async () => {
        vi.useFakeTimers();
        const runtime = new QueryRuntime();
        const load = vi.fn(async () => 1);
        runtime.watch("tasks/a", load, () => {}, { interval: 1000 });
        await vi.advanceTimersByTimeAsync(0);
        runtime.setInterval("tasks/", 5000);
        await vi.advanceTimersByTimeAsync(1000);
        expect(load).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(4000);
        expect(load).toHaveBeenCalledTimes(2);
        runtime.dispose();
        expect(vi.getTimerCount()).toBe(0);
    });

    it("builds the same key for reordered object properties and distinct keys for array order", () => {
        expect(queryKey({ values: { a: "a", b: ["x", "y"] }, limit: 20 }))
            .toBe(queryKey({ limit: 20, values: { b: ["x", "y"], a: "a" } }));
        expect(queryKey(["a", "b"])).not.toBe(queryKey(["b", "a"]));
    });

    it("keeps repeated subscriptions of the same callback independent and makes cleanup idempotent", async () => {
        const runtime = new QueryRuntime();
        const listener = vi.fn();
        const load = vi.fn(async () => 1);
        const first = runtime.watch("shared", load, listener);
        const second = runtime.watch("shared", load, listener);
        await settle();
        first();
        first();
        runtime.refresh();
        await settle();
        expect(load).toHaveBeenCalledTimes(2);
        second();
        runtime.dispose();
        runtime.watch("disposed", load, listener);
        await settle();
        expect(load).toHaveBeenCalledTimes(2);
    });
});
