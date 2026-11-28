import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Plugin } from "siyuan";
import type { PluginContext } from "@/context";
import { createDailyNoteAction } from "./daily-note";
import { installDailyNoteCommand } from "./daily-note-command";

const { fetchSyncPost, svelteDialog } = vi.hoisted(() => ({ fetchSyncPost: vi.fn(), svelteDialog: vi.fn() }));
vi.mock("siyuan", () => ({ fetchSyncPost }));
vi.mock("@/libs/dialog", () => ({ svelteDialog }));

const first = { id: "20261117000000-aaaaaaa", name: "First", closed: false };
const second = { id: "20261117000000-bbbbbbb", name: "Second", closed: false };
const docId = "20261117000000-ccccccc";
const localKey = "local-dailynoteid";
const listPath = "/api/notebook/lsNotebooks";
const sqlPath = "/api/query/sql";
const storagePath = "/api/storage/setLocalStorageVal";
const createPath = "/api/filetree/createDailyNote";
const flushPath = "/api/sqlite/flushTransaction";
const success = (data: unknown) => ({ code: 0, data });

function fixture() {
    const host = { config: { readonly: false }, storage: { [localKey]: "" } };
    vi.stubGlobal("window", { siyuan: host });
    const responses: Record<string, unknown> = {
        [listPath]: success({ notebooks: [first] }),
        [sqlPath]: success([{ id: docId }]),
        [storagePath]: success(null),
        [createPath]: success({ id: docId }),
        [flushPath]: success(null),
    };
    fetchSyncPost.mockImplementation(async (path: string) => responses[path]);
    const selectNotebook = vi.fn<() => Promise<string | undefined>>();
    const open = vi.fn(async (_id: string) => {});
    const controller = new AbortController();
    const run = createDailyNoteAction({ appId: "app", selectNotebook, open, signal: controller.signal });
    return { host, responses, selectNotebook, open, controller, run };
}

