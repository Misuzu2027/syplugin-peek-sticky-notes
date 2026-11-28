import { afterEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import type { PluginContext } from "@/context";
import type { QueryState } from "@/data/query-runtime";
import { setI18n } from "@/i18n";
import { chooseOption, selectTrigger } from "@/test/select";
import zh from "../../public/i18n/zh-CN.json";
import type { StickyNote } from "./model";
import StickyList from "./StickyList.svelte";

vi.mock("@/libs/dialog", () => ({ confirmDialog: vi.fn() }));
const instances: ReturnType<typeof mount>[] = [];
afterEach(async () => { for (const view of instances.splice(0)) await unmount(view); document.body.replaceChildren(); });
async function settle() { for (let i = 0; i < 5; i++) { await Promise.resolve(); flushSync(); } }

function fixture(chooser = false, native = true, archived = true, mobile = false) {
    setI18n(zh);
    const note: StickyNote = { id: "20261117000000-aaaaaaa", title: archived ? "Archived note" : "Active note", summary: "Body", updated: "20261117", hpath: "/Notes", isSticky: true, archived, color: "theme", fontSize: null, tags: [] };
    const windows = { mobile, supported: native, open: vi.fn(), close: vi.fn(), openPanel: vi.fn(), openInApp: vi.fn().mockResolvedValue(undefined), openDocument: vi.fn().mockResolvedValue(undefined) };
    const close = vi.fn();
    const service = { source: {}, batchArchive: vi.fn().mockResolvedValue({ succeeded: [note.id], failed: [], changed: [note.id] }) };
    const ctx = { sticky: { windows, service },
        resources: { watch: (_source: unknown, _query: unknown, listener: (state: QueryState<StickyNote[]>) => void) => {
            listener({ status: "ready", data: [note], refreshing: false, stale: false }); return () => {};
        } } } as unknown as PluginContext;
    const target = document.createElement("div"); document.body.append(target);
    instances.push(mount(StickyList, { target, props: { ctx, chooser, onClose: close } })); flushSync();
    if (archived) chooseOption(selectTrigger(target, zh["sticky.scope"]), "archived");
    return { target, windows, close, note, service };
}

describe("archived sticky note actions", () => {
    it.each([true, false])("opens the archived card title on mobile (chooser %s)", async (chooser) => {
        const { target, windows, note } = fixture(chooser, false, true, true);
        target.querySelector<HTMLButtonElement>(".sn-sticky-list__open")!.click(); await settle();
        expect((chooser ? windows.openInApp : windows.openDocument).mock.calls.map(([id]) => id)).toEqual([note.id]);
        expect(target.querySelector(".sn-manager-workspace")).toBeNull();
        expect(windows.openPanel).not.toHaveBeenCalled();
    });
    it.each([true, false])("opens archived notes as ordinary documents with native support %s", async (native) => {
        const { target, windows, note } = fixture(false, native);
        const button = target.querySelector<HTMLButtonElement>(".sn-sticky-list__open")!;
        expect(button.disabled).toBe(false); button.click(); await settle();
        expect(windows.openDocument).toHaveBeenCalledWith(note.id, expect.any(MouseEvent));
        expect(target.querySelector(".sn-manager-sticky-button")).toBeNull();
        expect(windows.open).not.toHaveBeenCalled(); expect(windows.openPanel).not.toHaveBeenCalled();
    });

    it("closes the picker after opening an archived ordinary document", async () => {
        const { target, windows, close, note } = fixture(true);
        [...target.querySelectorAll("button")].find((item) => item.textContent === zh["sticky.openInApp"])!.click(); await settle();
        expect(windows.openInApp).toHaveBeenCalledWith(note.id, expect.any(MouseEvent)); expect(close).toHaveBeenCalledTimes(1);
    });

    it("offers archive undo without closing the quick picker", async () => {
        const { target, windows, close, note, service } = fixture(true, true, false);
        [...target.querySelectorAll("button")].find((item) => item.textContent === zh["sticky.archive"])!.click(); await settle();
        expect(service.batchArchive).toHaveBeenCalledExactlyOnceWith([note.id], true);
        expect(windows.close).toHaveBeenCalledExactlyOnceWith(note.id);
        const notice = target.querySelector<HTMLElement>(".sn-manager-archive-status")!;
        expect(notice.textContent).toContain(zh["manager.archivedOne"]);
        const undo = [...notice.querySelectorAll("button")].find((item) => item.textContent === zh["manager.undoArchive"])!;
        await vi.waitFor(() => expect(undo.disabled).toBe(false));
        undo.click(); await settle();
        expect(service.batchArchive).toHaveBeenLastCalledWith([note.id], false);
        expect(notice.textContent).toContain(zh["manager.archiveUndone"]);
        expect(windows.close).toHaveBeenCalledTimes(1);
        expect(close).not.toHaveBeenCalled();
    });

    it.each([true, false])("keeps archived notes out of floating views and keyboard selection with native support %s", async (native) => {
        const { target, windows, close } = fixture(true, native);
        expect(target.querySelector<HTMLButtonElement>(".sn-sticky-list__open")!.disabled).toBe(true);
        expect(target.querySelector(".sn-sticky-list__actions")!.textContent).not.toContain(zh["sticky.openFloating"]);
        expect(target.querySelector(".sn-sticky-list__actions")!.textContent).not.toContain(zh["sticky.openPanel"]);
        target.querySelector("input")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); await settle();
        expect(windows.open).not.toHaveBeenCalled(); expect(windows.openPanel).not.toHaveBeenCalled();
        expect(windows.openInApp).not.toHaveBeenCalled(); expect(close).not.toHaveBeenCalled();
    });
});
