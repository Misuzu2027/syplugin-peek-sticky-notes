import { describe, expect, it, vi } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import type { App } from "siyuan";
import StickyEditor from "./StickyEditor.svelte";
import { normalizeEditorPosition, type StickyEditorPosition } from "./editor-position";

const host = vi.hoisted(() => ({ createProtyle: vi.fn(), created: vi.fn(), resize: vi.fn(), destroy: vi.fn(),
    flush: vi.fn<() => Promise<void>>().mockResolvedValue(undefined), getBlock: vi.fn() }));
vi.mock("@/kernel", () => ({ getBlock: host.getBlock }));
vi.mock("siyuan", () => ({
    Constants: { CB_GET_CONTEXT: "context" },
    Protyle: class {
        protyle;
        resize = host.resize;
        destroy = host.destroy;
        flushPendingTransactions = host.flush;
        focus = vi.fn();
        constructor(_app: App, element: HTMLElement, options: { blockId: string; after: (instance: unknown) => void }) {
            this.protyle = host.createProtyle(element, options);
            host.created(this, options.after, options);
        }
    },
}));

describe("sticky selection toolbar", () => {
    it("keeps native positions inside the note and repositions when wrapping changes the height", async () => {
        const target = document.createElement("div");
        document.body.append(target);
        const element = document.createElement("div");
        const subElement = document.createElement("div");
        subElement.classList.add("fn__none");
        const range = { collapsed: false };
        const toolbar = { element, subElement, range, render: vi.fn(), toolbarHeight: 29 };
        const protyle = { toolbar };
        let reflow = () => {};
        const disconnect = vi.fn();
        vi.stubGlobal("ResizeObserver", class {
            constructor(callback: () => void) { reflow = callback; }
            observe() {}
            disconnect = disconnect;
        });
        let noteWidth = 360, height = 29;
        Object.defineProperty(element, "clientHeight", { get: () => height });
        element.getBoundingClientRect = () => new DOMRect(Number.parseFloat(element.style.left), 70, noteWidth - 12, height);
        host.createProtyle.mockImplementation((editor: HTMLElement) => {
            editor.append(element);
            editor.getBoundingClientRect = () => new DOMRect(100, 60, noteWidth, 250);
            return protyle;
        });

        const view = mount(StickyEditor, { target, props: { app: {} as App, id: "20261120000000-aaaaaaa" } });
        try {
            flushSync();
            element.style.left = "30px";
            await vi.waitFor(() => expect(element.style.left).toBe("106px"));

            noteWidth = 280; height = 58;
            toolbar.render.mockImplementation(() => { element.style.left = "202px"; });
            reflow();
            await vi.waitFor(() => expect(toolbar.render).toHaveBeenCalledExactlyOnceWith(protyle, range));
            expect(element.style.left).toBe("106px");
            expect(host.resize).toHaveBeenCalledTimes(1);
        } finally {
            await unmount(view);
            vi.unstubAllGlobals();
            target.remove();
        }
        expect(disconnect).toHaveBeenCalledTimes(1);
        expect(host.destroy).toHaveBeenCalledTimes(1);
    });
});

describe("sticky editor layout", () => {
    it("marks the loaded editor ready after resizing without another observer notification", async () => {
        const target = document.createElement("div");
        document.body.append(target);
        vi.stubGlobal("ResizeObserver", class {
            observe() {}
            disconnect() {}
        });
        host.createProtyle.mockImplementation((editor: HTMLElement) => {
            editor.getBoundingClientRect = () => new DOMRect(0, 0, 360, 300);
            return {};
        });
        host.resize.mockClear();
        const view = mount(StickyEditor, { target, props: { app: {} as App, id: "20261120000000-aaaaaaa" } });
        try {
            flushSync();
            const editor = target.querySelector(".sn-sticky__editor")!;
            const [instance, after] = host.created.mock.lastCall!;
            expect(editor.hasAttribute("data-sticky-editor-ready")).toBe(false);
            expect(host.resize).not.toHaveBeenCalled();

            let readyDuringResize: boolean | undefined;
            host.resize.mockImplementationOnce(() => {
                readyDuringResize = editor.hasAttribute("data-sticky-editor-ready");
            });
            after(instance);
            await vi.waitFor(() => expect(editor.hasAttribute("data-sticky-editor-ready")).toBe(true));
            expect(readyDuringResize).toBe(false);
        } finally {
            await unmount(view);
            vi.unstubAllGlobals();
            target.remove();
        }
    });
});

