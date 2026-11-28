import { afterEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import { setI18n } from "@/i18n";
import { listTagTree } from "@/kernel";
import zh from "../../public/i18n/zh-CN.json";
import DocumentTags from "./DocumentTags.svelte";

vi.mock("@/kernel", async (importOriginal) => ({
    ...await importOriginal<typeof import("@/kernel")>(),
    listTagTree: vi.fn().mockResolvedValue([
        { name: "Projects", label: "Projects", children: [{ name: "设计", label: "Projects/设计" }, { name: "Review", label: "Projects/Review" }] },
    ]),
}));

const instances: ReturnType<typeof mount>[] = [];
afterEach(async () => { for (const instance of instances.splice(0)) await unmount(instance); document.body.replaceChildren(); });
async function settle() { for (let i = 0; i < 6; i++) { await Promise.resolve(); flushSync(); } }
function fixture(service = { documentTags: vi.fn().mockResolvedValue(["Own", "Projects/设计"]), updateDocumentTags: vi.fn().mockResolvedValue(["New"]) }) {
    setI18n(zh);
    const target = document.createElement("div"); document.body.append(target);
    const onclose = vi.fn();
    instances.push(mount(DocumentTags, { target, props: { id: "20261117000000-aaaaaaa", service, onclose } })); flushSync();
    return { target, service, onclose };
}
function save(target: HTMLElement) { target.querySelector<HTMLButtonElement>(".b3-dialog__action .b3-button--text")!.click(); }
function typeQuery(target: HTMLElement, value: string) {
    const input = target.querySelector<HTMLInputElement>("input")!;
    input.value = value; input.dispatchEvent(new InputEvent("input", { bubbles: true })); flushSync();
    return input;
}
function key(target: HTMLElement, key: string, options: KeyboardEventInit = {}) {
    target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options }));
    flushSync();
}
function addTag(target: HTMLElement, value: string) {
    const input = typeQuery(target, value);
    key(input, "Enter");
    return input;
}
function chips(target: HTMLElement) { return [...target.querySelectorAll<HTMLButtonElement>(".sn-tag-picker__chip")]; }
function removeTag(target: HTMLElement, value: string) { chips(target).find((chip) => chip.textContent?.includes(value))!.click(); flushSync(); }

