export interface QueryState<T> {
    data?: T;
    status: "loading" | "ready" | "error";
    refreshing: boolean;
    stale: boolean;
    error?: unknown;
}

/** 无效配置不能继续展示旧来源的内容；暂时性网络错误则保留结果。 */
export class QueryFailure extends Error {
    constructor(message: string, readonly clearData = false) { super(message); }
}

interface Entry<T> {
    state: QueryState<T>;
    listeners: Set<(state: QueryState<T>) => void>;
    load: () => Promise<T>;
    reconcile?: (previous: T | undefined, incoming: T) => T;
    interval: number;
    timer?: ReturnType<typeof setInterval>;
    pending?: Promise<void>;
    generation: number;
    active: boolean;
    detach?: () => void;
}

export function queryKey(value: unknown): string {
    return JSON.stringify(value, (_key, item) => item && typeof item === "object" && !Array.isArray(item)
        ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item);
}

/** 只保留有订阅者的查询；结果缓存由各来源自己决定。 */
export class QueryRuntime {
    private entries = new Map<string, Entry<unknown>>();
    private stopEvents?: () => void;
    private disposed = false;

    constructor(private readonly startEvents?: () => () => void) {}

    watch<T>(key: string, load: () => Promise<T>, listener: (state: QueryState<T>) => void,
        options: { interval?: number; initialData?: T; subscribe?: (refresh: () => void) => () => void;
            reconcile?: (previous: T | undefined, incoming: T) => T } = {}): () => void {
        if (this.disposed) return () => {};
        let entry = this.entries.get(key) as Entry<T> | undefined;
        if (!entry) {
            entry = { state: { data: options.initialData, status: options.initialData === undefined ? "loading" : "ready", refreshing: false, stale: false }, listeners: new Set(),
                load, reconcile: options.reconcile, interval: options.interval ?? 0, generation: 0, active: true };
            this.entries.set(key, entry as Entry<unknown>);
            if (this.entries.size === 1) this.stopEvents = this.startEvents?.();
            const current = entry;
            entry.detach = options.subscribe?.(() => this.invalidate(key));
            this.schedule(entry);
            // 同一挂载批次中的多个订阅共享第一次读取。
            queueMicrotask(() => { if (current.active) void this.read(current); });
        }
        const notify = (state: QueryState<T>) => listener(state);
        entry.listeners.add(notify);
        notify(entry.state);
        const current = entry;
        let stopped = false;
        return () => {
            if (stopped) return;
            stopped = true;
            current.listeners.delete(notify);
            if (current.listeners.size > 0) return;
            current.active = false;
            current.generation++;
            clearInterval(current.timer);
            current.detach?.();
            this.entries.delete(key);
            if (this.entries.size === 0) {
                this.stopEvents?.();
                this.stopEvents = undefined;
            }
        };
    }

    refresh(prefix = ""): void {
        for (const [key, entry] of this.entries) {
            if (key.startsWith(prefix)) void this.read(entry);
        }
    }

    /** 配置或写操作已改变数据时，正在进行的旧读取必须作废。 */
    invalidate(prefix = "", clear = false): void {
        for (const [key, entry] of this.entries) {
            if (!key.startsWith(prefix)) continue;
            entry.generation++;
            if (clear) {
                entry.state = { status: "loading", refreshing: Boolean(entry.pending), stale: false };
                if (entry.pending) this.emit(entry);
            }
            if (!entry.pending) void this.read(entry);
        }
    }

    setInterval(prefix: string, milliseconds: number): void {
        for (const [key, entry] of this.entries) {
            if (!key.startsWith(prefix)) continue;
            entry.interval = milliseconds;
            this.schedule(entry);
        }
    }

    dispose(): void {
        this.disposed = true;
        for (const entry of this.entries.values()) {
            entry.active = false;
            entry.generation++;
            clearInterval(entry.timer);
            entry.detach?.();
        }
        this.entries.clear();
        this.stopEvents?.();
        this.stopEvents = undefined;
    }

    private schedule<T>(entry: Entry<T>): void {
        clearInterval(entry.timer);
        if (entry.interval > 0) entry.timer = setInterval(() => {
            if (typeof document === "undefined" || document.visibilityState !== "hidden") void this.read(entry);
        }, entry.interval);
    }

    private read<T>(entry: Entry<T>): Promise<void> {
        if (!entry.active || this.disposed) return Promise.resolve();
        if (entry.pending) return entry.pending;
        const generation = entry.generation;
        const pending = Promise.resolve().then(entry.load).then((data) => {
            if (!entry.active || generation !== entry.generation) return;
            entry.state = { data: entry.reconcile ? entry.reconcile(entry.state.data, data) : data, status: "ready", refreshing: false, stale: false };
            this.emit(entry);
        }, (error: unknown) => {
            if (!entry.active || generation !== entry.generation) return;
            const data = error instanceof QueryFailure && error.clearData ? undefined : entry.state.data;
            entry.state = { data, status: "error", refreshing: false, stale: data !== undefined, error };
            this.emit(entry);
        }).finally(() => {
            entry.pending = undefined;
            if (generation !== entry.generation) void this.read(entry);
        });
        entry.pending = pending;
        entry.state = { ...entry.state, refreshing: true };
        this.emit(entry);
        return pending;
    }

    private emit<T>(entry: Entry<T>): void {
        for (const listener of entry.listeners) listener(entry.state);
    }
}
