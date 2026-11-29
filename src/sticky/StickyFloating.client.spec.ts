import { afterEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import type { PluginContext } from "@/context";
import { DEFAULT_DEVICE_SETTINGS, DeviceSettingsStore } from "@/settings";
import { setI18n, t } from "@/i18n";
import { confirmDialog, svelteDialog } from "@/libs/dialog";
import zh from "../../public/i18n/zh-CN.json";
import { documentClickHint } from "./action-hints";
import type { StickyNote } from "./model";
import StickyNoteView from "./StickyNote.svelte";

const editors = vi.hoisted(() => [] as {
    destroy: ReturnType<typeof vi.fn>;
    protyle: { contentElement: HTMLDivElement; wysiwyg: { element: HTMLDivElement } };
}[]);
const paragraphId = "20261117000000-bbbbbbb";
const nativeFlush = vi.hoisted(() => ({ method: undefined as (() => Promise<void>) | undefined }));
vi.mock("siyuan", () => ({
    Constants: { CB_GET_ALL: "all" },
    Protyle: class {
        destroy = vi.fn(); focus = vi.fn(); resize = vi.fn();
        flushPendingTransactions = nativeFlush.method;
        readonly protyle;
        constructor(_app: unknown, host: HTMLElement, options: { after?: (editor: unknown) => void }) {
            const contentElement = document.createElement("div");
            contentElement.className = "protyle-content";
            Object.defineProperties(contentElement, { scrollHeight: { value: 1000 }, clientHeight: { value: 200 } });
            const element = document.createElement("div");
            element.className = "protyle-wysiwyg";
            const block = document.createElement("div");
            block.dataset.nodeId = paragraphId;
            block.dataset.type = "NodeParagraph";
            const editable = document.createElement("div");
            editable.setAttribute("contenteditable", "true");
            editable.textContent = "Native paragraph";
            block.append(editable); element.append(block); contentElement.append(element); host.append(contentElement);
            this.protyle = { contentElement, wysiwyg: { element } };
            editors.push(this);
            queueMicrotask(() => options.after?.(this));
        }
    },
    Menu: class {
        element = document.createElement("div"); isOpen = false;
        constructor(_id?: string, private callback?: () => void) { this.element.className = "test-floating-menu"; }
        addItem(item: { label: string; click?: () => void }) {
            const button = document.createElement("button"); button.textContent = item.label;
            button.onclick = () => { item.click?.(); this.close(); }; this.element.append(button);
        }
        open() { this.isOpen = true; document.body.append(this.element); }
        close() { this.isOpen = false; this.element.remove(); this.callback?.(); }
    },
}));
vi.mock("@/libs/dialog", () => ({ confirmDialog: vi.fn(), svelteDialog: vi.fn(() => ({ close: vi.fn() })) }));
const instances: ReturnType<typeof mount>[] = [];
const id = "20261117000000-aaaaaaa";
const settingsPlugin = "sticky-floating-test";
async function settle() { for (let i = 0; i < 12; i++) { await Promise.resolve(); flushSync(); } }
afterEach(async () => {
    for (const view of instances.splice(0)) await unmount(view);
    document.body.replaceChildren(); editors.length = 0; vi.mocked(confirmDialog).mockReset();
    vi.mocked(svelteDialog).mockClear();
    localStorage.removeItem(`${settingsPlugin}:device-settings`);
    document.getSelection()?.removeAllRanges();
    nativeFlush.method = undefined;
});
function fixture(marked = false, { floating = false, inAppPanel = false, supported = true } = {}) {
    setI18n(zh);
    let note: StickyNote = { id, title: "Existing document", summary: "Native document", hpath: "/Docs", updated: "20261118000000",
        color: "pink", fontSize: 25, archived: false, tags: [], isSticky: marked, notebookName: "Workspace" };
    const listeners = new Set<() => void>();
    let pinned = false;
    const service = {
        read: vi.fn().mockRejectedValue(new Error("Strict sticky lookup must not be used")),
        readFloating: vi.fn(async () => note), update: vi.fn(), rename: vi.fn(), invalidate: vi.fn(),
        makeSticky: vi.fn(async () => { note = { ...note, isSticky: true }; }),
        detach: vi.fn(async () => { note = { ...note, isSticky: false }; }), remove: vi.fn().mockResolvedValue(undefined),
        descendantCount: vi.fn().mockResolvedValue(2),
        subscribe: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); },
    };
    const windows = { supported, state: () => ({ pinned, restore: "follow" }), storage: { prefix: "floating-test:" },
        close: vi.fn(), openInApp: vi.fn(), openDocument: vi.fn(), switchSurface: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
        registerEditorFlush: vi.fn(() => () => {}),
    };
    const settings = new DeviceSettingsStore(settingsPlugin);
    const ctx = { app: {}, sticky: { service, windows }, settings } as unknown as PluginContext;
    const target = document.createElement("div"); document.body.append(target);
    const onClose = vi.fn();
    instances.push(mount(StickyNoteView, { target, props: { ctx, id, floating, inAppPanel, onClose, onTitleChange: vi.fn() } }));
    const button = (key: string) => [...target.querySelectorAll("button")].find((item) => item.getAttribute("aria-label") === t(key) || item.textContent === t(key));
    const openActions = () => { button("manager.more")!.click(); flushSync(); };
    const action = (key: string) => [...document.querySelectorAll<HTMLButtonElement>(".test-floating-menu button")].find((item) => item.textContent === t(key));
    return { service, windows, target, onClose, button, settings,
        openActions, action,
        change(patch: Partial<StickyNote>) { note = { ...note, ...patch }; for (const listener of listeners) listener(); },
        changePin(value: boolean) {
            pinned = value;
            window.dispatchEvent(new StorageEvent("storage", { key: windows.storage.prefix + id }));
        },
    };
}

