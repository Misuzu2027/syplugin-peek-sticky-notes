import { afterEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import { setI18n } from "@/i18n";
import zh from "../../public/i18n/zh-CN.json";
import BatchTags from "./BatchTags.svelte";
import type { StickyBatchResult } from "./service";

vi.mock("@/kernel", async (importOriginal) => ({
    ...await importOriginal<typeof import("@/kernel")>(),
    listTagTree: vi.fn().mockResolvedValue([
        { name: "Work", label: "Work" },
        { name: "Projects", label: "Projects", children: [{ name: "设计", label: "Projects/设计" }] },
    ]),
}));

const instances: ReturnType<typeof mount>[] = [];
afterEach(async () => { for (const instance of instances.splice(0)) await unmount(instance); document.body.replaceChildren(); });
async function settle() { for (let index = 0; index < 8; index++) { await Promise.resolve(); flushSync(); } }
function fixture(ids = ["one", "two", "one"]) {
    setI18n(zh); const target = document.createElement("div"); document.body.append(target);
    const service = { batchAddTags: vi.fn<(ids: readonly string[], tags: readonly string[]) => Promise<StickyBatchResult>>().mockResolvedValue({ succeeded: ["one", "two"], failed: [] }) };
    const onclose = vi.fn(), onresult = vi.fn();
    instances.push(mount(BatchTags, { target, props: { ids, service, onclose, onresult } })); flushSync();
    const input = target.querySelector<HTMLInputElement>("input")!;
    const save = target.querySelector<HTMLButtonElement>(".b3-dialog__action .b3-button--text")!;
    return { target, input, save, service, onclose, onresult };
}
function type(input: HTMLInputElement, value: string) {
    input.value = value; input.dispatchEvent(new InputEvent("input", { bubbles: true })); flushSync();
}
function enter(input: HTMLInputElement, options: KeyboardEventInit = {}) {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...options })); flushSync();
}
function addTags(input: HTMLInputElement, value: string) { type(input, value); enter(input); }
function chips(target: HTMLElement) { return [...target.querySelectorAll<HTMLButtonElement>(".sn-tag-picker__chip")].map((chip) => chip.textContent); }

describe("batch document tags", () => {
    it("keeps partial failures open and retries only failed notes without rewriting successful notes", async () => {
        const view = fixture(["one", "two", "one", "three"]), offline = new Error("offline");
        view.service.batchAddTags.mockResolvedValueOnce({ succeeded: ["one", "three"], failed: [{ id: "two", error: offline }] })
            .mockResolvedValueOnce({ succeeded: ["two"], failed: [] });
        await settle(); addTags(view.input, " Work, Projects/设计, Work, "); view.save.click(); await settle();
        expect(view.service.batchAddTags).toHaveBeenNthCalledWith(1, ["one", "two", "three"], ["Work", "Projects/设计"]);
        expect(view.onclose).not.toHaveBeenCalled(); expect(view.target.querySelector('[role="alert"]')).not.toBeNull();
        expect(chips(view.target)).toEqual([expect.stringContaining("Work"), expect.stringContaining("Projects/设计")]);
        expect(view.input.disabled).toBe(false);
        expect(view.save.disabled).toBe(false); expect(view.onresult).toHaveBeenCalledTimes(1);
        view.save.click(); await settle();
        expect(view.service.batchAddTags).toHaveBeenNthCalledWith(2, ["two"], ["Work", "Projects/设计"]);
        expect(view.service.batchAddTags).toHaveBeenCalledTimes(2); expect(view.onresult).toHaveBeenCalledTimes(2);
        expect(view.onclose).toHaveBeenCalledTimes(1);
    });
    it("does not submit empty or comma-only tags, including keyboard submission", async () => {
        const view = fixture(); expect(view.save.disabled).toBe(true); view.save.click();
        type(view.input, "   "); expect(view.save.disabled).toBe(true);
        type(view.input, " , , "); view.save.click();
        enter(view.input); await settle();
        expect(view.service.batchAddTags).not.toHaveBeenCalled(); expect(view.onclose).not.toHaveBeenCalled();
    });
    it("preserves the draft and original targets after a rejected save, allowing an explicit retry", async () => {
        const view = fixture(); view.service.batchAddTags.mockRejectedValueOnce(new Error("offline"));
        await settle(); addTags(view.input, "Own, New"); view.save.click(); await settle();
        expect(chips(view.target)).toEqual([expect.stringContaining("Own"), expect.stringContaining("New")]);
        expect(view.input.disabled).toBe(false); expect(view.save.disabled).toBe(false);
        expect(view.target.querySelector('[role="alert"]')).not.toBeNull(); expect(view.onclose).not.toHaveBeenCalled(); expect(view.onresult).not.toHaveBeenCalled();
        view.save.click(); await settle();
        expect(view.service.batchAddTags).toHaveBeenNthCalledWith(1, ["one", "two"], ["Own", "New"]);
        expect(view.service.batchAddTags).toHaveBeenNthCalledWith(2, ["one", "two"], ["Own", "New"]);
        expect(view.onclose).toHaveBeenCalledTimes(1);
    });
    it("blocks duplicate submissions and IME Enter, and ignores completion after its dialog is unmounted", async () => {
        const view = fixture(); let finish!: (result: StickyBatchResult) => void;
        view.service.batchAddTags.mockImplementationOnce(() => new Promise<StickyBatchResult>((resolve) => { finish = resolve; }));
        await settle(); type(view.input, "New"); enter(view.input, { isComposing: true }); await settle();
        expect(chips(view.target)).toHaveLength(0);
        expect(view.service.batchAddTags).not.toHaveBeenCalled();
        enter(view.input); await settle();
        expect(chips(view.target)).toHaveLength(1);
        expect(view.service.batchAddTags).not.toHaveBeenCalled();
        enter(view.input, { ctrlKey: true, isComposing: true });
        expect(view.service.batchAddTags).not.toHaveBeenCalled();
        enter(view.input, { ctrlKey: true }); await settle();
        expect(view.service.batchAddTags).toHaveBeenCalledTimes(1);
        view.save.click();
        enter(view.input); await settle();
        expect(view.service.batchAddTags).toHaveBeenCalledTimes(1); expect(view.input.disabled).toBe(true); expect(view.save.disabled).toBe(true);
        await unmount(instances.pop()!); finish({ succeeded: ["one", "two"], failed: [] }); await settle();
        expect(view.onclose).not.toHaveBeenCalled(); expect(view.onresult).not.toHaveBeenCalled();
    });
});