describe("daily note shortcut", () => {
    beforeEach(() => {
        fetchSyncPost.mockReset();
        svelteDialog.mockReset();
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(new Date(2026, 0, 9, 0, 1));
    });
    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    it("opens an existing document by its local date attribute, even in read-only mode", async () => {
        const { host, responses, selectNotebook, open, run } = fixture();
        host.config.readonly = true;
        responses[listPath] = success({ notebooks: [first, { ...second, closed: true }, { ...second, id: "invalid" }] });

        await run();

        expect(selectNotebook).not.toHaveBeenCalled();
        expect(fetchSyncPost.mock.calls.map(([path]) => path)).toEqual([listPath, sqlPath]);
        const stmt = fetchSyncPost.mock.calls[1][1].stmt;
        expect(stmt).toContain(`a.box = '${first.id}'`);
        expect(stmt).toContain("a.block_id = a.root_id and b.id = b.root_id and b.type = 'd'");
        expect(stmt).toContain("a.name = 'custom-dailynote-20260109' and a.value = '20260109'");
        expect(open).toHaveBeenCalledExactlyOnceWith(docId);
    });

    it("reuses the native daily-note notebook when it is still open", async () => {
        const { host, responses, selectNotebook, open, run } = fixture();
        responses[listPath] = success({ notebooks: [first, second] });
        host.storage[localKey] = second.id;

        await run();

        expect(selectNotebook).not.toHaveBeenCalled();
        expect(fetchSyncPost.mock.calls.map(([path]) => path)).toEqual([listPath, sqlPath]);
        expect(fetchSyncPost.mock.calls[1][1].stmt).toContain(`a.box = '${second.id}'`);
        expect(open).toHaveBeenCalledExactlyOnceWith(docId);
    });

    it.each([false, true])("remembers an explicit notebook choice with read-only mode set to %s", async (readonly) => {
        const { host, responses, selectNotebook, open, run } = fixture();
        host.config.readonly = readonly;
        responses[listPath] = success({ notebooks: [first, second] });
        selectNotebook.mockResolvedValue(second.id);

        await run();

        expect(selectNotebook).toHaveBeenCalledExactlyOnceWith([first, second]);
        expect(host.storage[localKey]).toBe(second.id);
        expect(fetchSyncPost.mock.calls.map(([path]) => path)).toEqual(readonly ? [listPath, sqlPath] : [listPath, storagePath, sqlPath]);
        if (!readonly) expect(fetchSyncPost).toHaveBeenCalledWith(storagePath, { app: "app", key: localKey, val: second.id });
        expect(open).toHaveBeenCalledExactlyOnceWith(docId);
    });

    it.each([undefined, "invalid"])("ignores a canceled or invalid notebook choice (%s)", async (choice) => {
        const { responses, selectNotebook, open, run } = fixture();
        responses[listPath] = success({ notebooks: [first, second] });
        selectNotebook.mockResolvedValue(choice);

        await run();

        expect(fetchSyncPost.mock.calls.map(([path]) => path)).toEqual([listPath]);
        expect(open).not.toHaveBeenCalled();
    });

    it("reports when no notebook is available", async () => {
        const { responses, selectNotebook, open, run } = fixture();
        responses[listPath] = success({ notebooks: [{ ...first, closed: true }] });

        await expect(run()).rejects.toThrow("sticky.dailyNoNotebook");

        expect(selectNotebook).not.toHaveBeenCalled();
        expect(open).not.toHaveBeenCalled();
    });

    it("creates a missing daily note once and waits for the index before opening", async () => {
        const { responses, open, run } = fixture();
        responses[sqlPath] = success([]);
        let finishIndex!: (value: unknown) => void;
        responses[flushPath] = new Promise((resolve) => { finishIndex = resolve; });
        const pending = run();
        await run();
        await vi.waitFor(() => expect(fetchSyncPost).toHaveBeenCalledWith(flushPath, {}));
        expect(open).not.toHaveBeenCalled();
        finishIndex(success(null));
        await pending;

        expect(fetchSyncPost.mock.calls.map(([path]) => path)).toEqual([listPath, sqlPath, createPath, flushPath]);
        expect(fetchSyncPost).toHaveBeenCalledWith(createPath, { notebook: first.id, app: "app" });
        expect(open).toHaveBeenCalledExactlyOnceWith(docId);
    });

    it("reports an absent daily note in read-only mode", async () => {
        const { host, responses, open, run } = fixture();
        host.config.readonly = true;
        responses[sqlPath] = success([]);

        await expect(run()).rejects.toThrow("sticky.dailyReadonly");

        expect(fetchSyncPost.mock.calls.map(([path]) => path)).toEqual([listPath, sqlPath]);
        expect(open).not.toHaveBeenCalled();
    });

    it("reports an invalid ID from the official creation endpoint", async () => {
        const { responses, open, run } = fixture();
        responses[sqlPath] = success([]);
        responses[createPath] = success({ id: "invalid" });

        await expect(run()).rejects.toThrow("sticky.dailyInvalidDocument");

        expect(open).not.toHaveBeenCalled();
    });

    it("registers the system binding and closes its notebook chooser on unload", async () => {
        const { responses, open } = fixture();
        responses[listPath] = success({ notebooks: [first, second] });
        const addCommand = vi.fn<Plugin["addCommand"]>();
        const focusCurrentWindow = vi.fn();
        const ctx = { app: { appId: "app" }, sticky: { windows: { open, focusCurrentWindow } } } as unknown as PluginContext;
        let pending: Promise<void> | undefined;
        const unload = installDailyNoteCommand({ addCommand } as unknown as Plugin, ctx, (action) => { pending = action(); });
        const close = vi.fn();
        svelteDialog.mockImplementation(({ callback }) => ({
            close: close.mockImplementation(callback),
            dialog: { element: { querySelector: () => null } },
        }));

        const [command] = addCommand.mock.calls[0];
        expect(command).toMatchObject({ langKey: "stickyOpenTodayDailyNote", hotkey: "⌥⇧⌘5" });
        command.globalCallback?.();
        await vi.waitFor(() => expect(svelteDialog).toHaveBeenCalledOnce());
        expect(focusCurrentWindow).toHaveBeenCalledOnce();

        unload();
        await pending;
        expect(close).toHaveBeenCalledOnce();
        expect(open).not.toHaveBeenCalled();
        expect(fetchSyncPost.mock.calls.map(([path]) => path)).toEqual([listPath]);
    });

    it.each([sqlPath, createPath])("stops after an in-flight request to %s if the plugin unloads", async (blockedPath) => {
        const { controller, responses, open, run } = fixture();
        responses[sqlPath] = success([]);
        let finishRequest!: (value: unknown) => void;
        responses[blockedPath] = new Promise((resolve) => { finishRequest = resolve; });

        const pending = run();
        await vi.waitFor(() => expect(fetchSyncPost).toHaveBeenCalledWith(blockedPath, expect.anything()));
        controller.abort();
        finishRequest(blockedPath === sqlPath ? success([]) : success({ id: docId }));
        await pending;
        await run();

        expect(fetchSyncPost.mock.calls.map(([path]) => path)).toEqual(blockedPath === sqlPath ? [listPath, sqlPath] : [listPath, sqlPath, createPath]);
        expect(open).not.toHaveBeenCalled();
    });
});