describe("ordinary floating documents", () => {
    it("uses the native editor without sticky appearance writes or marker-only actions", async () => {
        const view = fixture(); await settle();
        expect(editors).toHaveLength(1); expect(view.service.read).not.toHaveBeenCalled();
        expect(view.target.querySelector<HTMLElement>("section")?.dataset.color).toBe("theme");
        expect(view.target.querySelector<HTMLElement>("section")?.style.getPropertyValue("--sticky-font-size")).toBe(`${DEFAULT_DEVICE_SETTINGS.stickyFontSize}px`);
        expect(view.button("sticky.makeSticky")).toBeDefined();
        expect(view.button("sticky.color")).toBeUndefined(); expect(view.button("sticky.rename")).toBeUndefined();
        expect(view.button("sticky.fontSize")).toBeUndefined();
        view.button("sticky.addTags")!.click();
        expect(svelteDialog).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ props: expect.objectContaining({ id }) }));
        view.change({ tags: ["待办"] }); await settle();
        const tag = view.target.querySelector(".sn-note__tag")!;
        expect(tag.textContent?.trim()).toBe("待办");
        expect(tag.closest("button")).toBe(view.button("sticky.editTags"));
        view.openActions();
        for (const key of ["sticky.archive", "sticky.noteMenu.detach", "sticky.deleteDocument"]) expect(view.action(key)).toBeUndefined();
        expect(view.service.makeSticky).not.toHaveBeenCalled(); expect(view.service.update).not.toHaveBeenCalled();
        view.change({ archived: true }); await settle();
        expect(view.onClose).not.toHaveBeenCalled(); expect(view.windows.close).not.toHaveBeenCalled();
        expect(editors).toHaveLength(1);
    });

    it.each(["toolbar", "menu"])("marks a document from the %s and preserves its existing editor", async (source) => {
        const view = fixture(); await settle();
        if (source === "menu") view.openActions();
        (source === "menu" ? view.action("sticky.makeSticky") : view.button("sticky.makeSticky"))!.click();
        await settle();
        expect(view.service.makeSticky).toHaveBeenCalledExactlyOnceWith(id);
        expect(view.button("sticky.makeSticky")).toBeUndefined();
        view.button("sticky.appearance")!.click(); await settle();
        expect(document.activeElement).toBe(view.button("sticky.color"));
        view.button("sticky.color.teal")!.click(); await settle();
        expect(view.service.update).toHaveBeenCalledWith(id, { color: "teal" });
        expect(editors[0].protyle.wysiwyg.element.textContent).toBe("Native paragraph");
        expect(editors).toHaveLength(1); expect(editors[0].destroy).not.toHaveBeenCalled();
    });

    it("keeps a detached document floating without recreating its editor or closing its surfaces", async () => {
        const view = fixture(true); await settle();
        view.openActions();
        view.action("sticky.noteMenu.detach")!.click(); await settle();
        expect(view.service.detach).not.toHaveBeenCalled();
        vi.mocked(confirmDialog).mock.calls[0][0].confirm!(); await settle();
        expect(view.service.detach).toHaveBeenCalledExactlyOnceWith(id);
        expect(view.service.remove).not.toHaveBeenCalled(); expect(view.windows.close).not.toHaveBeenCalled(); expect(view.onClose).not.toHaveBeenCalled();
        expect(view.button("sticky.makeSticky")).toBeDefined();
        view.openActions(); expect(view.action("sticky.archive")).toBeUndefined();
        expect(editors).toHaveLength(1); expect(editors[0].destroy).not.toHaveBeenCalled();
    });

    it("keeps its editor when another view removes the sticky identity", async () => {
        const view = fixture(true); await settle();
        view.openActions(); expect(view.action("sticky.archive")).toBeDefined();
        view.change({ isSticky: false, archived: true }); await settle();
        expect(view.button("sticky.makeSticky")).toBeDefined();
        expect(document.querySelector(".test-floating-menu")).toBeNull();
        view.openActions();
        expect(view.action("sticky.archive")).toBeUndefined(); expect(view.action("sticky.deleteDocument")).toBeUndefined();
        expect(view.onClose).not.toHaveBeenCalled(); expect(view.windows.close).not.toHaveBeenCalled();
        expect(editors).toHaveLength(1); expect(editors[0].destroy).not.toHaveBeenCalled();
    });

    it("closes all owned views only after explicit document deletion succeeds", async () => {
        const view = fixture(true); await settle();
        view.openActions(); view.action("sticky.deleteDocument")!.click(); await settle();
        expect(view.service.remove).not.toHaveBeenCalled();
        const prompt = vi.mocked(confirmDialog).mock.calls[0][0];
        expect((prompt.content as HTMLElement).querySelector("strong")?.textContent).toBe(t("sticky.deleteDocumentChildren", { count: 2 }));
        prompt.confirm!(); await settle();
        expect(view.service.remove).toHaveBeenCalledExactlyOnceWith(id, 2);
        expect(view.windows.close).toHaveBeenCalledExactlyOnceWith(id); expect(view.onClose).toHaveBeenCalledTimes(1);
    });
});

