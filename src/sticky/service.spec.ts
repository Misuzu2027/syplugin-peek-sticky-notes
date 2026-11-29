import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StickyService } from "./service";
import { StickyCreationError, StickyNoteUnavailableError, type stickyRepository } from "./repository";
import { STICKY_COMPANION, STICKY_COLOR, STICKY_COLORS, STICKY_FONT, STICKY_MANAGER_PIN } from "./model";
import { DEFAULT_DEVICE_SETTINGS, type DeviceSettingsStore } from "@/settings";
import type { StickyTargetStore } from "./target-store";
import { setI18n } from "@/i18n";
import zh from "../../public/i18n/zh-CN.json";

function fixture(flushDocumentEdits?: (id: string) => Promise<void>) {
    const repository = { list: vi.fn().mockResolvedValue([]), read: vi.fn(), attrs: vi.fn().mockResolvedValue(undefined),
        setArchived: vi.fn<typeof stickyRepository.setArchived>(), descendantIds: vi.fn<typeof stickyRepository.descendantIds>(),
        readFloating: vi.fn(), makeSticky: vi.fn().mockResolvedValue(undefined), detach: vi.fn().mockResolvedValue(undefined),
        documentTags: vi.fn().mockResolvedValue(["Own"]), updateDocumentTags: vi.fn<typeof stickyRepository.updateDocumentTags>().mockResolvedValue({ tags: ["New"], changed: true }),
        create: vi.fn().mockResolvedValue("20261117000000-aaaaaaa"), rename: vi.fn(), remove: vi.fn() };
    const broadcast = vi.fn();
    const settings = { key: "notes:device-settings", get: vi.fn(() => DEFAULT_DEVICE_SETTINGS) };
    const service = new StickyService({ get: () => ({ notebook: "20261117000000-bbbbbbb", parentId: "" }) } as StickyTargetStore,
        settings as unknown as DeviceSettingsStore, repository as unknown as typeof stickyRepository, broadcast, flushDocumentEdits);
    return { service, repository, broadcast, settings };
}
const rotationSettings = { ...DEFAULT_DEVICE_SETTINGS, stickyRotateColors: true };
function rotationFixture() {
    const view = fixture();
    view.settings.get.mockReturnValue(rotationSettings);
    return view;
}

