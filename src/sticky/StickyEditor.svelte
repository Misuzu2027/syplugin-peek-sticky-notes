<script lang="ts">
    import { untrack } from "svelte";
    import { Constants, Protyle, type App } from "siyuan";
    import { getBlock } from "@/kernel";
    import { captureEditorPosition, findEditorBlock, readEditorCaret, restoreEditorPosition, type StickyEditorPosition } from "./editor-position";
    let { app, id, onFlushReady, onCaptureReady, onRestoreReady, shouldFocus }: {
        app: App; id: string; onFlushReady?: (flush?: () => Promise<void>) => void;
        onCaptureReady?: (capture?: () => StickyEditorPosition | undefined) => void;
        onRestoreReady?: (restore?: (position: StickyEditorPosition) => void) => void;
        shouldFocus?: (element: HTMLElement) => boolean;
    } = $props();

    type NativeEditor = Protyle & { flushPendingTransactions?: () => Promise<void> };

    function keepToolbarInNote(editor: HTMLElement, toolbar: HTMLElement) {
        const left = Number.parseFloat(toolbar.style.left);
        if (!Number.isFinite(left) || toolbar.classList.contains("fn__none")) return;
        const bounds = editor.getBoundingClientRect();
        const bar = toolbar.getBoundingClientRect();
        if (bar.width <= 0 || bounds.width <= 0) return;
        const start = Math.max(0, bounds.left) + 6;
        const end = Math.min(window.innerWidth, bounds.right) - 6 - bar.width;
        const shift = Math.max(start, Math.min(end, bar.left)) - bar.left;
        if (Math.abs(shift) > 0.5) toolbar.style.left = `${left + shift}px`;
    }

    // 字号和颜色只改变宿主样式，不参与编辑器生命周期，避免丢失光标和原生待保存事务。
    function editor(element: HTMLDivElement) {
        const docId = id;
        let instance: NativeEditor | undefined;
        let ready: Protyle | undefined;
        let placement: MutationObserver | undefined;
        let contextTimeout: ReturnType<typeof setTimeout> | undefined;
        let pendingPosition: StickyEditorPosition | undefined;
        let requestedContext: StickyEditorPosition | undefined;
        let latestCaret: StickyEditorPosition["caret"];
        let generation = 0;
        let positionFrame = 0;
        let resizeFrame = 0;
        let disposed = false;
        let flushing: Promise<void> | undefined;
        const flushEdits = () => flushing ??= Promise.resolve(instance?.flushPendingTransactions?.())
            .finally(() => { flushing = undefined; });
        const observeCaret = () => {
            const caret = readEditorCaret(ready?.protyle);
            if (caret) latestCaret = caret;
        };
        const capture = () => {
            observeCaret();
            return captureEditorPosition(ready?.protyle, latestCaret);
        };
        const scheduleRestore = () => {
            cancelAnimationFrame(positionFrame);
            positionFrame = requestAnimationFrame(() => {
                const position = pendingPosition;
                if (!ready || !position) return;
                const anchor = position.scrollAnchor?.blockId ?? position.caret?.blockId;
                const root = ready.protyle.wysiwyg?.element;
                if (anchor && root && requestedContext !== position && !findEditorBlock(root, anchor) && instance?.flushPendingTransactions) {
                    requestedContext = position;
                    void loadPositionContext(instance, position, anchor);
                    return;
                }
                pendingPosition = undefined;
                restoreEditorPosition(ready.protyle, position);
                latestCaret = readEditorCaret(ready.protyle);
            });
        };
        async function loadPositionContext(current: NativeEditor, position: StickyEditorPosition, anchor: string) {
            const isCurrent = () => !disposed && instance === current && pendingPosition === position;
            try {
                const block = await getBlock(anchor);
                if (!isCurrent()) return;
                if (block?.root_id === docId && !current.isUploading?.()) {
                    await flushEdits();
                    if (isCurrent() && !current.isUploading?.()) {
                        openEditor(anchor);
                        return;
                    }
                }
            } catch { /* A deleted block or a failed flush leaves the existing editor in place. */ }
            if (isCurrent()) scheduleRestore();
        }
        const restore = (position: StickyEditorPosition) => {
            if (disposed) return;
            pendingPosition = position;
            if (ready) scheduleRestore();
        };
        function openEditor(blockId = docId) {
            const currentGeneration = ++generation;
            const context = blockId !== docId;
            clearTimeout(contextTimeout);
            placement?.disconnect();
            ready = undefined;
            latestCaret = undefined;
            delete element.dataset.stickyEditorReady;
            instance?.destroy();
            instance = new Protyle(app, element, { blockId, rootId: docId, action: context ? [Constants.CB_GET_CONTEXT] : [],
                render: { background: false, title: false, breadcrumb: false, gutter: true, scroll: true },
                after: (protyle) => {
                    if (disposed || currentGeneration !== generation) return;
                    clearTimeout(contextTimeout);
                    if (context && protyle.protyle.block?.rootID !== docId) { openEditor(); return; }
                    ready = protyle;
                    scheduleResize();
                    if (pendingPosition) scheduleRestore();
                    else if (shouldFocus?.(element) !== false) protyle.focus();
                } });
            // 宿主按整个应用窗口计算横坐标，思源内浮窗还需要按便签范围约束。
            const toolbar = instance.protyle?.toolbar;
            placement = toolbar && new MutationObserver(() => keepToolbarInNote(element, toolbar.element));
            placement?.observe(toolbar.element, { attributes: true, attributeFilter: ["class", "style"] });
            if (context && !ready) contextTimeout = setTimeout(() => {
                if (!disposed && currentGeneration === generation && !ready) openEditor();
            }, 8000);
        }
        const notifyFlushReady = onFlushReady, notifyCaptureReady = onCaptureReady, notifyRestoreReady = onRestoreReady;
        openEditor();
        untrack(() => {
            notifyFlushReady?.(instance?.flushPendingTransactions ? flushEdits : undefined);
            notifyCaptureReady?.(capture);
            notifyRestoreReady?.(restore);
        });
        element.ownerDocument.addEventListener("selectionchange", observeCaret);
        function scheduleResize() {
            cancelAnimationFrame(resizeFrame);
            resizeFrame = requestAnimationFrame(() => {
                const bounds = element.getBoundingClientRect();
                if (!instance || bounds.width <= 0 || bounds.height <= 0) return;
                instance.resize();
                if (ready && !element.hasAttribute("data-sticky-editor-ready")) element.dataset.stickyEditorReady = "";
                const protyle = instance.protyle;
                const toolbar = protyle?.toolbar;
                if (!toolbar || toolbar.element.classList.contains("fn__none")) return;
                // 换行后让原生工具条按新高度重新避让选区。
                const height = toolbar.element.clientHeight;
                if (height && height !== toolbar.toolbarHeight && toolbar.range && !toolbar.range.collapsed
                    && toolbar.subElement?.classList.contains("fn__none")) toolbar.render(protyle, toolbar.range);
                keepToolbarInNote(element, toolbar.element);
            });
        }
        const observer = new ResizeObserver(scheduleResize);
        observer.observe(element);
        return () => {
            disposed = true;
            notifyFlushReady?.();
            notifyCaptureReady?.();
            notifyRestoreReady?.();
            element.ownerDocument.removeEventListener("selectionchange", observeCaret);
            placement?.disconnect();
            observer.disconnect();
            clearTimeout(contextTimeout);
            cancelAnimationFrame(resizeFrame);
            cancelAnimationFrame(positionFrame);
            delete element.dataset.stickyEditorReady;
            instance?.destroy();
        };
    }
</script>

<div class="sn-sticky__editor" {@attach editor}></div>
