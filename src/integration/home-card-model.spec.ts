import { afterEach, describe, expect, it, vi } from "vitest";
import type { PluginContext } from "@/context";
import type { QueryState } from "@/data/query-runtime";
import type { StickyNote } from "@/sticky/model";
import type { StickySurface } from "@/sticky/management";
import { StickyHomeCardModel, readHomeCardConfig } from "./home-card-model";

const note = (id: string, title: string, updated = "20261118000000"): StickyNote => ({
    id, title, updated, summary: `${title} body`, hpath: `/${title}`, isSticky: true, archived: false, color: "theme", fontSize: null, tags: [],
});
const models: StickyHomeCardModel[] = [];
afterEach(() => { for (const model of models.splice(0)) model.dispose(); });
function setup(supported = true, mobile = false) {
    const queries: ((state: QueryState<StickyNote[]>) => void)[] = [];
    const windowListeners = new Set<() => void>();
    const views = new Map<string, StickySurface[]>();
    const stops: ReturnType<typeof vi.fn>[] = [];
    const ctx = {
        resources: { watch: vi.fn((_source, _query, next) => { queries.push(next); const stop = vi.fn(); stops.push(stop); return stop; }) },
        sticky: {
            service: { source: { plugin: "syplugin-peek-sticky-notes", id: "sticky" }, invalidate: vi.fn() }, create: vi.fn(async () => {}),
            windows: { supported, mobile,
                surfaces: vi.fn((id: string) => views.get(id) ?? [
                    ...(supported ? [{ kind: "desktop", state: "closed", pinned: false } as StickySurface] : []),
                    { kind: "in-app", state: "closed", pinned: false },
                ]),
                subscribe: vi.fn((listener: () => void) => { windowListeners.add(listener); return () => windowListeners.delete(listener); }),
                locate: vi.fn(), dockSurface: vi.fn(), closeSurface: vi.fn(), pin: vi.fn(), openDocument: vi.fn(),
            },
        },
        openManager: vi.fn(), openSettings: vi.fn(),
    } as unknown as PluginContext;
    const create = (config = {}) => { const model = new StickyHomeCardModel(ctx, config); models.push(model); return model; };
    const emit = (data: StickyNote[], index?: number) => {
        const next: QueryState<StickyNote[]> = { data, status: "ready", refreshing: false, stale: false };
        if (index === undefined) queries.forEach((listener) => listener(next)); else queries[index](next);
    };
    return { ctx, create, emit, queries, views, windowListeners, stops };
}

