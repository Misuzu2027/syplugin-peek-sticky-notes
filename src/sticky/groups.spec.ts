import { describe, expect, it, vi } from "vitest";
import { StickyGroups, type StickyGroupEntry } from "./groups";

const firstId = "20261120103000-abc1234";
const secondId = "20261120103100-xyz7890";
const desktop: StickyGroupEntry = { id: firstId, surface: "desktop" };
const inApp: StickyGroupEntry = { id: firstId, surface: "in-app" };

function storage(initial?: unknown) {
    let saved = initial;
    const data: Record<string, unknown> = {};
    return {
        name: "sticky", data,
        loadData: vi.fn(async (filename: string) => {
            if (!(filename in data)) data[filename] = structuredClone(saved);
            return data[filename];
        }),
        saveData: vi.fn(async (filename: string, value: unknown) => {
            await Promise.resolve();
            data[filename] = structuredClone(value);
            saved = data[filename];
            return { code: 0, msg: "", data: null };
        }),
    };
}

describe("StickyGroups", () => {
    it("saves one surface, renames, replaces, and deletes the named group", async () => {
        const plugin = storage();
        const changed = vi.fn();
        const groups = new StickyGroups(plugin, changed);
        await groups.load();
        expect(groups.get()).toEqual([]);
        const secondDesktop: StickyGroupEntry = { id: secondId, surface: "desktop" };
        const group = await groups.create("  发布  ", [desktop, secondDesktop, desktop]);
        expect(group).toMatchObject({ name: "发布", entries: [desktop, secondDesktop] });
        expect(plugin.saveData).toHaveBeenLastCalledWith("sticky-groups.json", { version: 1, groups: [group] });

        const replacement: StickyGroupEntry = { id: secondId, surface: "in-app" };
        await groups.rename(group.id, "周末");
        await groups.replace(group.id, [replacement]);
        const reopened = new StickyGroups(plugin);
        await reopened.load();
        expect(reopened.get()).toEqual([{ id: group.id, name: "周末", entries: [replacement] }]);
        await groups.remove(group.id);
        expect(groups.get()).toEqual([]);
        expect(changed).toHaveBeenCalledTimes(4);
    });

    it("validates persisted notes and prevents mutations based on unsupported data", async () => {
        const invalid = { id: "not-a-block", surface: "desktop" } as const;
        const groups = new StickyGroups(storage({ version: 1, groups: [
            { id: "work", name: "  工作  ", entries: [desktop, invalid, desktop, { id: firstId, surface: "mobile" }] },
            { id: "no-notes", name: "Empty", entries: [invalid] },
            null,
        ] }));
        await groups.load();
        expect(groups.get()).toEqual([{ id: "work", name: "工作", entries: [desktop] }]);
        await expect(groups.create("Invalid", [invalid])).rejects.toThrow("groups.empty");
        await expect(groups.create("   ", [desktop])).rejects.toThrow("groups.invalidName");
        await expect(groups.remove("unknown")).rejects.toThrow("groups.notFound");

        const futureStorage = storage({ version: 2, groups: [] });
        const future = new StickyGroups(futureStorage);
        await expect(future.load()).rejects.toThrow("groups.invalidData");
        await expect(future.create("Write", [desktop])).rejects.toThrow("groups.invalidData");
        expect(futureStorage.saveData).not.toHaveBeenCalled();
    });

    it("rejects mixed surface groups before writing, including stored data", async () => {
        const plugin = storage();
        const groups = new StickyGroups(plugin);
        const group = await groups.create("Work", [desktop]);
        await expect(groups.create("Mixed", [desktop, inApp])).rejects.toThrow("groups.singleSurface");
        await expect(groups.replace(group.id, [desktop, inApp])).rejects.toThrow("groups.singleSurface");
        expect(groups.get()).toEqual([group]);
        expect(plugin.saveData).toHaveBeenCalledOnce();

        const mixedStorage = storage({ version: 1, groups: [{ ...group, entries: [desktop, inApp] }] });
        const mixed = new StickyGroups(mixedStorage);
        await expect(mixed.load()).rejects.toThrow("groups.invalidData");
        await expect(mixed.create("Write", [desktop])).rejects.toThrow("groups.invalidData");
        expect(mixedStorage.saveData).not.toHaveBeenCalled();
    });

    it("rebases parallel writers, rejects duplicate names, and retains data on a failed write", async () => {
        const plugin = storage();
        const first = new StickyGroups(plugin);
        const second = new StickyGroups(plugin);
        const [work, home] = await Promise.all([first.create("Work", [desktop]), second.create("Home", [inApp])]);
        await first.load();
        expect(first.get()).toEqual([work, home]);
        await expect(first.rename(home.id, " ＷＯＲＫ ")).rejects.toThrow("groups.duplicateName");

        plugin.saveData.mockRejectedValueOnce(new Error("disk"));
        await expect(first.replace(work.id, [inApp])).rejects.toThrow("disk");
        expect(first.get()).toEqual([work, home]);
        plugin.loadData.mockResolvedValueOnce("");
        await expect(first.replace(work.id, [inApp])).rejects.toThrow("groups.invalidData");
        expect(first.get()).toEqual([work, home]);
        const writeError = { code: 500, msg: "disk", data: null };
        plugin.saveData.mockResolvedValueOnce(writeError);
        await expect(first.replace(work.id, [inApp])).rejects.toEqual(writeError);
        expect(first.get()).toEqual([work, home]);
        await first.replace(work.id, [inApp]);
        await second.load();
        expect(second.get()).toEqual([{ ...work, entries: [inApp] }, home]);
    });
});