describe("floating note actions", () => {
    it("keeps the note open on an editor flush failure and closes after a successful retry", async () => {
        let finish!: () => void;
        nativeFlush.method = vi.fn<() => Promise<void>>().mockRejectedValueOnce(new Error("offline"))
            .mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
        const view = fixture(true, { floating: true }); await settle();
        const close = view.button("sticky.close")!;
        close.click(); await settle();
        expect(view.onClose).not.toHaveBeenCalled();
        expect(view.target.textContent).toContain("offline");
        close.click(); await settle();
        expect(view.onClose).not.toHaveBeenCalled();
        finish(); await settle();
        expect(view.onClose).toHaveBeenCalledOnce();
    });
    it.each([
        { floating: true, inAppPanel: false, from: "desktop", label: "sticky.switchToInApp" },
        { floating: false, inAppPanel: true, from: "in-app", label: "sticky.switchToDesktop" },
    ])("switches the $from surface from the footer and opens the document from the toolbar", async ({ floating, inAppPanel, from, label }) => {
        let finishFlush = () => {};
        const flush = vi.fn<() => Promise<void>>()
            .mockImplementation(() => new Promise<void>((resolve) => { finishFlush = resolve; }));
        nativeFlush.method = flush;
        const view = fixture(true, { floating, inAppPanel }); await settle();
        const switchButton = view.button(label)!;
        const footer = view.target.querySelector("footer")!;
        expect(switchButton.parentElement).toBe(footer);
        expect(switchButton.textContent?.trim()).toBe("");
        expect(switchButton.dataset.position).toBe("north");
        view.settings.update({ stickyInfoDisplay: { created: true, updated: true } }); await settle();
        expect(footer.querySelectorAll("time")).toHaveLength(2);
        expect(view.button(label)).toBe(switchButton);
        const { contentElement, wysiwyg } = editors[0].protyle;
        contentElement.scrollTop = 120;
        const editable = wysiwyg.element.querySelector<HTMLElement>('[contenteditable="true"]')!;
        editable.focus();
        const range = document.createRange();
        range.setStart(editable.firstChild!, 5);
        range.collapse(true);
        const selection = document.getSelection()!;
        selection.removeAllRanges();
        selection.addRange(range);
        document.dispatchEvent(new Event("selectionchange"));
        if (floating) {
            switchButton.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
            contentElement.scrollTop = 220;
            selection.removeAllRanges();
            switchButton.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
        } else {
            switchButton.focus();
            selection.removeAllRanges();
            switchButton.click();
        }
        await settle();
        expect(flush.mock.contexts[0]).toBe(editors[0]);
        expect(view.windows.switchSurface).not.toHaveBeenCalled();
        expect(switchButton.disabled).toBe(true);
        finishFlush(); await settle();
        expect(view.windows.switchSurface).toHaveBeenCalledExactlyOnceWith(id, from,
            expect.objectContaining({ scrollTop: 120, caret: expect.objectContaining({ blockId: paragraphId, offset: 5 }) }));
        expect(view.windows.openDocument).not.toHaveBeenCalled();
        expect(view.onClose).not.toHaveBeenCalled();

        const openDocument = view.target.querySelector<HTMLButtonElement>(".sn-note__open-document")!;
        expect(openDocument.closest(".sn-note__toolbar")).toBeTruthy();
        openDocument.dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true })); await settle();
        expect(view.windows.openDocument).not.toHaveBeenCalled();
        finishFlush(); await settle();
        expect(view.windows.openDocument).toHaveBeenCalledExactlyOnceWith(id, expect.objectContaining({ shiftKey: true }));
        expect(view.windows.switchSurface).toHaveBeenCalledTimes(1);
    });

    it.each([{ inAppPanel: true, supported: false }, {}])("keeps document opening available without a switch action for %j", async (options) => {
        const view = fixture(true, options); await settle();
        expect(view.button("sticky.switchToInApp")).toBeUndefined();
        expect(view.button("sticky.switchToDesktop")).toBeUndefined();
        expect(view.target.querySelector(".sn-note__toolbar .sn-note__open-document")?.getAttribute("aria-label")).toBe(documentClickHint());
    });

    it("retains a position delivered before the destination editor mounts and ignores other destinations", async () => {
        const view = fixture(true, { inAppPanel: true });
        flushSync();
        expect(view.target.querySelector(".sn-sticky__editor")).toBeNull();
        const position = { scrollTop: 120, caret: { blockId: paragraphId, offset: 5 } };
        const deliver = (docId: string, surface: string, scrollTop = position.scrollTop) => {
            window.dispatchEvent(new CustomEvent("sticky-note-editor-position", {
                detail: { id: docId, surface, position: { ...position, scrollTop } },
            }));
        };
        deliver(id, "in-app");
        deliver(id, "desktop", 410);
        deliver(paragraphId, "in-app", 510);
        await settle();
        const { contentElement, wysiwyg } = editors[0].protyle;
        await vi.waitFor(() => expect(contentElement.scrollTop).toBe(120));
        expect(document.getSelection()?.focusNode).toBe(wysiwyg.element.querySelector('[contenteditable="true"]')?.firstChild);
        expect(document.getSelection()?.focusOffset).toBe(5);

        deliver(id, "in-app", 240);
        await vi.waitFor(() => expect(contentElement.scrollTop).toBe(240));
        expect(editors).toHaveLength(1);
    });
});

