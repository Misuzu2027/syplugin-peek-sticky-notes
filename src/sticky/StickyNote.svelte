<script lang="ts">
    import { onDestroy, tick } from "svelte";
    import { fromStore, type Readable } from "svelte/store";
    import type { DeviceSettings, StickyToolbarItem } from "@/settings";
    import type { PluginContext } from "@/context";
    import { t } from "@/i18n";
    import { promptDialogSync } from "@/ui/prompt";
    import { confirmDialog, svelteDialog } from "@/libs/dialog";
    import NoteAppearance from "./NoteAppearance.svelte";
    import MenuButton from "@/ui/MenuButton.svelte";
    import type { ControlMenuItem } from "@/ui/menu";
    import { tooltipText } from "@/ui/tooltip";
    import { readThrownMessage } from "@/utils/thrown-message";
    import { isArchivedSticky, type RestoreOverride, type Companion, type StickyColor, type StickyNote } from "./model";
    import { StickyNoteUnavailableError } from "./repository";
    import { deleteConfirmation } from "./delete-confirmation";
    import { watchSurfaceColor } from "./surface-color";
    import { editDocumentIcon } from "./document-icon";
    import { documentClickHint } from "./action-hints";
    import type { DocumentOpenModifiers } from "./document-open";
    import type { StickyEditorPosition } from "./editor-position";
    import type { StickySurfaceKind } from "./management";
    import { formatStickyLocation, formatStickyTime } from "./metadata";
    import DocumentTags from "./DocumentTags.svelte";
    import CompanionPicker from "./CompanionPicker.svelte";
    import { companionPortrait } from "./companion-portrait";
    import StickyDocumentIcon from "./StickyDocumentIcon.svelte";
    import StickyEditor from "./StickyEditor.svelte";
    import StickyTagIcon from "./StickyTagIcon.svelte";

    let { ctx, id, floating = false, inAppPanel = false, editorActivation, onDock, onResetSize, onTitleChange, onClose }: {
        ctx: PluginContext; id: string; floating?: boolean; inAppPanel?: boolean; onDock?: () => void; onResetSize?: () => void;
        editorActivation?: Readable<boolean>;
        onTitleChange: (title: string, icon: string) => void; onClose: () => void;
    } = $props();
    const sticky = $derived(ctx.sticky);
    const desktop = $derived(floating && sticky.windows.supported);
    const switchLabel = $derived(t(floating ? "sticky.switchToInApp" : "sticky.switchToDesktop"));
    const resetSize = $derived(desktop ? () => sticky.windows.resetSize(id) : onResetSize);
    const nativeChrome = $derived(desktop && location.pathname.endsWith("/window.html"));
    let overlayVisible = $state(false);
    let dockCaptionClaimed = $state(false);
    const dockCaptionVisible = $derived(dockCaptionClaimed && overlayVisible);
    let captionWidth = $state(0);
    let shortcutsWidth = $state(0);
    const toolbarButtonWidth = 24;
    const captionDragWidth = 28;
    const toolbarCompact = $derived(captionWidth > 0 && shortcutsWidth > 0
        && shortcutsWidth + toolbarButtonWidth + captionDragWidth > captionWidth);
    type Preference = { color: StickyColor } | { fontSize: number | null } | { managerPinned: boolean };
    let savedNote = $state.raw<StickyNote>();
    let pendingPreferences = $state.raw<{ id: string; patch: Preference }[]>([]);
    let saving = Promise.resolve();
    // 文档刷新可能先于属性写入返回。保留刷新中的其他字段，按点击顺序叠加待保存的选择。
    const note = $derived.by(() => {
        if (!savedNote?.isSticky || !pendingPreferences.length) return savedNote;
        const visible = { ...savedNote };
        for (const edit of pendingPreferences) if (edit.id === visible.id) Object.assign(visible, edit.patch);
        return visible;
    });
    const isSticky = $derived(note?.isSticky === true);
    let error = $state("");
    let loadError = $state("");
    let busy = $state(false);
    type Popup = "appearance" | "companion" | "details";
    let appearanceTab = $state<"paper" | "font">("paper");
    let popup = $state<Popup>();
    const popupId = $props.id();
    let appearanceOffset = $state(31);
    let popupAnchor: HTMLElement | undefined;
    let moreMenu = $state.raw<ReturnType<typeof MenuButton>>();
    let popupPanel = $state<HTMLDivElement>();
    let closeTags: (() => void) | undefined;
    let flushEditor: (() => Promise<void>) | undefined;
    let unregisterEditor: (() => void) | undefined;
    let captureEditor: (() => StickyEditorPosition | undefined) | undefined;
    let restoreEditor: ((position: StickyEditorPosition) => void) | undefined;
    let pendingEditorPosition: StickyEditorPosition | undefined;
    let pointerPosition: StickyEditorPosition | undefined;
    onDestroy(() => closeTags?.());
    const deviceStore = $derived(fromStore<DeviceSettings>(ctx.settings));
    const device = $derived(deviceStore.current);
    const editorActivationState = $derived(editorActivation ? fromStore(editorActivation) : undefined);
    let pinned = $state(false);
    let restore = $state<RestoreOverride>("follow");
    const fontSize = $derived((isSticky ? note?.fontSize : null) ?? device.stickyFontSize);
    const created = $derived(note?.created || note?.id.slice(0, 14) || "");
    const locationText = $derived(note ? formatStickyLocation(note) : "");
    const showCreated = $derived(device.stickyInfoDisplay.created && !!created);
    const showUpdated = $derived(device.stickyInfoDisplay.updated && !!note?.updated);
    const tags = $derived(note ? [...new Set([...(note.documentTags ?? []), ...note.tags])] : []);
    const visibleTools = $derived(device.stickyToolbarDisplay);
    $effect(() => {
        const service = sticky.service, docId = id;
        let alive = true;
        let generation = 0;
        let pending = false;
        let scheduled = false;
        let previousCompanion: Companion | null | undefined = null;
        let previousTitle: string | undefined, previousIcon: string | undefined;
        const schedule = () => {
            if (pending || scheduled) return;
            scheduled = true;
            queueMicrotask(() => { scheduled = false; if (alive) void load(); });
        };
        const load = async () => {
            const current = generation;
            pending = true;
            try {
                const next = await service.readFloating(docId);
                if (!alive || current !== generation) return;
                if (isArchivedSticky(next)) { sticky.windows.close(docId); onClose(); return; }
                savedNote = next;
                const companion = next.isSticky ? next.companion : undefined;
                if (desktop && previousCompanion !== companion) {
                    sticky.windows.surfaceCompanion(docId, companion);
                    previousCompanion = companion;
                }
                const icon = next.icon ?? "";
                if (next.title !== previousTitle || icon !== previousIcon) {
                    previousTitle = next.title;
                    previousIcon = icon;
                    onTitleChange(next.title, icon);
                }
                loadError = "";
            } catch (e) {
                if (!alive || current !== generation) return;
                if (e instanceof StickyNoteUnavailableError) { sticky.windows.close(docId); onClose(); return; }
                loadError = readThrownMessage(e, t("sticky.failed"));
            } finally {
                pending = false;
                if (alive && current !== generation) schedule();
            }
        };
        void load();
        const stop = service.subscribe(() => { generation++; schedule(); }, docId);
        return () => { alive = false; generation++; stop(); };
    });
    function focusDeferredEditor(element: HTMLElement) {
        const doc = element.ownerDocument;
        return doc.hasFocus() && (!inAppPanel || Boolean(element.closest(".sn-sticky-panel")?.contains(doc.activeElement)));
    }
    function windowState(element: HTMLElement) {
        const win = sticky.windows;
        const read = () => { const state = win.state(id); pinned = state.pinned; restore = state.restore; };
        read();
        const changed = (event: StorageEvent) => { if (event.key === win.storage.prefix + id) read(); };
        window.addEventListener("storage", changed);
        element.dataset.docId = id;
        return () => { window.removeEventListener("storage", changed); };
    }
    function nativeSurface(element: HTMLElement) {
        if (!nativeChrome) return;
        const windows = sticky.windows, docId = id;
        return watchSurfaceColor(element, (color) => windows.surfaceColor(docId, color));
    }
    function nativeDockCaption() {
        if (!nativeChrome) return;
        const overlay = (navigator as Navigator & { windowControlsOverlay?: EventTarget & { readonly visible: boolean } }).windowControlsOverlay;
        if (!overlay) return;
        const release = sticky.windows.claimDockCaption(id);
        dockCaptionClaimed = !!release;
        const update = () => { overlayVisible = overlay.visible; };
        overlay.addEventListener("geometrychange", update);
        update();
        return () => {
            overlay.removeEventListener("geometrychange", update);
            overlayVisible = false;
            dockCaptionClaimed = false;
            release?.();
        };
    }
    function locateFeedback(element: HTMLElement) {
        const docId = id, surface = floating ? "desktop" : "in-app";
        let timer: ReturnType<typeof setTimeout> | undefined;
        const locate = (event: Event) => {
            const detail = (event as CustomEvent<{ id: string; surface: string }>).detail;
            if (detail?.id !== docId || detail.surface !== surface) return;
            if (timer !== undefined) clearTimeout(timer);
            element.classList.add("sn-sticky--located");
            timer = setTimeout(() => { element.classList.remove("sn-sticky--located"); timer = undefined; }, 900);
        };
        window.addEventListener("sticky-note-locate", locate);
        return () => { window.removeEventListener("sticky-note-locate", locate); if (timer !== undefined) clearTimeout(timer); };
    }
    function editorHandoff() {
        if (!desktop && !inAppPanel) return;
        const docId = id, surface = desktop ? "desktop" : "in-app";
        const receive = (event: Event) => {
            const detail = (event as CustomEvent<{ id: string; surface: StickySurfaceKind; position: StickyEditorPosition }>).detail;
            if (detail?.id !== docId || detail.surface !== surface || !detail.position) return;
            if (restoreEditor) restoreEditor(detail.position);
            else pendingEditorPosition = detail.position;
        };
        window.addEventListener("sticky-note-editor-position", receive);
        return () => { window.removeEventListener("sticky-note-editor-position", receive); pendingEditorPosition = undefined; };
    }
    async function run(action: () => Promise<void> | void) {
        if (busy) return;
        busy = true; error = "";
        try {
            if (pendingPreferences.length) await saving;
            await action();
        } catch (e) { error = readThrownMessage(e, t("sticky.failed")); }
        finally { busy = false; }
    }
    function setEditorFlush(flush?: () => Promise<void>) {
        unregisterEditor?.();
        flushEditor = flush;
        unregisterEditor = flush && sticky.windows.registerEditorFlush(id, desktop ? "desktop" : inAppPanel ? "in-app" : "document", flush);
    }
    function setEditorCapture(capture?: () => StickyEditorPosition | undefined) {
        captureEditor = capture;
        if (!capture) pointerPosition = undefined;
    }
    function setEditorRestore(restore?: (position: StickyEditorPosition) => void) {
        restoreEditor = restore;
        if (!restore || !pendingEditorPosition) return;
        const position = pendingEditorPosition;
        pendingEditorPosition = undefined;
        restore(position);
    }
    function runAfterEdits(action: () => void | Promise<void>) {
        return run(async () => {
            const flush = flushEditor;
            if (flush) await flush();
            if (flush === flushEditor) await action();
        });
    }
    function captureBeforeSwitch(event: PointerEvent) {
        if (event.button === 0) pointerPosition = captureEditor?.();
    }
    function switchNoteSurface(event: MouseEvent) {
        // 鼠标按下后按钮会抢走焦点，键盘激活则使用编辑器保留的光标。
        const beforeFocus = event.detail > 0 ? pointerPosition : undefined;
        pointerPosition = undefined;
        const position = beforeFocus ?? captureEditor?.();
        void runAfterEdits(() => sticky.windows.switchSurface(id, floating ? "desktop" : "in-app", position));
    }
    async function rename() {
        if (!note || !isSticky) return;
        const title = await promptDialogSync({ title: t("sticky.rename"), label: t("sticky.title"), defaultValue: note.title });
        if (title !== null) await sticky.service.rename(id, title);
    }
    function close() { void runAfterEdits(onClose); }
    function editIcon(anchor: HTMLElement) {
        editDocumentIcon(anchor, sticky.service, id, (reason) => { error = readThrownMessage(reason, t("sticky.failed")); });
    }
    function editTags() {
        closeTags?.();
        const dialog = svelteDialog({
            title: t("sticky.documentTags"), component: DocumentTags,
            width: "460px", height: "min(520px, 89dvh)", contentClass: "sn-dialog--sticky-tags",
            props: { id, service: sticky.service, tagIcons: sticky.tagIcons, onclose: () => closeTags?.() },
            callback: () => { closeTags = undefined; },
        });
        closeTags = dialog.close;
    }
    async function togglePopup(kind: Popup, trigger?: HTMLElement) {
        moreMenu?.close();
        popup = popup === kind ? undefined : kind;
        popupAnchor = trigger;
        const header = trigger?.closest("header");
        if (kind === "appearance" && trigger && header) {
            appearanceOffset = trigger.getBoundingClientRect().left - header.getBoundingClientRect().left;
        }
        if (popup) {
            await tick();
            if (popup === kind && kind !== "details") {
                popupPanel?.querySelector<HTMLElement>(kind === "appearance" ? '[role="tab"][aria-selected="true"]' : "button:not(:disabled), input:not(:disabled)")?.focus({ preventScroll: true });
            }
        }
    }
    function keepPopupEvents(element: HTMLElement) {
        const outside = (event: PointerEvent) => {
            if (!popup || !(event.target instanceof Node)) return;
            if (popupAnchor?.contains(event.target) || popupPanel?.contains(event.target)) return;
            popup = undefined;
        };
        document.addEventListener("pointerdown", outside, true);
        element.addEventListener("keydown", dismissPopup);
        return () => { document.removeEventListener("pointerdown", outside, true); element.removeEventListener("keydown", dismissPopup); };
    }
    function dismissPopup(event: KeyboardEvent) {
        if (event.key !== "Escape" || !popup) return;
        event.preventDefault(); event.stopPropagation();
        popup = undefined;
        focusPopupAnchor();
    }
    function focusPopupAnchor() {
        const anchor = popupAnchor?.closest(".sn-note__shortcuts[inert]") ? moreMenu?.getAnchor() : popupAnchor;
        anchor?.focus({ preventScroll: true });
    }
    function updatePreference(patch: Preference) {
        if (busy || !isSticky) return Promise.resolve();
        const edit = { id, patch };
        const service = sticky.service;
        error = "";
        pendingPreferences = [...pendingPreferences, edit];
        saving = saving.then(async () => {
            try {
                await service.update(edit.id, patch);
                if (savedNote?.id === edit.id) savedNote = { ...savedNote, ...patch };
            } catch (e) {
                if (id === edit.id) error = readThrownMessage(e, t("sticky.failed"));
            } finally {
                pendingPreferences = pendingPreferences.filter((pending) => pending !== edit);
            }
        });
        return saving;
    }
    async function chooseCompanion(companion?: Companion) {
        let closed = false;
        await run(async () => {
            await sticky.service.update(id, { companion });
            if (popup === "companion") { popup = undefined; closed = true; }
        });
        if (closed) { await tick(); if (!popup) focusPopupAnchor(); }
    }
    async function remove(documentToo: boolean) {
        if (!note || !isSticky) return;
        const title = note.title;
        const descendants = documentToo ? await sticky.service.descendantCount(id) : undefined;
        if (!isSticky) return;
        confirmDialog({ title: t(documentToo ? "sticky.deleteDocument" : "sticky.detach"), content: deleteConfirmation(title, descendants),
            confirm: () => { void run(async () => {
                if (descendants !== undefined) { await sticky.service.remove(id, descendants); sticky.windows.close(id); onClose(); }
                else { await sticky.service.detach(id); savedNote = await sticky.service.readFloating(id); }
            }); } });
    }
    async function makeSticky() {
        await sticky.service.makeSticky(id);
        savedNote = await sticky.service.readFloating(id);
    }
    function pin() { void run(() => { const next = !pinned; sticky.windows.pin(id, next); pinned = next; }); }
    function dock() { void run(() => desktop ? sticky.windows.dockSurface(id, "desktop") : onDock?.()); }
    function favorite() { return updatePreference({ managerPinned: !note?.managerPinned }); }
    function reset() { return run(() => resetSize?.()); }
    function openDocument(event?: DocumentOpenModifiers) { return runAfterEdits(() => sticky.windows.openDocument(id, event)); }
    function changeRestore(value: RestoreOverride) {
        if (value === restore) return;
        return run(() => { sticky.windows.restoreOverride(id, value); restore = value; });
    }
    function changeDisplay(patch: Parameters<PluginContext["settings"]["update"]>[0]) {
        try {
            ctx.settings.update(patch);
            return true;
        } catch (reason) {
            error = readThrownMessage(reason, t("sticky.failed"));
            return false;
        }
    }
    const tools = $derived([
        { key: "star", label: t("sticky.noteMenu.favorite"), icon: "iconStar", select: favorite, checked: !!note?.managerPinned, available: isSticky },
        { key: "appearance", label: t("sticky.appearance"), icon: "iconStickyAppearance", select: () => togglePopup("appearance", moreMenu?.getAnchor()), available: isSticky },
        { key: "companion", label: t("sticky.companion"), icon: "iconStickyCompanion", select: () => togglePopup("companion", moreMenu?.getAnchor()), available: isSticky },
        { key: "pin", label: t("sticky.noteMenu.pin"), icon: "iconPin", select: pin, checked: pinned, available: desktop },
        { key: "reset", label: t("sticky.resetSize"), icon: "iconRefresh", select: reset, available: !!resetSize },
        { key: "open", label: t("sticky.noteMenu.open"), icon: "iconFile", select: openDocument, available: !!note },
    ] satisfies { key: StickyToolbarItem; label: string; icon: string; select: (event: MouseEvent) => void; checked?: boolean; available: boolean }[]);
    const noteActions = $derived<ControlMenuItem[]>([
        ...(!isSticky ? [{ label: t("sticky.makeSticky"), icon: "iconStickyNotesManager", select: () => run(makeSticky) }] : []),
        ...tools.filter((tool) => tool.available).map(({ label, icon, select, checked }) => ({ label, icon, select, checked })),
        ...(!floating && !inAppPanel && sticky.windows.supported ? [{
            label: t("sticky.openFloating"), select: () => runAfterEdits(() => sticky.windows.open(id)),
        }] : []),
        ...(isSticky ? [
            { type: "separator" as const },
            { label: t("sticky.archive"), icon: "iconInbox", select: () => void run(async () => { await sticky.service.update(id, { archived: true }); sticky.windows.close(id); onClose(); }) },
            { label: t("sticky.noteMenu.detach"), icon: "iconMove", select: () => run(() => remove(false)) },
            { label: t("sticky.deleteDocument"), icon: "iconTrashcan", warning: true, select: () => run(() => remove(true)) },
        ] : []),
        { type: "separator" },
        ...(desktop ? [{
            label: t("sticky.restoreNote"), icon: "iconHistory",
            children: (["follow", "always", "never"] as const).map((value) => ({
                label: t(`sticky.restore.${value}`), checked: restore === value, select: () => changeRestore(value),
            })),
        }] : []),
        { label: t("sticky.noteMenu.toolbar"), icon: "iconMenu", children: tools.filter((tool) => tool.available).map(({ key, label }) => ({
            label, checked: visibleTools[key], oncheck: (next) => changeDisplay({ stickyToolbarDisplay: { [key]: next } }),
        })) },
        { label: t("sticky.noteMenu.info"), icon: "iconInfo", children: (["created", "updated"] as const).map((key) => ({
            label: t(`sticky.noteMenu.${key}`), checked: device.stickyInfoDisplay[key], oncheck: (next) => changeDisplay({ stickyInfoDisplay: { [key]: next } }),
        })) },
    ]);