describe("document tags form", () => {
    it.each([["Win32", "CTRL"], ["MacIntel", "⌘"]])("shows the save modifier for %s", (platform, modifier) => {
        const platformMock = vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
        try {
            const { target } = fixture();
            expect(target.querySelector(".sn-config__hint")?.textContent).toBe(`↑↓ 选择 · 回车确认 · ${modifier}+回车保存`);
        } finally {
            platformMock.mockRestore();
        }
    });
    it("waits for the document's own tags before allowing a write", async () => {
        let resolve!: (value: string[]) => void;
        const view = fixture({ documentTags: vi.fn(() => new Promise<string[]>((done) => { resolve = done; })), updateDocumentTags: vi.fn() });
        expect(view.target.querySelector<HTMLInputElement>("input")!.disabled).toBe(true);
        save(view.target); expect(view.service.updateDocumentTags).not.toHaveBeenCalled();
        resolve(["Own"]); await settle();
        expect(chips(view.target)).toHaveLength(1);
        expect(chips(view.target)[0].textContent).toContain("Own");
        expect(view.target.querySelector<HTMLInputElement>("input")!.disabled).toBe(false);
    });
    it("keeps the draft and dialog open after a write fails and lets the user retry", async () => {
        const view = fixture(); await settle();
        expect(chips(view.target)).toHaveLength(2);
        removeTag(view.target, "Own");
        const input = addTag(view.target, "New");
        expect(view.service.updateDocumentTags).not.toHaveBeenCalled();
        view.service.updateDocumentTags.mockRejectedValueOnce(new Error("offline"));
        key(input, "Enter", { ctrlKey: true });
        input.blur();
        await settle();
        expect(view.service.updateDocumentTags).toHaveBeenLastCalledWith("20261117000000-aaaaaaa", { add: ["New"], remove: ["Own"] });
        expect(chips(view.target).map((chip) => chip.textContent)).toEqual([expect.stringContaining("Projects/设计"), expect.stringContaining("New")]);
        expect(input.disabled).toBe(false);
        expect(document.activeElement).toBe(input);
        expect(view.target.querySelector('[role="alert"]')).not.toBeNull();
        expect(view.onclose).not.toHaveBeenCalled();
        key(input, "Enter", { ctrlKey: true }); await settle();
        expect(view.onclose).toHaveBeenCalledTimes(1);
    });
    it("retries a failed initial read without saving an empty replacement", async () => {
        const view = fixture({ documentTags: vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(["Own"]), updateDocumentTags: vi.fn() });
        await settle();
        expect(view.target.querySelector('[role="alert"]')).not.toBeNull();
        save(view.target); expect(view.service.updateDocumentTags).not.toHaveBeenCalled();
        view.target.querySelector<HTMLButtonElement>("section > button")!.click(); await settle();
        expect(view.target.querySelector('[role="alert"]')).toBeNull();
        expect(chips(view.target)[0].textContent).toContain("Own");
    });
    it("keeps input focus through selecting, typing again, removing and saving with the keyboard", async () => {
        const view = fixture(); await settle();
        const input = typeQuery(view.target, "Projects review");
        const existing = view.target.querySelector<HTMLButtonElement>('[data-tag-option="Projects/Review"]')!;
        expect(existing).not.toBeNull();
        input.focus();
        key(input, "ArrowDown");
        key(input, "ArrowDown");
        expect(document.activeElement).toBe(input);
        expect(existing.dataset.active).toBe("true");
        key(input, "Enter");
        await settle();
        expect(document.activeElement).toBe(input);
        expect(input.value).toBe("");
        expect(chips(view.target).slice(-1)[0]?.textContent).toContain("Projects/Review");
        expect(chips(view.target).map((chip) => chip.textContent)).not.toContainEqual(expect.stringContaining("Projects review"));

        expect(addTag(view.target, "Next tag")).toBe(input);
        expect(chips(view.target).slice(-1)[0]?.textContent).toContain("Next tag");
        expect(input.value).toBe("");
        key(input, "Backspace");
        expect(chips(view.target).slice(-1)[0]?.textContent).toContain("Projects/Review");
        expect(document.activeElement).toBe(input);
        expect(view.service.updateDocumentTags).not.toHaveBeenCalled();

        key(input, "Enter", { metaKey: true });
        await settle();
        expect(view.service.updateDocumentTags).toHaveBeenCalledExactlyOnceWith("20261117000000-aaaaaaa", { add: ["Projects/Review"], remove: [] });
        expect(view.onclose).toHaveBeenCalledOnce();
    });
    it("returns from a focused result to the input and allows saving an empty selection", async () => {
        const view = fixture(); await settle();
        const input = typeQuery(view.target, "Projects review");
        const existing = view.target.querySelector<HTMLButtonElement>('[data-tag-option="Projects/Review"]')!;
        existing.focus();
        key(existing, "Enter");
        await settle();
        expect(document.activeElement).toBe(input);
        expect(input.value).toBe("");
        expect(chips(view.target).slice(-1)[0]?.textContent).toContain("Projects/Review");
        for (const chip of chips(view.target)) { chip.click(); flushSync(); }
        save(view.target); await settle();
        expect(view.service.updateDocumentTags).toHaveBeenCalledExactlyOnceWith("20261117000000-aaaaaaa", { add: [], remove: ["Own", "Projects/设计"] });
        expect(view.onclose).toHaveBeenCalledOnce();
    });
    it("keeps manual selection available when the catalog is offline and retries without losing it", async () => {
        vi.mocked(listTagTree).mockRejectedValueOnce(new Error("offline"));
        const view = fixture(); await settle();
        expect(view.target.textContent).toContain(zh["sticky.tagPickerLoadError"]);
        addTag(view.target, "Manual tag");
        view.target.querySelector<HTMLButtonElement>(".sn-tag-picker__status button")!.click(); await settle();
        expect(view.target.textContent).not.toContain(zh["sticky.tagPickerLoadError"]);
        expect(view.target.querySelector('[data-tag-option="Projects"]')).not.toBeNull();
        expect(chips(view.target).map((chip) => chip.textContent)).toContainEqual(expect.stringContaining("Manual tag"));
        expect(view.service.updateDocumentTags).not.toHaveBeenCalled();
    });
    it("does not close another dialog when a pending save completes after unmount", async () => {
        let resolve!: (value: string[]) => void;
        const view = fixture({ documentTags: vi.fn().mockResolvedValue(["Own"]), updateDocumentTags: vi.fn(() => new Promise<string[]>((done) => { resolve = done; })) });
        await settle(); addTag(view.target, "New"); save(view.target); flushSync();
        await unmount(instances.pop()!); resolve(["New"]); await settle();
        expect(view.onclose).not.toHaveBeenCalled();
    });
});