describe("sticky editor position", () => {
    const id = "20261120000000-aaaaaaa", listId = "20261120000000-bbbbbbb", blockId = "20261120000000-ccccccc";

    it("queues a nested block caret until loading and preserves its position after a layout change", async () => {
        const target = document.createElement("div");
        document.body.append(target);
        let capture: (() => StickyEditorPosition | undefined) | undefined;
        let restore: ((position: StickyEditorPosition) => void) | undefined;
        const editors: { content: HTMLElement; editable: HTMLElement }[] = [];
        host.createProtyle.mockImplementation((element: HTMLElement) => {
            const source = editors.length === 0;
            const content = document.createElement("div");
            content.innerHTML = `<div><div data-node-id="${listId}"><div data-node-id="${blockId}"><div contenteditable="true">${source
                ? "One <strong>two</strong> three" : "One <em>two three</em>"}</div></div></div></div>`;
            const root = content.firstElementChild as HTMLElement;
            const block = root.querySelector<HTMLElement>(`[data-node-id="${blockId}"]`)!;
            const editable = block.firstElementChild as HTMLElement;
            content.getBoundingClientRect = () => new DOMRect(0, 100, 280, source ? 200 : 110);
            block.getBoundingClientRect = () => new DOMRect(0, (source ? 410 : 510) - content.scrollTop, 280, 150);
            block.getClientRects = () => [block.getBoundingClientRect()] as unknown as DOMRectList;
            element.append(content);
            editors.push({ content, editable });
            return { contentElement: content, wysiwyg: { element: root } };
        });
        const createRange = document.createRange.bind(document);
        const rangeGeometry = vi.spyOn(document, "createRange").mockImplementation(() => {
            const range = createRange();
            range.getBoundingClientRect = () => {
                const block = range.startContainer.parentElement?.closest(`[data-node-id="${blockId}"]`);
                return block ? new DOMRect(30, block.getBoundingClientRect().top + 80, 0, 15) : new DOMRect();
            };
            return range;
        });

        const source = mount(StickyEditor, { target, props: { app: {} as App, id,
            onCaptureReady: (callback) => { capture = callback; } } });
        let destination: ReturnType<typeof mount> | undefined;
        try {
            flushSync();
            const [sourceInstance, sourceAfter] = host.created.mock.lastCall!;
            sourceAfter(sourceInstance);
            const { content, editable } = editors[0];
            content.scrollTop = 280;
            content.scrollLeft = 12;
            const selection = document.getSelection()!;
            selection.collapse(editable.querySelector("strong")!.firstChild!, 2);
            document.dispatchEvent(new Event("selectionchange"));
            selection.removeAllRanges();

            const position = capture!()!;
            expect(position).toEqual({ scrollTop: 280, scrollLeft: 12,
                scrollAnchor: { blockId, top: 30 }, caret: { blockId, offset: 6, visible: true } });
            destination = mount(StickyEditor, { target, props: { app: {} as App, id,
                onRestoreReady: (callback) => { restore = callback; } } });
            flushSync();
            restore!(position);
            expect(editors[1].content.scrollTop).toBe(0);
            const [destinationInstance, destinationAfter] = host.created.mock.lastCall!;
            destinationAfter(destinationInstance);
            await vi.waitFor(() => expect(editors[1].content.scrollTop).toBe(395));
            expect(editors[1].content.scrollLeft).toBe(12);
            expect(selection.focusNode).toBe(editors[1].editable.querySelector("em")!.firstChild);
            expect(selection.focusOffset).toBe(2);
            expect(document.activeElement).toBe(editors[1].editable);

            // Stale blocks fall back to the saved scroll offset without disturbing the document.
            restore!({ scrollTop: 46, caret: { blockId: listId, offset: 10 },
                scrollAnchor: { blockId: "20261120000000-ddddddd", top: 12 } });
            await vi.waitFor(() => expect(editors[1].content.scrollTop).toBe(46));
            expect(editors[1].editable.textContent).toBe("One two three");
        } finally {
            if (destination) await unmount(destination);
            await unmount(source);
            rangeGeometry.mockRestore();
            target.remove();
        }
        expect(restore).toBeUndefined();
        expect(capture).toBeUndefined();
    });

    it("opens a paged editor and flushes edits before loading an off-page handoff anchor", async () => {
        const target = document.createElement("div");
        document.body.append(target);
        host.created.mockClear();
        host.destroy.mockClear();
        host.getBlock.mockReset().mockResolvedValueOnce({ root_id: id }).mockResolvedValueOnce({ root_id: listId });
        let finishFlush!: () => void;
        host.flush.mockClear().mockReturnValueOnce(new Promise(resolve => { finishFlush = resolve; }));
        host.createProtyle.mockImplementation((element: HTMLElement, options: { blockId: string }) => {
            const content = document.createElement("div"), root = document.createElement("div");
            content.append(root);
            element.append(content);
            content.getBoundingClientRect = () => new DOMRect(0, 100, 280, 200);
            if (options.blockId === blockId) {
                const anchor = document.createElement("div");
                anchor.dataset.nodeId = blockId;
                anchor.getBoundingClientRect = () => new DOMRect(0, 230 - content.scrollTop, 280, 100);
                anchor.getClientRects = () => [anchor.getBoundingClientRect()] as unknown as DOMRectList;
                root.append(anchor);
            }
            return { block: { rootID: id }, contentElement: content, wysiwyg: { element: root } };
        });
        let restore: ((position: StickyEditorPosition) => void) | undefined;
        const view = mount(StickyEditor, { target, props: { app: {} as App, id, shouldFocus: () => false,
            onRestoreReady: (callback) => { restore = callback; } } });
        try {
            flushSync();
            const [initial, initialAfter, initialOptions] = host.created.mock.lastCall!;
            expect(initialOptions).toMatchObject({ blockId: id, action: [] });
            initialAfter(initial);
            expect(initial.focus).not.toHaveBeenCalled();
            restore!({ scrollTop: 4000, scrollAnchor: { blockId, top: 20 } });
            await vi.waitFor(() => expect(host.flush).toHaveBeenCalledOnce());
            expect(host.destroy).not.toHaveBeenCalled();

            finishFlush();
            await vi.waitFor(() => expect(host.created).toHaveBeenCalledTimes(2));
            const [anchored, after, options] = host.created.mock.lastCall!;
            expect(options).toMatchObject({ blockId, rootId: id, action: ["context"] });
            after(anchored);
            await vi.waitFor(() => expect(anchored.protyle.contentElement.scrollTop).toBe(110));

            const moved = "20261120000000-ddddddd";
            restore!({ scrollTop: 20, scrollAnchor: { blockId: moved, top: 0 } });
            await vi.waitFor(() => expect(anchored.protyle.contentElement.scrollTop).toBe(20));
            expect(host.getBlock.mock.calls).toEqual([[blockId], [moved]]);
            expect(host.created).toHaveBeenCalledTimes(2);
        } finally {
            await unmount(view);
            target.remove();
        }
    });

    it("validates positions received from another renderer", () => {
        expect(normalizeEditorPosition({ scrollTop: "5" })).toBeUndefined();
        expect(normalizeEditorPosition({ scrollTop: 20, scrollLeft: Infinity, caret: { blockId: "invalid", offset: 4 } }))
            .toEqual({ scrollTop: 20 });
        const position = { scrollTop: 20, scrollLeft: -4,
            scrollAnchor: { blockId, top: -7 }, caret: { blockId, offset: 4, editableIndex: 2 } };
        expect(normalizeEditorPosition(position)).toEqual(position);
    });
});
