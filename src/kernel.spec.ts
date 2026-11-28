import { beforeEach, describe, expect, it, vi } from "vitest";
import { listTagTree } from "./kernel";

const { fetchSyncPost } = vi.hoisted(() => ({ fetchSyncPost: vi.fn() }));
vi.mock("siyuan", () => ({ fetchSyncPost }));

describe("listTagTree", () => {
    beforeEach(() => {
        fetchSyncPost.mockReset();
    });

    it("uses the current kernel sort on each request and preserves the returned order", async () => {
        const tags = [{ label: "B" }, { label: "A" }];
        fetchSyncPost
            .mockResolvedValueOnce({ code: 0, data: { conf: { tag: { sort: 0 } } } })
            .mockResolvedValueOnce({ code: 0, data: null })
            .mockResolvedValueOnce({ code: 0, data: { conf: { tag: { sort: 6 } } } })
            .mockResolvedValueOnce({ code: 0, data: tags });

        await expect(listTagTree()).resolves.toEqual([]);
        await expect(listTagTree()).resolves.toEqual(tags);
        expect(fetchSyncPost.mock.calls).toEqual([
            ["/api/system/getConf", undefined],
            ["/api/tag/getTag", { sort: 0, ignoreMaxListHint: true }],
            ["/api/system/getConf", undefined],
            ["/api/tag/getTag", { sort: 6, ignoreMaxListHint: true }],
        ]);
    });

    it.each([
        { response: { code: -1, msg: "offline" }, message: "offline" },
        { response: { code: 0, data: { conf: { tag: null } } }, message: "Missing or invalid tag sort" },
    ])("skips the tag request when the current sort cannot be read", async ({ response, message }) => {
        fetchSyncPost.mockResolvedValueOnce(response);

        await expect(listTagTree()).rejects.toThrow(message);
        expect(fetchSyncPost).toHaveBeenCalledExactlyOnceWith("/api/system/getConf", undefined);
    });
});
