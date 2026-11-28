import type { IProtyle } from "siyuan";
import { isBlockId } from "@/utils/sql-util";

interface EditorCaret {
    blockId: string;
    offset: number;
    editableIndex?: number;
    visible?: boolean;
}

export interface StickyEditorPosition {
    scrollTop: number;
    scrollLeft?: number;
    scrollAnchor?: { blockId: string; top: number };
    caret?: EditorCaret;
}

const BLOCK = "[data-node-id]";
const EDITABLE = '[contenteditable="true"], [contenteditable="plaintext-only"], [contenteditable=""]';

function record(value: unknown): Record<string, unknown> | undefined {
    if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
}

function finite(value: unknown): value is number {
    return typeof value === "number" && Number.isFinite(value);
}

function index(value: unknown): value is number {
    return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function normalizeEditorPosition(value: unknown): StickyEditorPosition | undefined {
    const data = record(value);
    if (!data || !finite(data.scrollTop) || data.scrollTop < 0) return;
    const position: StickyEditorPosition = { scrollTop: data.scrollTop };
    if (finite(data.scrollLeft)) position.scrollLeft = data.scrollLeft;
    const anchor = record(data.scrollAnchor);
    if (anchor && typeof anchor.blockId === "string" && isBlockId(anchor.blockId) && finite(anchor.top)) {
        position.scrollAnchor = { blockId: anchor.blockId, top: anchor.top };
    }
    const caret = record(data.caret);
    if (caret && typeof caret.blockId === "string" && isBlockId(caret.blockId) && index(caret.offset)) {
        position.caret = { blockId: caret.blockId, offset: caret.offset };
        if (index(caret.editableIndex)) position.caret.editableIndex = caret.editableIndex;
        if (caret.visible === true) position.caret.visible = true;
    }
    return position;
}

function blockEditables(block: HTMLElement) {
    return [...block.querySelectorAll<HTMLElement>(EDITABLE)].filter((element) => element.closest(BLOCK) === block);
}

export function findEditorBlock(root: HTMLElement, blockId: string) {
    if (isBlockId(blockId)) return root.querySelector<HTMLElement>(`[data-node-id="${blockId}"]`) ?? undefined;
}

export function readEditorCaret(protyle: IProtyle | undefined): EditorCaret | undefined {
    const root = protyle?.wysiwyg?.element;
    if (!root) return;
    const selection = root.ownerDocument.getSelection();
    const node = selection?.focusNode;
    if (!node || !root.contains(node)) return;
    const target = node.nodeType === Node.ELEMENT_NODE ? node as Element : node.parentElement;
    const editable = target?.closest<HTMLElement>("[contenteditable]");
    if (!editable?.matches(EDITABLE) || !root.contains(editable)) return;
    const block = editable.closest<HTMLElement>(BLOCK);
    const blockId = block?.dataset.nodeId;
    if (!block || !root.contains(block) || !isBlockId(blockId)) return;
    const editableIndex = blockEditables(block).indexOf(editable);
    if (editableIndex < 0) return;
    const beforeCaret = root.ownerDocument.createRange();
    beforeCaret.selectNodeContents(editable);
    beforeCaret.setEnd(node, selection.focusOffset);
    return { blockId, offset: beforeCaret.toString().length, ...(editableIndex ? { editableIndex } : {}) };
}

function visibleAnchor(root: HTMLElement, visible: DOMRect, caretBlock?: HTMLElement): StickyEditorPosition["scrollAnchor"] {
    const anchor = (block: HTMLElement) => {
        const blockId = block.dataset.nodeId;
        if (!isBlockId(blockId)) return;
        const bounds = block.getBoundingClientRect();
        if (bounds.bottom > visible.top && bounds.top < visible.bottom) return { blockId, top: bounds.top - visible.top };
    };
    const atCaret = caretBlock && anchor(caretBlock);
    if (atCaret) return atCaret;
    for (const child of root.children) {
        if (!(child instanceof HTMLElement)) continue;
        const found = anchor(child);
        if (found) return found;
    }
}

export function captureEditorPosition(protyle: IProtyle | undefined, caret?: EditorCaret): StickyEditorPosition | undefined {
    const root = protyle?.wysiwyg?.element, viewport = protyle?.contentElement;
    if (!root || !viewport) return;
    const position: StickyEditorPosition = { scrollTop: Math.max(0, viewport.scrollTop), scrollLeft: viewport.scrollLeft };
    const visible = viewport.getBoundingClientRect();
    const block = caret && findEditorBlock(root, caret.blockId);
    let caretBlock: HTMLElement | undefined;
    if (caret && block) {
        position.caret = { ...caret };
        const editable = blockEditables(block)[caret.editableIndex ?? 0];
        const bounds = editable && caretBounds(caretRange(editable, caret.offset));
        if (bounds && bounds.bottom > visible.top && bounds.top < visible.bottom) {
            position.caret.visible = true;
            caretBlock = block;
        }
    }
    const scrollAnchor = visibleAnchor(root, visible, caretBlock);
    if (scrollAnchor) position.scrollAnchor = scrollAnchor;
    return position;
}

function caretRange(editable: HTMLElement, offset: number): Range {
    const doc = editable.ownerDocument;
    const range = doc.createRange();
    const walker = doc.createTreeWalker(editable, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
        if (offset <= node.length) {
            const noneditable = node.parentElement?.closest('[contenteditable="false"]');
            if (noneditable && editable.contains(noneditable)) {
                if (offset === 0) range.setStartBefore(noneditable);
                else range.setStartAfter(noneditable);
            } else range.setStart(node, offset);
            range.collapse(true);
            return range;
        }
        offset -= node.length;
    }
    // Empty paragraphs and edits that shortened a block still accept an insertion point.
    range.selectNodeContents(editable);
    range.collapse(false);
    return range;
}

function caretBounds(range: Range): DOMRect | undefined {
    const bounds = range.getBoundingClientRect?.();
    if (bounds && bounds.height > 0) return bounds;
}

export function restoreEditorPosition(protyle: IProtyle, position: StickyEditorPosition) {
    const root = protyle.wysiwyg?.element, viewport = protyle.contentElement;
    if (!root || !viewport) return;
    const caret = position.caret;
    const block = caret && findEditorBlock(root, caret.blockId);
    const editable = block && blockEditables(block)[caret.editableIndex ?? 0];
    let range: Range | undefined;
    if (editable) {
        range = caretRange(editable, caret.offset);
        const selection = root.ownerDocument.getSelection();
        editable.focus({ preventScroll: true });
        selection?.removeAllRanges();
        selection?.addRange(range);
    } else root.focus({ preventScroll: true });

    const anchor = position.scrollAnchor && findEditorBlock(root, position.scrollAnchor.blockId);
    const visible = viewport.getBoundingClientRect();
    let scrollTop = anchor?.getClientRects().length
        ? viewport.scrollTop + anchor.getBoundingClientRect().top - visible.top - position.scrollAnchor!.top
        : position.scrollTop;
    const bounds = caret?.visible && range && caretBounds(range);
    if (bounds) {
        // Keep a visible caret on screen when the target viewport is shorter or wraps differently.
        const start = viewport.scrollTop + bounds.top - visible.top;
        const end = viewport.scrollTop + bounds.bottom - visible.bottom;
        scrollTop = Math.min(start, Math.max(end, scrollTop));
    }
    viewport.scrollTop = scrollTop;
    if (position.scrollLeft !== undefined) viewport.scrollLeft = position.scrollLeft;
}