describe("floating note refresh", () => {
    it("keeps focus and the latest font size through a slow favorite write, a refresh and a failed size change", async () => {
        const view = fixture(true);
        await settle();
        let finishFavorite: () => void;
        let failSize: (error: Error) => void;
        view.service.update.mockImplementationOnce(() => new Promise<void>((resolve) => { finishFavorite = resolve; }))
            .mockResolvedValueOnce(undefined)
            .mockImplementationOnce(() => new Promise<void>((_, reject) => { failSize = reject; }));
        const star = view.button("sticky.star")!;
        star.click();
        await settle();
        expect(star.getAttribute("aria-pressed")).toBe("true");
        expect(view.button("sticky.appearance")!.disabled).toBe(false);
        view.button("sticky.appearance")!.click();
        await settle();
        view.button("sticky.noteMenu.font")!.click();
        const increase = view.button("sticky.increaseSize")!;
        increase.focus();
        increase.click(); flushSync();
        increase.click(); flushSync();
        const surface = view.target.querySelector("section")!;
        expect(surface.style.getPropertyValue("--sticky-font-size")).toBe("27px");
        view.change({ title: "Updated elsewhere" });
        await settle();
        expect(surface.style.getPropertyValue("--sticky-font-size")).toBe("27px");
        expect(star.getAttribute("aria-pressed")).toBe("true");
        expect(view.service.update.mock.calls).toEqual([[id, { managerPinned: true }]]);
        finishFavorite();
        await settle();
        expect(view.service.update.mock.calls.slice(1)).toEqual([[id, { fontSize: 26 }], [id, { fontSize: 27 }]]);
        expect(surface.style.getPropertyValue("--sticky-font-size")).toBe("27px");
        failSize(new Error("Save failed"));
        await settle();
        expect(surface.style.getPropertyValue("--sticky-font-size")).toBe("26px");
        expect(view.target.querySelector('[role="alert"]')?.textContent).toContain("Save failed");
        expect(document.activeElement).toBe(increase);
        view.button("sticky.color")!.click(); flushSync();
        expect(view.button("sticky.color")?.getAttribute("aria-selected")).toBe("true");
        expect(editors).toHaveLength(1);
        expect(editors[0].destroy).not.toHaveBeenCalled();
    });

    it("isolates window changes from document reads and exposes metadata and tags in the footer", async () => {
        const view = fixture(true, { floating: true }); await settle();
        const editor = view.target.querySelector(".sn-sticky__editor");
        const footer = view.target.querySelector("footer")!;
        const tagsRow = footer.querySelector(".sn-note__footer-info")!;
        expect(footer.firstElementChild).toBe(tagsRow);
        const tagTrigger = view.button("sticky.addTags")!;
        expect(tagsRow.contains(tagTrigger)).toBe(true);
        expect(tagTrigger.querySelector('use[href="#iconTags"]')).not.toBeNull();
        const addTags = tagTrigger.querySelector<HTMLElement>(".sn-note__tag-add")!;
        expect(addTags.textContent).toBe(t("sticky.addTags"));
        addTags.click();
        expect(svelteDialog).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ props: expect.objectContaining({ id }) }));
        view.change({
            hpath: "/Notes/Existing document", created: "20211231090000", updated: "20211231095900",
            tags: ["项目/计划", "待办", "重要"], documentTags: ["重要", "项目/计划"],
        });
        await settle();
        const path = footer.querySelector<HTMLButtonElement>(".sn-note__path")!;
        expect(tagsRow.nextElementSibling).toBe(path.parentElement);
        expect(path.textContent?.replace(/\s/g, "")).toBe("Workspace/Notes");
        expect(footer.querySelector("time")).toBeNull();
        expect(view.button("sticky.editTags")).toBe(tagTrigger);
        expect(tagTrigger.querySelector(".sn-note__tag-add")).toBeNull();
        expect(tagTrigger.querySelector("button")).toBeNull();
        const tags = [...tagTrigger.querySelectorAll<HTMLElement>(".sn-note__tag")];
        expect(tags.map((tag) => tag.getAttribute("aria-label"))).toEqual(["重要", "项目/计划", "待办"]);
        expect(footer.querySelector('.ariaLabel[aria-label="项目/计划"]')?.textContent?.trim()).toBe("计划");
        path.click(); await settle();
        const details = view.target.querySelector(".sn-note__details-popup")!;
        expect(details.querySelectorAll("time")).toHaveLength(2);
        expect(details.querySelector("time")?.textContent).toBe("2021-12-31 09:00");
        path.click(); await settle();
        view.settings.update({ stickyInfoDisplay: { created: true } }); await settle();
        expect(footer.querySelector(".sn-note__footer-row .sn-note__path")).not.toBeNull();
        expect(footer.querySelector(".sn-note__footer-row time")?.textContent).toBe("2021-12-31 09:00");
        expect(footer.querySelector(".sn-note__footer-info .sn-note__tags")).not.toBeNull();
        expect(footer.querySelector(".sn-note__footer-info time")).toBeNull();
        view.settings.update({ stickyInfoDisplay: { updated: true } }); await settle();
        expect(footer.querySelector(".sn-note__footer-info time")?.textContent).toBe("2021-12-31 09:59");
        expect(footer.querySelectorAll("time")).toHaveLength(2);
        view.settings.update({ stickyInfoDisplay: { created: false } }); await settle();
        expect(footer.querySelector(".sn-note__footer-row time")).toBeNull();
        expect(footer.querySelector(".sn-note__footer-info time")?.textContent).toBe("2021-12-31 09:59");
        view.settings.update({ stickyInfoDisplay: { updated: false } }); await settle();
        expect(footer.firstElementChild).toBe(tagsRow);
        expect(tagsRow.nextElementSibling).toBe(path.parentElement);
        expect(footer.querySelector("time")).toBeNull();
        tags[1].click();
        expect(svelteDialog).toHaveBeenCalledTimes(2);
        expect(svelteDialog).toHaveBeenLastCalledWith(expect.objectContaining({ props: expect.objectContaining({ id }) }));
        const reads = view.service.readFloating.mock.calls.length;
        view.changePin(true); await settle();
        expect(view.button("sticky.unpin")?.getAttribute("aria-pressed")).toBe("true");
        expect(view.service.readFloating).toHaveBeenCalledTimes(reads);
        expect(view.target.querySelector(".sn-sticky__editor")).toBe(editor);
        expect(editors).toHaveLength(1);
    });

    it("coalesces invalidations while preserving the visible title and editor until fresh data commits", async () => {
        const view = fixture(true); await settle();
        const editor = view.target.querySelector(".sn-sticky__editor");
        const established = await view.service.readFloating.mock.results[0].value;
        let resolve: (note: StickyNote) => void = () => {};
        view.service.readFloating.mockImplementationOnce(() => new Promise((complete) => { resolve = complete; }));
        view.change({ title: "Outdated" }); view.change({ title: "Outdated" }); await settle();
        expect(view.service.readFloating).toHaveBeenCalledTimes(2);
        view.change({ title: "Latest" }); view.change({ title: "Latest" }); await settle();
        expect(view.service.readFloating).toHaveBeenCalledTimes(2);
        expect(view.target.querySelector(".sn-sticky__title")?.textContent).toBe("Existing document");
        resolve({ ...established, title: "Outdated" }); await settle();
        expect(view.service.readFloating).toHaveBeenCalledTimes(3);
        expect(view.target.querySelector(".sn-sticky__title")?.textContent).toBe("Latest");
        expect(view.target.querySelector(".sn-sticky__editor")).toBe(editor);
        expect(editors).toHaveLength(1);
    });
});