describe("sticky service", () => {
    beforeEach(() => {
        const data = new Map<string, string>();
        vi.stubGlobal("localStorage", {
            getItem: (key: string) => data.get(key) ?? null,
            setItem: (key: string, value: string) => data.set(key, value),
        });
    });
    afterEach(() => vi.unstubAllGlobals());

    it("deletes nested selections once, saves their editors and continues after a failed root", async () => {
        const save = vi.fn().mockResolvedValue(undefined);
        const { service, repository, broadcast } = fixture(save);
        repository.descendantIds.mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce(["child", "extra"]);
        const plan = await service.planDocumentRemoval(["child", "other", "parent"]);
        repository.remove.mockRejectedValueOnce(new Error("offline"));
        const result = await service.removeDocumentGroups(plan);
        expect(repository.remove.mock.calls).toEqual([["other", []], ["parent", ["child", "extra"]]]);
        expect(save.mock.calls.flat()).toEqual(["other", "parent", "child", "extra"]);
        expect(result.succeeded).toEqual(["parent", "child"]);
        expect(result.failed.map(({ id }) => id)).toEqual(["other"]);
        expect(broadcast).toHaveBeenCalledExactlyOnceWith(new Set(["parent", "child", "extra"]));
    });

    it("loads the index without bodies and refreshes bodies only for the subscribed page", async () => {
        const { service, repository } = fixture();
        await service.libraryIndex.query();
        expect(repository.list).toHaveBeenLastCalledWith(undefined, false);
        const ids = new Set(["20261117000000-aaaaaaa"]);
        const page = service.libraryPage(ids);
        await page.query();
        expect(repository.list).toHaveBeenLastCalledWith(ids);
        const refresh = vi.fn(), stop = page.subscribe(refresh);
        service.invalidate(false, new Set(["20261117000000-bbbbbbb"]));
        expect(refresh).not.toHaveBeenCalled();
        service.invalidate(false, ids);
        service.invalidate(false);
        expect(refresh).toHaveBeenCalledTimes(2);
        stop();
    });
    it("coalesces repeated create actions until creation finishes", async () => {
        const { service, repository } = fixture();
        const first = service.create();
        expect(service.create()).toBe(first);
        await first;
        expect(repository.create).toHaveBeenCalledTimes(1);
        await service.create();
        expect(repository.create.mock.calls.map(([, , color]) => color)).toEqual(["theme", "theme"]);
    });
    it("uses the saved title template or the localized default", async () => {
        const { service, repository, settings } = fixture();
        setI18n(zh);
        try {
            await service.create();
            expect(repository.create).toHaveBeenLastCalledWith(expect.anything(), '${date("MM月DD日")}-便签${seq}', "theme", undefined);
            const template = "灵感-${seq}";
            settings.get.mockReturnValue({ ...DEFAULT_DEVICE_SETTINGS, stickyTitleTemplate: template });
            await service.create();
            expect(repository.create).toHaveBeenLastCalledWith(expect.anything(), template, "theme", undefined);
        } finally { setI18n({}); }
    });
    it("continues the paper color sequence in a new service and wraps after the last color", async () => {
        const first = rotationFixture();
        await first.service.create();
        const second = rotationFixture();
        const [firstColor, ...remainingColors] = STICKY_COLORS.filter((color) => color !== "theme");
        const continuedCycle = [...remainingColors, firstColor];
        for (const _color of continuedCycle) await second.service.create();
        expect(first.repository.create).toHaveBeenCalledWith(expect.anything(), expect.any(String), firstColor, undefined);
        expect(second.repository.create.mock.calls.map(([, , color]) => color)).toEqual(continuedCycle);
    });
    it("resumes two independent selection-order cycles across service restarts and scope edits", async () => {
        const first = rotationFixture(), second = rotationFixture();
        const options: typeof DEFAULT_DEVICE_SETTINGS = { ...rotationSettings, colorQueue: ["pink", "blue"],
            rotateCompanions: true, companionQueue: ["gpt", "bear", "bunny"] };
        for (const app of [first, second]) app.settings.get.mockReturnValue(options);
        await first.service.create();
        for (let i = 0; i < 5; i++) await second.service.create();
        expect([...first.repository.create.mock.calls, ...second.repository.create.mock.calls].map(args => args.slice(2))).toEqual([
            ["pink", "gpt"], ["blue", "bear"], ["pink", "bunny"], ["blue", "gpt"], ["pink", "bear"], ["blue", "bunny"],
        ]);
        second.settings.get.mockReturnValue({ ...options, companionQueue: ["fox", "bunny", "cat"], colorQueue: ["red"] });
        await second.service.create();
        expect(second.repository.create.mock.lastCall?.slice(2)).toEqual(["red", "cat"]);
        second.settings.get.mockReturnValue({ ...options, companionQueue: ["fox"], colorQueue: ["red"] });
        await second.service.create();
        expect(second.repository.create.mock.lastCall?.slice(2)).toEqual(["red", "fox"]);
        second.settings.get.mockReturnValue({ ...options, rotateCompanions: false });
        await second.service.create();
        expect(second.repository.create.mock.lastCall?.[3]).toBeUndefined();
    });
    it("reuses both assigned items on retry and manual changes do not consume the next pair", async () => {
        const { service, repository, settings } = rotationFixture();
        const id = "20261117000000-aaaaaaa";
        settings.get.mockReturnValue({ ...rotationSettings, rotateCompanions: true, companionQueue: ["fox", "gpt"] });
        repository.create.mockRejectedValueOnce(new StickyCreationError(id));
        await expect(service.create()).rejects.toBeInstanceOf(StickyCreationError);
        settings.get.mockReturnValue({ ...rotationSettings, rotateCompanions: true, companionQueue: ["bear", "fox", "dragon"] });
        await service.create();
        expect(repository.attrs).toHaveBeenCalledWith(id, expect.objectContaining({ [STICKY_COLOR]: "yellow", [STICKY_COMPANION]: "fox" }));
        await service.update(id, { companion: "bear" });
        expect(repository.attrs).toHaveBeenLastCalledWith(id, { [STICKY_COMPANION]: "bear" });
        await service.update(id, { companion: undefined });
        expect(repository.attrs).toHaveBeenLastCalledWith(id, { [STICKY_COMPANION]: "" });
        await service.makeSticky(id);
        await service.create();
        expect(repository.create.mock.lastCall?.slice(2)).toEqual(["orange", "dragon"]);
    });
    it("shares the rotation across services creating at the same time", async () => {
        let pending = Promise.resolve();
        const request = vi.fn((_key: string, create: () => Promise<string>) => {
            const result = pending.then(create);
            pending = result.then(() => undefined);
            return result;
        });
        vi.stubGlobal("navigator", { locks: { request } });
        const first = rotationFixture(), second = rotationFixture();
        await Promise.all([first.service.create(), second.service.create()]);
        expect(request.mock.calls.map(([key]) => key)).toEqual(["notes:device-settings:color-rotation", "notes:device-settings:color-rotation"]);
        expect(first.repository.create).toHaveBeenCalledWith(expect.anything(), expect.any(String), "yellow", undefined);
        expect(second.repository.create).toHaveBeenCalledWith(expect.anything(), expect.any(String), "orange", undefined);
    });
    it("uses the configured color while rotation is off and resumes the sequence when re-enabled", async () => {
        const { service, repository, settings } = rotationFixture();
        await service.create();
        settings.get.mockReturnValue({ ...rotationSettings, stickyColor: "rain-gray", stickyRotateColors: false });
        await service.create();
        await service.create();
        settings.get.mockReturnValue({ ...rotationSettings, stickyColor: "rain-gray" });
        await service.create();
        expect(repository.create.mock.calls.map(([, , color]) => color)).toEqual(["yellow", "rain-gray", "rain-gray", "orange"]);
    });
    it("tries the same rotation color again if document creation fails", async () => {
        const { service, repository } = rotationFixture();
        repository.create.mockRejectedValueOnce(new Error("notebook unavailable"));
        await expect(service.create()).rejects.toThrow("notebook unavailable");
        await service.create();
        expect(repository.create.mock.calls.map(([, , color]) => color)).toEqual(["yellow", "yellow"]);
    });
    it("keeps rotating in memory if saving progress fails", async () => {
        vi.stubGlobal("localStorage", {
            getItem: () => "yellow",
            setItem: () => { throw new Error("storage unavailable"); },
        });
        const { service, repository } = rotationFixture();
        await service.create();
        await service.create();
        expect(repository.create.mock.calls.map(([, , color]) => color)).toEqual(["orange", "red"]);
    });
    it("retries attributes on the same document after partial creation failure", async () => {
        const { service, repository, settings } = rotationFixture();
        const id = "20261117000000-aaaaaaa";
        repository.create.mockRejectedValueOnce(new StickyCreationError(id));
        await expect(service.create()).rejects.toBeInstanceOf(StickyCreationError);
        settings.get.mockReturnValue({ ...rotationSettings, stickyColor: "pink", stickyRotateColors: false });
        repository.attrs.mockRejectedValueOnce(new Error("still offline"));
        await expect(service.create()).rejects.toThrow("still offline");
        expect(await service.create()).toBe(id);
        expect(repository.create).toHaveBeenCalledTimes(1);
        expect(repository.attrs).toHaveBeenCalledTimes(2);
        for (const call of repository.attrs.mock.calls) expect(call).toEqual([id, expect.objectContaining({ [STICKY_COLOR]: "yellow" })]);
        settings.get.mockReturnValue(rotationSettings);
        await service.create();
        expect(repository.create).toHaveBeenLastCalledWith(expect.anything(), expect.any(String), "orange", undefined);
    });
    it("invalidates every subscriber only after successful writes and supports inherited font size", async () => {
        const { service, repository, broadcast } = fixture();
        const changed = vi.fn(); service.subscribe(changed);
        repository.attrs.mockRejectedValueOnce(new Error("read only"));
        await expect(service.update("id", { fontSize: 18 })).rejects.toThrow();
        expect(changed).not.toHaveBeenCalled();
        await service.update("id", { fontSize: null });
        expect(repository.attrs).toHaveBeenLastCalledWith("id", { [STICKY_FONT]: "" });
        expect(changed).toHaveBeenCalledTimes(1); expect(broadcast).toHaveBeenCalledTimes(1);
        service.invalidate(false); expect(changed).toHaveBeenCalledTimes(2); expect(broadcast).toHaveBeenCalledTimes(1);
    });
    it("targets metadata writes and document notifications while preserving full invalidation", async () => {
        const { service, broadcast } = fixture();
        const first = "20261117000000-aaaaaaa", second = "20261117000000-bbbbbbb";
        const list = vi.fn(), firstNote = vi.fn(), secondNote = vi.fn();
        service.source.subscribe(list);
        service.subscribe(firstNote, first);
        const stopSecond = service.subscribe(secondNote, second);
        await service.update(first, { color: "blue" });
        expect(list).toHaveBeenCalledExactlyOnceWith(new Set([first]));
        expect(firstNote).toHaveBeenCalledExactlyOnceWith(new Set([first]));
        expect(secondNote).not.toHaveBeenCalled();
        expect(broadcast).toHaveBeenCalledExactlyOnceWith(new Set([first]));
        service.invalidate(false, new Set([second]));
        expect(firstNote).toHaveBeenCalledTimes(1);
        expect(secondNote).toHaveBeenCalledExactlyOnceWith(new Set([second]));
        stopSecond();
        service.invalidate(false);
        expect(firstNote).toHaveBeenLastCalledWith(undefined);
        expect(list).toHaveBeenLastCalledWith(undefined);
        expect(secondNote).toHaveBeenCalledTimes(1);
        expect(broadcast).toHaveBeenCalledTimes(1);
    });
    it("rejects empty and path-like titles before writing", async () => {
        const { service, repository } = fixture();
        await expect(service.rename("id", " ")).rejects.toThrow();
        await expect(service.rename("id", "one/two")).rejects.toThrow();
        expect(repository.rename).not.toHaveBeenCalled();
    });
    it("reads document tags and only notifies readers after a successful document tag write", async () => {
        const { service, repository, broadcast } = fixture();
        const changed = vi.fn(); service.subscribe(changed);
        await expect(service.documentTags("id")).resolves.toEqual(["Own"]);
        expect(repository.documentTags).toHaveBeenCalledWith("id");
        expect(changed).not.toHaveBeenCalled();
        repository.updateDocumentTags.mockRejectedValueOnce(new Error("offline"));
        const patch = { add: ["New"] };
        await expect(service.updateDocumentTags("id", patch)).rejects.toThrow("offline");
        expect(changed).not.toHaveBeenCalled(); expect(broadcast).not.toHaveBeenCalled();
        await expect(service.updateDocumentTags("id", patch)).resolves.toEqual(["New"]);
        expect(repository.updateDocumentTags).toHaveBeenLastCalledWith("id", patch);
        repository.updateDocumentTags.mockResolvedValueOnce({ tags: ["New"], changed: false });
        await service.updateDocumentTags("id", patch);
        expect(changed).toHaveBeenCalledTimes(1); expect(broadcast).toHaveBeenCalledTimes(1);
    });
    it("reads ordinary floating documents without publishing a manager change", async () => {
        const { service, repository, broadcast } = fixture();
        repository.readFloating.mockResolvedValue({ id: "doc", isSticky: false });
        await expect(service.readFloating("doc")).resolves.toEqual({ id: "doc", isSticky: false });
        expect(repository.readFloating).toHaveBeenCalledExactlyOnceWith("doc"); expect(broadcast).not.toHaveBeenCalled();
    });
    it("marks existing documents and detaches notes only after successful repository actions", async () => {
        const { service, repository, broadcast } = fixture();
        const changed = vi.fn(); service.subscribe(changed);
        repository.makeSticky.mockRejectedValueOnce(new Error("conversion failed"));
        await expect(service.makeSticky("doc")).rejects.toThrow("conversion failed");
        expect(changed).not.toHaveBeenCalled();
        await service.makeSticky("doc");
        expect(repository.makeSticky).toHaveBeenLastCalledWith("doc", DEFAULT_DEVICE_SETTINGS.stickyColor);
        expect(changed).toHaveBeenCalledTimes(1);
        repository.detach.mockRejectedValueOnce(new Error("detach failed"));
        await expect(service.detach("doc")).rejects.toThrow("detach failed");
        expect(changed).toHaveBeenCalledTimes(1);
        await service.detach("doc");
        expect(repository.detach).toHaveBeenLastCalledWith("doc");
        expect(changed).toHaveBeenCalledTimes(2); expect(broadcast).toHaveBeenCalledTimes(2);
        expect(repository.remove).not.toHaveBeenCalled();
    });
    it("stores manager pin as a document attribute distinct from native window pin", async () => {
        const { service, repository } = fixture();
        await service.update("id", { managerPinned: true });
        expect(repository.attrs).toHaveBeenLastCalledWith("id", { [STICKY_MANAGER_PIN]: "1" });
        await service.update("id", { managerPinned: false });
        expect(repository.attrs).toHaveBeenLastCalledWith("id", { [STICKY_MANAGER_PIN]: "" });
    });
    it("deduplicates bulk archive requests and distinguishes successful changes from notes already in that state", async () => {
        const { service, repository, broadcast } = fixture();
        const changed = vi.fn(); service.subscribe(changed);
        const unavailable = new StickyNoteUnavailableError("not-sticky"), offline = new Error("offline");
        repository.setArchived.mockImplementation(async (id, archived) => {
            if (id === "not-sticky") throw unavailable;
            if (id === "offline") throw offline;
            return id === "one" || !archived;
        });
        const result = await service.batchArchive(["one", "not-sticky", "one", "offline", "two"], true);
        expect(result).toEqual({ succeeded: ["one", "two"], changed: ["one"], failed: [{ id: "not-sticky", error: unavailable }, { id: "offline", error: offline }] });
        expect(repository.setArchived.mock.calls).toEqual([["one", true], ["not-sticky", true], ["offline", true], ["two", true]]);
        expect(changed).toHaveBeenCalledTimes(1); expect(broadcast).toHaveBeenCalledTimes(1);
        await service.batchArchive(["one", "two"], false);
        expect(repository.setArchived).toHaveBeenLastCalledWith("two", false);
        expect(changed).toHaveBeenCalledTimes(2);
    });
    it("sends bulk tag additions as patches and returns every per-document failure", async () => {
        const { service, repository, broadcast } = fixture();
        const changed = vi.fn(); service.subscribe(changed);
        const unavailable = new StickyNoteUnavailableError("not-sticky"), offline = new Error("offline");
        repository.updateDocumentTags.mockImplementation(async (id, patch) => {
            if (id === "not-sticky") throw unavailable;
            if (id === "offline") throw offline;
            return { tags: [...patch.add], changed: true };
        });
        const result = await service.batchAddTags(["one", "not-sticky", "offline", "one", "two"], ["New", "Another"]);
        expect(result).toEqual({ succeeded: ["one", "two"], failed: [{ id: "not-sticky", error: unavailable }, { id: "offline", error: offline }] });
        const patch = { add: ["New", "Another"] };
        expect(repository.updateDocumentTags.mock.calls).toEqual(["one", "not-sticky", "offline", "two"].map((id) => [id, patch, { stickyOnly: true }]));
        expect(repository.documentTags).not.toHaveBeenCalled(); expect(repository.attrs).not.toHaveBeenCalled();
        expect(changed).toHaveBeenCalledTimes(1); expect(broadcast).toHaveBeenCalledTimes(1);
    });
    it("does not invalidate empty or wholly failed batches", async () => {
        const { service, repository, broadcast } = fixture();
        const changed = vi.fn(); service.subscribe(changed);
        expect(await service.batchArchive([], true)).toEqual({ succeeded: [], changed: [], failed: [] });
        repository.setArchived.mockRejectedValue(new Error("unavailable"));
        const archived = await service.batchArchive(["missing", "missing"], false);
        expect(archived.succeeded).toEqual([]); expect(archived.failed).toHaveLength(1); expect(repository.attrs).not.toHaveBeenCalled();
        repository.updateDocumentTags.mockRejectedValue(new Error("unavailable"));
        const tags = await service.batchAddTags(["missing"], ["New"]);
        expect(tags.succeeded).toEqual([]); expect(tags.failed).toHaveLength(1); expect(repository.updateDocumentTags).toHaveBeenCalledOnce();
        expect(changed).not.toHaveBeenCalled(); expect(broadcast).not.toHaveBeenCalled();
    });
    it("waits for pending editor writes before archiving or deleting a document", async () => {
        let finish!: () => void;
        const flush = vi.fn<() => Promise<void>>().mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve; }));
        const { service, repository } = fixture(flush);
        const archiving = service.update("id", { archived: true });
        expect(repository.attrs).not.toHaveBeenCalled();
        finish(); await archiving;
        expect(repository.attrs).toHaveBeenCalledOnce();
        flush.mockRejectedValue(new Error("offline"));
        const result = await service.batchArchive(["id"], true);
        expect(result.failed).toHaveLength(1); expect(repository.setArchived).not.toHaveBeenCalled();
        await expect(service.remove("id", 2)).rejects.toThrow("offline");
        expect(repository.remove).not.toHaveBeenCalled();
    });
    it("starts shared events on the first subscriber and releases them after the last one", () => {
        const { service } = fixture();
        const stop = vi.fn(), start = vi.fn(() => stop);
        service.useEvents(start);
        expect(start).not.toHaveBeenCalled();
        const first = service.subscribe(vi.fn()), second = service.subscribe(vi.fn());
        expect(start).toHaveBeenCalledTimes(1);
        first(); expect(stop).not.toHaveBeenCalled();
        second(); expect(stop).toHaveBeenCalledTimes(1);
        const third = service.subscribe(vi.fn()); expect(start).toHaveBeenCalledTimes(2);
        third(); expect(stop).toHaveBeenCalledTimes(2);
    });
});