describe("sticky home card model", () => {
    it("opens documents and ignores desktop window filters on mobile", async () => {
        const test = setup(false, true), model = test.create({ state: "pinned", view: "desktop" });
        test.emit([note("one", "Alpha")]);
        expect(model.getState().rows).toHaveLength(1);
        await model.action("document", { noteId: "one" });
        await model.action("create");
        expect(test.ctx.sticky.windows.openDocument).toHaveBeenCalledExactlyOnceWith("one");
        expect(test.ctx.sticky.create).toHaveBeenCalledExactlyOnceWith("document");
        expect(test.ctx.sticky.windows.surfaces).not.toHaveBeenCalled();
        expect(model.exportConfig()).toMatchObject({ config: { state: "pinned", view: "desktop" } });
    });
    it("keeps each card's search, surface and presentation independent", async () => {
        const test = setup(), first = test.create(), second = test.create();
        test.emit([note("one", "Alpha"), note("two", "Beta")]);
        expect(test.ctx.resources.watch).toHaveBeenCalledWith(test.ctx.sticky.service.source, { itemId: "", values: {}, limit: 0 }, expect.any(Function));
        first.refresh("initial"); second.refresh("initial");
        expect(test.ctx.sticky.service.invalidate).not.toHaveBeenCalled();
        first.change("search", "Alpha"); first.change("view", "desktop");
        first.change("showSummary", false);
        expect(first.getState()).toMatchObject({ view: "desktop", showSummary: false });
        expect(first.getState().rows.map((row) => row.id)).toEqual(["one"]);
        expect(second.getState().rows).toHaveLength(2);
        expect(second.exportConfig()).toMatchObject({ ok: true, config: { search: "", view: "in-app", showSummary: true } });
        await first.action("create");
        expect(test.ctx.sticky.create).toHaveBeenCalledWith("floating");
    });

    it("combines saved stars with search, scope and live surface state", () => {
        const test = setup(), model = test.create({ starred: true, scope: "archived", state: "visible", search: "Alpha" });
        const alpha = { ...note("one", "Alpha"), archived: true, managerPinned: true };
        test.emit([alpha, { ...alpha, id: "two", managerPinned: false }, { ...alpha, id: "three", archived: false },
            { ...note("four", "Beta"), archived: true, managerPinned: true }]);
        expect(model.getState().rows).toHaveLength(0);
        for (const id of ["one", "two", "three", "four"]) test.views.set(id, [{ kind: "in-app", state: "visible", pinned: false }]);
        for (const listener of test.windowListeners) listener();
        expect(model.getState().rows).toEqual([alpha]);
        model.clearFilters();
        expect(model.exportConfig()).toMatchObject({ config: { starred: false, scope: "active", search: "", state: "all" } });
    });

    it("retains rows through refresh and sorts by creation rather than modification", () => {
        const test = setup(), model = test.create();
        const older = "20261117000000-aaaaaaa", newer = "20261118000000-bbbbbbb";
        const data = [note(older, "Older"), note(newer, "Newer")];
        test.emit(data);
        const initial = model.getState().rows;
        model.refresh("retry");
        test.queries[0]({ status: "ready", data, refreshing: true, stale: false });
        expect(model.getState().refreshing).toBe(true);
        expect(model.getState().rows).toBe(initial);
        test.queries[0]({ status: "loading", refreshing: true, stale: false });
        expect(model.getState().rows).toBe(initial);
        expect(test.ctx.sticky.windows.surfaces).toHaveBeenCalledTimes(2);
        test.emit([note(older, "Edited older note", "20261119000000"), data[1]]);
        const updated = model.getState().rows;
        expect(updated.map((row) => row.id)).toEqual([newer, older]);
        expect(updated[0]).toBe(initial[0]);
        expect(updated[1].title).toBe("Edited older note");
        expect(test.ctx.sticky.service.invalidate).toHaveBeenCalledOnce();
    });

    it("updates docked and visible filters without another document read", () => {
        const test = setup(), model = test.create();
        test.emit([note("one", "Alpha"), note("two", "Beta")]); model.change("state", "docked");
        expect(model.getState().rows).toHaveLength(0);
        test.views.set("one", [{ kind: "desktop", state: "docked", pinned: true, display: "Display 2" }, { kind: "in-app", state: "closed", pinned: false }]);
        for (const listener of test.windowListeners) listener();
        expect(model.getState().rows.map((row) => row.id)).toEqual(["one"]);
        model.change("state", "visible");
        for (const state of ["docked", "opening", "minimized", "closed"] as const) {
            test.views.set("one", [{ kind: "desktop", state, pinned: true }]);
            for (const listener of test.windowListeners) listener(); expect(model.getState().rows).toHaveLength(0);
        }
        model.change("state", "pinned"); expect(model.getState().rows).toHaveLength(0);
        expect(test.ctx.resources.watch).toHaveBeenCalledOnce(); expect(test.ctx.sticky.service.invalidate).not.toHaveBeenCalled();
    });

    it("routes each row operation to the chosen surface and refuses missing or archived notes", async () => {
        const test = setup(), model = test.create({ view: "desktop" });
        test.views.set("one", [{ kind: "desktop", state: "visible", pinned: false }, { kind: "in-app", state: "visible", pinned: false }]);
        test.emit([note("one", "Alpha")]);
        for (const action of ["dock", "pin", "close", "document"] as const) await model.action(action, { noteId: "one" });
        expect(test.ctx.sticky.windows.dockSurface).toHaveBeenCalledWith("one", "desktop");
        expect(test.ctx.sticky.windows.pin).toHaveBeenCalledWith("one", true); expect(test.ctx.sticky.windows.closeSurface).toHaveBeenCalledWith("one", "desktop");
        expect(test.ctx.sticky.windows.openDocument).toHaveBeenCalledWith("one");
        test.views.set("one", [{ kind: "desktop", state: "docked", pinned: false }]);
        await model.action("show", { noteId: "one" });
        expect(test.ctx.sticky.windows.locate).toHaveBeenCalledWith("one", "desktop");
        test.emit([{ ...note("one", "Alpha"), archived: true }]); model.change("scope", "archived");
        await model.action("show", { noteId: "one" });
        await model.action("openSticky", { noteId: "one" });
        expect(test.ctx.sticky.windows.locate).toHaveBeenCalledOnce();
        test.emit([]);
        await model.action("document", { noteId: "one" });
        expect(test.ctx.sticky.windows.openDocument).toHaveBeenCalledOnce();
    });

    it("opens desktop stickies by default and forwards native modifiers for documents", async () => {
        const test = setup(), model = test.create({ view: "in-app", scope: "all" });
        test.emit([note("active", "Alpha"), { ...note("archived", "Beta"), archived: true }]);
        await model.action("openSticky", { noteId: "active" });
        await model.action("openSticky", { noteId: "active", modifiers: { ctrlKey: true } });
        await model.action("openSticky", { noteId: "active", modifiers: { metaKey: true } });
        expect(vi.mocked(test.ctx.sticky.windows.locate).mock.calls).toEqual([
            ["active", "desktop"], ["active", "in-app"], ["active", "in-app"],
        ]);
        await model.action("document", { noteId: "archived", modifiers: { shiftKey: true } });
        await model.action("document", { noteId: "active", modifiers: { altKey: true } });
        expect(vi.mocked(test.ctx.sticky.windows.openDocument).mock.calls).toEqual([
            ["archived", { shiftKey: true }], ["active", { altKey: true }],
        ]);
    });

    it("revalidates row membership and live window state before an open menu executes", async () => {
        const test = setup(), model = test.create({ state: "visible", view: "desktop" });
        test.views.set("one", [{ kind: "desktop", state: "visible", pinned: false }, { kind: "in-app", state: "visible", pinned: false }]);
        test.emit([note("one", "Alpha")]);
        expect(model.getState().rows).toHaveLength(1);
        test.views.set("one", [{ kind: "desktop", state: "docked", pinned: true }, { kind: "in-app", state: "visible", pinned: false }]);
        await model.action("dock", { noteId: "one" });
        expect(test.ctx.sticky.windows.dockSurface).not.toHaveBeenCalled();
        await model.action("pin", { noteId: "one" });
        expect(test.ctx.sticky.windows.pin).not.toHaveBeenCalled();
        await model.action("unpin", { noteId: "one" });
        expect(test.ctx.sticky.windows.pin).toHaveBeenCalledWith("one", false);
        test.views.set("one", [{ kind: "desktop", state: "docked", pinned: true }, { kind: "in-app", state: "closed", pinned: false }]);
        await model.action("close", { noteId: "one" });
        expect(test.ctx.sticky.windows.closeSurface).not.toHaveBeenCalled();
        model.change("search", "Beta");
        await model.action("document", { noteId: "one" });
        expect(test.ctx.sticky.windows.openDocument).not.toHaveBeenCalled();
        expect(test.ctx.sticky.service.invalidate).not.toHaveBeenCalled();
    });

    it("clears only its filters in one update and keeps tag search behavior", () => {
        const test = setup(), model = test.create({ search: "meeting", scope: "all", state: "closed", view: "desktop", density: "comfortable", showSummary: false });
        test.emit([{ ...note("one", "Alpha"), tags: ["work/meeting"] }, note("two", "Beta")]);
        expect(model.getState().rows.map(({ id }) => id)).toEqual(["one"]);
        const listener = vi.fn();
        model.subscribe(listener);
        model.clearFilters();
        model.clearFilters();
        expect(listener).toHaveBeenCalledOnce();
        expect(model.getState().rows).toHaveLength(2);
        expect(model.exportConfig()).toEqual({
            ok: true,
            config: { search: "", scope: "active", state: "all", view: "desktop", starred: false, showSummary: false },
        });
    });

    it("normalizes browser-only cards and still offers manager and settings actions", async () => {
        const test = setup(false), model = test.create({ view: "desktop", state: "pinned" });
        model.change("view", "desktop"); await model.action("create"); await model.action("manager"); await model.action("settings");
        expect(test.ctx.sticky.create).toHaveBeenCalledWith("in-app"); expect(test.ctx.openManager).toHaveBeenCalledOnce();
        expect(test.ctx.openSettings).toHaveBeenCalledWith("sticky"); expect(model.exportConfig()).toMatchObject({ config: { view: "in-app", state: "all" } });
        test.emit([note("one", "Alpha")]);
        await model.action("openSticky", { noteId: "one" });
        expect(test.ctx.sticky.windows.locate).toHaveBeenCalledWith("one", "in-app");
        expect(readHomeCardConfig({ search: "", scope: "unknown", state: "unknown", density: "comfortable", showSummary: false }, false))
            .toEqual({ search: "", scope: "active", state: "all", view: "in-app", starred: false, showSummary: false });
    });

    it("does not reread native window state for appearance, global actions or blocking changes", async () => {
        const test = setup(), model = test.create();
        test.emit([note("one", "Alpha"), note("two", "Beta")]);
        const readSurfaces = vi.mocked(test.ctx.sticky.windows.surfaces);
        const initial = model.getState(); expect(readSurfaces).toHaveBeenCalledTimes(2);
        model.change("showSummary", false); model.change("view", "desktop");
        model.setInteractionBlocked(true); model.setInteractionBlocked(false); await model.action("manager");
        expect(model.getState().rows).toBe(initial.rows); expect(readSurfaces).toHaveBeenCalledTimes(2);
        const listener = vi.fn(); model.subscribe(listener); model.change("showSummary", false);
        expect(listener).not.toHaveBeenCalled();
        test.views.set("one", [{ kind: "desktop", state: "docked", pinned: false }]);
        for (const update of test.windowListeners) update();
        expect(model.getState().surfaces.one[0].state).toBe("docked"); expect(readSurfaces).toHaveBeenCalledTimes(4);
        model.change("search", "Alpha"); expect(model.getState().rows.map((row) => row.id)).toEqual(["one"]);
        expect(readSurfaces).toHaveBeenCalledTimes(5); expect(test.ctx.sticky.service.invalidate).not.toHaveBeenCalled();
    });
    it("stops subscriptions synchronously without closing business windows or accepting late results", async () => {
        const test = setup(), model = test.create(), listener = vi.fn(); model.subscribe(listener);
        model.setInteractionBlocked(true); model.change("search", "ignored"); await model.action("create");
        expect(test.ctx.sticky.create).not.toHaveBeenCalled(); expect(model.getState().search).toBe("");
        listener.mockClear(); model.dispose(); model.dispose(); test.emit([note("one", "Alpha")]); await model.action("create");
        expect(listener).not.toHaveBeenCalled(); expect(test.stops[0]).toHaveBeenCalledOnce(); expect(test.windowListeners.size).toBe(0);
        expect(test.ctx.sticky.windows.closeSurface).not.toHaveBeenCalled(); expect(test.ctx.sticky.create).not.toHaveBeenCalled();
    });

    it("keeps action failures local and ignores completion after disposal", async () => {
        const test = setup(), model = test.create();
        vi.mocked(test.ctx.openManager).mockRejectedValueOnce(new Error("Manager failed"));
        await model.action("manager"); expect(model.getState().error).toBe("Manager failed");
        model.refresh("retry"); expect(model.getState().error).toBe("");
        let finish!: () => void; vi.mocked(test.ctx.openManager).mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve; }));
        const pending = model.action("manager"), listener = vi.fn(); model.subscribe(listener); model.dispose(); finish(); await pending;
        expect(listener).not.toHaveBeenCalled();
    });
});