</script>

{#snippet dockButton(caption: boolean)}
    <button type="button" class="sn-sticky__icon ariaLabel" data-caption-dock={caption || undefined} aria-label={t("sticky.dock.collapse")} disabled={busy} onclick={dock}>
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4v16m4-8h12m-8-4-4 4 4 4" /></svg>
    </button>
{/snippet}

{#snippet windowActions()}
    <div class="sn-sticky__actions">
        {#if onDock || desktop && sticky.windows.dockSupported}
            {@render dockButton(false)}
        {/if}
        {#if desktop}
            <button type="button" class="sn-sticky__icon ariaLabel" aria-label={t("sticky.maximize")} onclick={() => sticky.windows.maximize(id)}><svg aria-hidden="true"><use href="#iconMax" /></svg></button>
        {/if}
        <button type="button" class="sn-sticky__icon ariaLabel" aria-label={t("sticky.close")} onclick={close}><svg aria-hidden="true"><use href="#iconClose" /></svg></button>
    </div>
{/snippet}

{#snippet noteToolbar(current: StickyNote)}
    <div class="sn-note__toolbar" role="group" aria-label={t("sticky.toolbar")} style:--sn-note-tool-width={`${toolbarButtonWidth}px`}>
        <div class="sn-note__shortcuts" inert={toolbarCompact}>
            <div class="sn-note__shortcut-items" bind:offsetWidth={shortcutsWidth}>
                {#if isSticky}
                    <div class="sn-note__tools sn-note__tools--appearance">
                        {#if visibleTools.star}
                            <button type="button" class="sn-sticky__icon sn-note__star ariaLabel" data-note-tool="star"
                                aria-label={t(current.managerPinned ? "sticky.unstar" : "sticky.star")} aria-pressed={!!current.managerPinned} disabled={busy}
                                onclick={favorite}>
                                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-2.9-5.6 2.9 1.1-6.2L3 9.6l6.2-.9L12 3Z" /></svg>
                            </button>
                        {/if}
                        {#if visibleTools.appearance}
                            <button type="button" class="sn-sticky__icon ariaLabel" aria-label={t("sticky.appearance")}
                                aria-expanded={popup === "appearance"} aria-controls={popup === "appearance" ? `${popupId}-appearance` : undefined}
                                disabled={busy} data-note-tool="appearance" onclick={(event) => togglePopup("appearance", event.currentTarget)}>
                                <svg aria-hidden="true"><use href="#iconStickyAppearance" /></svg>
                            </button>
                        {/if}
                        {#if visibleTools.companion}
                            <button type="button" class="sn-sticky__icon ariaLabel" aria-label={t("sticky.companion")}
                                aria-expanded={popup === "companion"} disabled={busy} data-note-tool="companion" onclick={(event) => togglePopup("companion", event.currentTarget)}>
                                <svg aria-hidden="true"><use href="#iconStickyCompanion" /></svg>
                            </button>
                        {/if}
                    </div>
                {:else}
                    <button type="button" class="sn-note__control sn-note__make-sticky ariaLabel" aria-label={t("sticky.makeSticky")} disabled={busy} onclick={() => run(makeSticky)}><svg aria-hidden="true"><use href="#iconStickyNotesManager" /></svg><span>{t("sticky.makeSticky")}</span></button>
                {/if}
                <span class="sn-note__tools-divider" aria-hidden="true"></span>
                <div class="sn-note__tools sn-note__tools--document">
                    {#if desktop && visibleTools.pin}
                        <button type="button" class="sn-sticky__icon sn-note__pin ariaLabel" data-note-tool="pin"
                            aria-label={t(pinned ? "sticky.unpin" : "sticky.pin")} aria-pressed={pinned} disabled={busy} onclick={pin}>
                            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3h8m-7 0v6l-3 4v2h12v-2l-3-4V3m-3 12v6" /></svg>
                        </button>
                    {/if}
                    {#if resetSize && visibleTools.reset}
                        <button type="button" class="sn-sticky__icon sn-note__reset ariaLabel" data-note-tool="reset" aria-label={t("sticky.resetSize")}
                            disabled={busy} onclick={reset}>
                            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4H5a1 1 0 0 0-1 1v4m11-5h4a1 1 0 0 1 1 1v4M4 15v4a1 1 0 0 0 1 1h4m6 0h4a1 1 0 0 0 1-1v-4M9 9h6v6H9z" /></svg>
                        </button>
                    {/if}
                    {#if visibleTools.open}
                        <button type="button" class="sn-sticky__icon sn-note__open-document ariaLabel" data-note-tool="open" aria-label={documentClickHint()}
                            data-position="south" data-tooltip-encoding="none" disabled={busy} onclick={openDocument}>
                            <svg aria-hidden="true"><use href="#iconFile" /></svg>
                        </button>
                    {/if}
                </div>
            </div>
        </div>
        {#key isSticky}
            <MenuButton bind:this={moreMenu} label={t("manager.more")} items={noteActions} disabled={busy} onopen={() => { popup = undefined; }} />
        {/key}
    </div>
{/snippet}

{#snippet tagPreview()}
    <span class="sn-note__tag-preview" id={`${popupId}-tags`}>
        {#each tags as tag (tag)}
            <span class="sn-note__tag ariaLabel" aria-label={tooltipText(tag)} data-tooltip-encoding="none" data-position="north">
                <StickyTagIcon {tag} store={sticky.tagIcons} />
                <span>{tag.slice(tag.lastIndexOf("/") + 1) || tag}</span>
            </span>
        {/each}
    </span>
{/snippet}

<section class="sn-sticky sn-sticky-paper" data-window-chrome={nativeChrome} data-companion={isSticky ? note?.companion : undefined} data-in-app-panel={inAppPanel} data-color={isSticky ? note?.color ?? "theme" : "theme"}
    style:--sticky-font-size={`${fontSize}px`} {@attach windowState} {@attach nativeSurface} {@attach locateFeedback} {@attach editorHandoff} {@attach keepPopupEvents}>
    <header class="sn-note__header" data-native={nativeChrome} data-window-overlay={overlayVisible} data-toolbar-compact={toolbarCompact} {@attach nativeDockCaption}>
        <div class="sn-note__system-row" data-dock-caption={dockCaptionVisible}>
            <div class="sn-note__caption-content" bind:offsetWidth={captionWidth}>
                {#if note}{@render noteToolbar(note)}{/if}
                {#if nativeChrome || inAppPanel}
                    <div class="sn-note__drag-area" data-sticky-drag={inAppPanel ? "" : undefined} aria-hidden="true"></div>
                {/if}
            </div>
            {#if !nativeChrome}{@render windowActions()}
            {:else if sticky.windows.dockSupported}{@render dockButton(dockCaptionVisible)}{/if}
        </div>
        <div class="sn-sticky__bar sn-note__chrome" data-native={floating} data-sticky-drag={inAppPanel ? "" : undefined}>
            <div class="sn-sticky__heading">
                {#if note && isSticky}
                    <button type="button" class="sn-sticky__icon sn-note__document-icon ariaLabel" aria-label={t("sticky.documentIcon")}
                        disabled={busy} onclick={(event) => editIcon(event.currentTarget)}><StickyDocumentIcon value={note.icon} /></button>
                    <button type="button" class="sn-sticky__title ariaLabel" data-tooltip-encoding="none"
                        aria-label={tooltipText(`${t("sticky.rename")} · ${note.title}`)} disabled={busy} onclick={() => run(rename)}><span class="sn-note__title-text">{note.title}</span></button>
                {:else}
                    <span class="sn-note__document-icon" aria-hidden="true"><StickyDocumentIcon value={note?.icon} /></span>
                    <span class={["sn-sticky__title", { ariaLabel: !!note }]} data-tooltip-encoding="none" aria-label={note && tooltipText(note.title)}><span class="sn-note__title-text">{note?.title ?? t("sticky.label")}</span></span>
                {/if}
            </div>
        </div>
        {#if popup === "appearance" && note && isSticky}
            <div class="sn-note__popup sn-note__appearance-popup" style:--appearance-anchor={`${appearanceOffset}px`} id={`${popupId}-appearance`} role="group" aria-label={t("sticky.appearance")} bind:this={popupPanel}>
                <NoteAppearance bind:tab={appearanceTab} color={note.color} size={note.fontSize} defaultSize={device.stickyFontSize}
                    disabled={busy} oncolor={(color) => updatePreference({ color })} onsize={(fontSize) => updatePreference({ fontSize })} />
            </div>
        {:else if popup === "companion" && note && isSticky}
            <div class="sn-note__popup sn-note__companion-popup" role="group" aria-label={t("sticky.companion")} bind:this={popupPanel}>
                <CompanionPicker color={note.color} selected={note.companion} disabled={busy}
                    onchange={chooseCompanion} />
            </div>
        {/if}
    </header>
    {#if loadError || error}<div class="sn-sticky__error" role="alert">{error || loadError}{#if loadError}<button type="button" class="b3-button b3-button--text" onclick={() => sticky.service.invalidate()}>{t("common.retry")}</button>{/if}</div>{/if}
    {#if note}
        {#if editorActivationState?.current ?? true}
            <div class="sn-note__canvas">
                {#if isSticky && note.companion}
                    <img class="sn-note__watermark" src={companionPortrait(note.companion)} alt="" draggable="false" />
                {/if}
                <StickyEditor app={ctx.app} {id} shouldFocus={editorActivation ? focusDeferredEditor : undefined}
                onFlushReady={setEditorFlush} onCaptureReady={setEditorCapture} onRestoreReady={setEditorRestore} />
            </div>
        {:else}<div class="sn-sticky__loading" role="status">{t("common.loading")}</div>{/if}
        <footer class="sn-note__footer">
            <div class="sn-note__footer-info">
                <button type="button" class="sn-note__control sn-note__tags sn-note__tag-trigger ariaLabel" data-position="north"
                    aria-label={t(tags.length ? "sticky.editTags" : "sticky.addTags")} aria-haspopup="dialog"
                    aria-describedby={tags.length ? `${popupId}-tags` : undefined} disabled={busy} onclick={editTags}>
                    <svg aria-hidden="true"><use href="#iconTags" /></svg>
                    {#if tags.length}
                        {@render tagPreview()}
                    {:else}
                        <span class="sn-note__tag-add">{t("sticky.addTags")}</span>
                    {/if}
                </button>
                {#if showUpdated}
                    <span class="sn-note__date" data-note-time="updated">{t("sticky.updated")} <time class="ariaLabel" aria-label={formatStickyTime(note.updated, null)} data-position="north">{formatStickyTime(note.updated)}</time></span>
                {/if}
            </div>
            <div class="sn-note__footer-row">
                <button type="button" class="sn-note__path ariaLabel" aria-label={tooltipText(locationText || t("sticky.noteMenu.details"))}
                    data-tooltip-encoding="none" data-position="north" aria-expanded={popup === "details"} onclick={(event) => togglePopup("details", event.currentTarget)}>
                    <svg aria-hidden="true"><use href="#iconFolder" /></svg><span>{locationText || t("sticky.noteMenu.details")}</span>
                </button>
                {#if showCreated}
                    <span class="sn-note__date" data-note-time="created">{t("sticky.created")} <time class="ariaLabel" aria-label={formatStickyTime(created, null)} data-position="north">{formatStickyTime(created)}</time></span>
                {/if}
            </div>
            {#if sticky.windows.supported && (desktop || inAppPanel)}
                <button type="button" class="sn-note__control sn-note__switch ariaLabel" aria-label={switchLabel} data-position="north" disabled={busy}
                    onpointerdown={captureBeforeSwitch} onclick={switchNoteSurface}>
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                        <path d={floating ? "M3 5h18v14H3zM9 5v14" : "M3 4h18v13H3zM8 21h8m-4-4v4"} />
                    </svg>
                </button>
            {/if}
            {#if popup === "details"}
                <div class="sn-note__popup sn-note__details-popup" role="group" aria-label={t("sticky.noteMenu.details")} bind:this={popupPanel}>
                    <dl>
                        {#if locationText}<dt>{t("sticky.noteMenu.location")}</dt><dd>{locationText}</dd>{/if}
                        {#if created}<dt>{t("sticky.created")}</dt><dd><time>{formatStickyTime(created, null)}</time></dd>{/if}
                        {#if note.updated}<dt>{t("sticky.updated")}</dt><dd><time>{formatStickyTime(note.updated, null)}</time></dd>{/if}
                    </dl>
                </div>
            {/if}
        </footer>
    {:else if !loadError}<div class="sn-sticky__loading" role="status">{t("common.loading")}</div>{/if}
</section>

<style>
    .sn-sticky.sn-sticky-paper {
        container-type: size;
        background: var(--sticky-paper, var(--sticky-color));
        color: var(--sticky-paper-ink, var(--sticky-ink));
    }
    .sn-sticky :global(.sn-sticky__editor) {
        --sticky-color: var(--sticky-paper, var(--b3-theme-background));
        --sticky-ink: var(--sticky-paper-ink, var(--b3-theme-on-background));
    }
    .sn-note__canvas { display:flex; flex:1; min-height:0; position:relative; isolation:isolate; overflow:hidden; }
    .sn-note__watermark { position:absolute; right:8px; bottom:6px; width:min(28%, 92px); height:min(38%, 96px);
        object-fit:contain; object-position:bottom right; opacity:.12; pointer-events:none; user-select:none; }
    .sn-note__watermark + :global(.sn-sticky__editor) { position:relative; }
    .sn-note__watermark + :global(.sn-sticky__editor :is(.protyle, .protyle-content, .protyle-wysiwyg)) { background-color:transparent !important; }
    @media (forced-colors:active) { .sn-note__watermark { display:none; } }
    .sn-note__header {
        --sn-note-caption-start: 7px;
        --sn-note-caption-end: 7px;
        position: relative;
        z-index: 3;
        flex: 0 0 auto;
        border-bottom: 1px solid var(--sticky-paper-line, var(--b3-border-color));
        background: color-mix(in srgb, var(--sticky-paper-hover, var(--sticky-heading-color)) 65%, var(--sticky-paper, var(--sticky-color)));
    }
    .sn-note__system-row {
        display: flex;
        align-items: center;
        gap: 4px;
        block-size: var(--sn-note-system-height, 35px);
        padding-inline: var(--sn-note-caption-start) var(--sn-note-caption-end);
    }
    .sn-note__caption-content {
        display: flex;
        align-items: center;
        flex: 1;
        align-self: stretch;
        min-width: 0;
    }
    .sn-note__drag-area { flex: 1; align-self: stretch; min-width: 0; user-select: none; }
    .sn-note__header[data-native="true"] {
        --sn-note-caption-start: max(7px, env(titlebar-area-x, 0px));
        --sn-note-caption-end: max(var(--sn-note-dom-caption-width, 138px), var(--b3-window-controls-width, 0px));
    }
    .sn-note__header[data-window-overlay="true"] {
        --sn-note-caption-end: max(0px, var(--b3-window-controls-width, 0px), calc(100vw - env(titlebar-area-width, 100vw) - env(titlebar-area-x, 0px)));
    }
    :global(body.body--mac) .sn-note__header[data-native="true"] {
        --sn-note-caption-start: max(80px, env(titlebar-area-x, 0px));
        --sn-note-caption-end: 7px;
    }
    .sn-note__header[data-native="true"] .sn-note__drag-area { -webkit-app-region: drag; }
    .sn-note__system-row > .sn-sticky__icon { flex: 0 0 28px; width: 28px; height: calc(100% - 4px); }
    .sn-note__system-row .sn-sticky__actions .sn-sticky__icon { flex-basis: 24px; width: 24px; padding-inline: 4px; }
    .sn-note__drag-area[data-sticky-drag], .sn-note__chrome[data-sticky-drag], .sn-note__chrome[data-native="true"] {
        cursor: move;
        touch-action: none;
    }
    .sn-note__chrome {
        gap: 4px;
        min-height: 35px;
        padding-block: 0 3px;
        border-bottom: 0;
        background: transparent;
    }
    .sn-note__chrome .sn-sticky__heading { gap: 3px; }
    .sn-note__chrome button { -webkit-app-region: no-drag; touch-action: manipulation; }
    .sn-note__chrome .sn-sticky__icon { flex-basis: 29px; width: 29px; height: 30px; padding: 4px; }
    .sn-note__chrome .sn-note__document-icon { display: grid; place-items: center; flex: 0 0 29px; width: 29px; font-size: 18px; }
    .sn-note__chrome .sn-note__document-icon :global(svg) { width: 18px; height: 18px; }
    .sn-note__chrome .sn-sticky__title { flex: 0 1 auto; padding: 4px; font-size: 15px; }
    button.sn-sticky__title { border: 0; border-radius: 5px; background: transparent; cursor: text; }
    button.sn-sticky__title:hover { background: var(--sticky-paper-hover, var(--sticky-heading-color)); }
    .sn-note__toolbar, .sn-note__shortcut-items, .sn-note__tools { display: flex; align-items: center; flex: none; }
    .sn-note__toolbar {
        height: 100%;
        -webkit-app-region: no-drag;
    }
    .sn-note__shortcut-items { width: max-content; }
    .sn-note__shortcut-items, .sn-note__tools { gap: 2px; }
    .sn-note__shortcut-items:has(button) { padding-inline-end: 2px; }
    .sn-note__shortcuts[inert] {
        /* Keep the full shortcut width measurable while the toolbar is collapsed. */
        width: 0;
        overflow: clip;
        visibility: hidden;
    }
    .sn-note__tools:empty { display: none; }
    .sn-note__tools-divider { display: none; width: 1px; height: 13px; margin-inline: 3px; background: var(--sticky-paper-line, var(--b3-border-color)); }
    .sn-note__shortcut-items:where(:has(.sn-note__tools--appearance button):has(.sn-note__tools--document button)) .sn-note__tools-divider { display: block; }
    .sn-note__tools .sn-sticky__icon { flex-basis: var(--sn-note-tool-width); width: var(--sn-note-tool-width); height: 27px; }
    .sn-note__tools .sn-sticky__icon[aria-expanded="true"] { background: var(--sticky-paper-hover, var(--sticky-heading-color)); opacity: 1; }
    .sn-note__toolbar :global(.sn-menu-button) { width: var(--sn-note-tool-width); height: 27px; min-height: 0; padding: 4px; -webkit-app-region: no-drag; }
    .sn-note__toolbar :global(.sn-menu-button:not(:disabled)) { color: inherit; opacity: .75; }
    .sn-note__toolbar :global(.sn-menu-button:hover:not(:disabled)), .sn-note__toolbar :global(.sn-menu-button[aria-expanded="true"]) {
        opacity: 1;
        background: var(--sticky-paper-hover, var(--sticky-heading-color));
    }
    @container (max-width: 280px) {
        .sn-note__make-sticky span { display: none; }
    }
    .sn-note__control {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        flex: 0 0 auto;
        max-width: 100%;
        min-height: 30px;
        padding: 3px 7px;
        border: 0;
        border-radius: 6px;
        background: transparent;
        color: inherit;
        font: inherit;
        font-size: 12px;
        font-weight: 550;
        cursor: pointer;
    }
    .sn-note__control:hover:not(:disabled) { background: var(--sticky-paper-hover, var(--sticky-heading-color)); }
    .sn-note__control:disabled { opacity: .66; cursor: default; }
    .sn-note__control svg, .sn-note__path svg { width: 14px; height: 14px; flex: 0 0 auto; fill: currentColor; }
    .sn-note__star svg, .sn-note__pin svg, .sn-note__reset svg, .sn-note__switch svg {
        fill: none; stroke: currentColor; stroke-width: 1.65; stroke-linecap: round; stroke-linejoin: round;
    }
    .sn-note__star[aria-pressed="true"], .sn-note__pin[aria-pressed="true"] { color: var(--sticky-paper-accent, var(--b3-theme-primary)); }
    .sn-note__star[aria-pressed="true"] svg { fill: currentColor; }
    .sn-note__popup {
        -webkit-app-region: no-drag;
        position: absolute;
        inset-block-start: calc(100% + 4px);
        box-sizing: border-box;
        max-height: min(245px, calc(100cqh - var(--sn-note-system-height, 0px) - 104px));
        overflow: auto;
        overscroll-behavior: contain;
        padding: 6px;
        border: 1px solid var(--b3-border-color);
        border-radius: 9px;
        background: var(--b3-theme-surface, var(--b3-theme-background));
        color: var(--b3-theme-on-background);
        box-shadow: 0 8px 24px #0004;
    }
    .sn-sticky[data-window-chrome="true"] { --sn-note-system-height: max(35px, var(--sn-note-dom-caption-height, 0px), var(--b3-window-controls-height, 0px), env(titlebar-area-height, 0px)); }
    .sn-note__appearance-popup {
        inset-block-start: calc(var(--sn-note-system-height, 35px) + 3px);
        inset-inline-start: clamp(5px, var(--appearance-anchor, 31px), max(5px, 100% - 223px));
        width: min(218px, 90%);
        max-height: calc(100cqh - var(--sn-note-system-height, 35px) - 8px);
        padding: 8px;
    }
    .sn-note__companion-popup { inset-inline-start: 8px; width:min(304px, calc(100% - 16px)); padding:0; max-height:calc(100cqh - var(--sn-note-system-height, 0px) - 48px); }
    .sn-note__footer {
        position: relative; z-index: 2; min-width: 0; flex: 0 0 auto;
        display: grid; grid-template-columns: minmax(0, 1fr) auto;
        padding: 2px 7px;
        border-top: 1px solid var(--sticky-paper-line, var(--b3-border-color));
    }
    .sn-note__footer-row, .sn-note__footer-info { grid-column: 1; display: flex; align-items: center; gap: 5px; min-width: 0; }
    .sn-note__tags, .sn-note__tag-preview { display: flex; align-items: center; gap: 3px; min-width: 0; }
    .sn-note__tag-preview { overflow-x: auto; scrollbar-width: thin; }
    .sn-note__tag-trigger { flex: 0 1 auto; gap: 5px; min-height: 28px; padding: 2px 4px; text-align: start; }
    .sn-note__tag {
        display: inline-flex;
        align-items: center;
        box-sizing: border-box;
        flex: none;
        gap: 4px;
        max-width: min(160px, 100%);
        min-width: 0;
        padding: 1px 5px;
        min-height: 22px;
        border: 1px solid var(--sticky-paper-line, var(--b3-border-color));
        border-radius: 99px;
        background: color-mix(in srgb, var(--sticky-paper-hover, var(--sticky-heading-color)) 50%, transparent);
        color: inherit;
        font: inherit;
        font-size: 11px;
    }
    .sn-note__tag > :global(svg) { width: 1em; height: 1em; flex: none; fill: currentColor; }
    .sn-note__tag > span:last-child, .sn-note__tag-add, .sn-note__path > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .sn-note__path {
        display: flex; flex: 1 1 0; align-items: center; gap: 5px; min-width: 0; min-height: 24px;
        border: 0; border-radius: 5px; padding: 0 4px; background: none; color: var(--sticky-paper-muted, var(--b3-theme-on-surface));
        font: inherit; font-size: 12px; cursor: pointer; text-align: start;
    }
    .sn-note__path:hover { background: var(--sticky-paper-hover, var(--sticky-heading-color)); }
    .sn-note__tag-trigger > svg, .sn-note__path svg { width: 12px; height: 12px; }
    .sn-note__date { margin-inline-start: auto; font-size: 11px; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .sn-note__switch {
        grid-area: 1 / 2 / span 2; align-self: stretch; justify-content: center;
        width: 28px; padding-inline: 0; margin-inline-start: 5px;
    }
    .sn-note__details-popup { inset: auto auto calc(100% + 4px) 8px; width: min(315px, calc(100% - 16px)); padding: 8px 10px; }
    .sn-note__details-popup dl { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 4px 9px; margin: 0; font-size: 12px; }
    .sn-note__details-popup dt { color: var(--b3-theme-on-surface); }
    .sn-note__details-popup dd { margin: 0; overflow-wrap: anywhere; }
    @container (max-height: 245px) {
        .sn-note__chrome { min-height: 32px; }
        .sn-note__switch { min-height: 26px; padding-block: 2px; }
    }
</style>
