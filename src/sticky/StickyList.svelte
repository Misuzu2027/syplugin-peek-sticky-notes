<script lang="ts">
    import { onDestroy, tick, untrack, type Snippet } from "svelte";
    import { SvelteSet } from "svelte/reactivity";
    import type { PluginContext } from "@/context";
    import { DEFAULT_LIBRARY_PAGE_SIZE } from "@/settings";
    import type { QueryState } from "@/data/query-runtime";
    import { t } from "@/i18n";
    import TextField from "@/ui/TextField.svelte";
    import SelectField from "@/ui/SelectField.svelte";
    import MultiSelectField from "@/ui/MultiSelectField.svelte";
    import Checkbox from "@/ui/Checkbox.svelte";
    import MenuButton from "@/ui/MenuButton.svelte";
    import QueryStatus from "@/ui/QueryStatus.svelte";
    import HighlightedText from "@/ui/HighlightedText.svelte";
    import { tooltipText } from "@/ui/tooltip";
    import { noteColorItems, noteMenuItems } from "./note-menu";
    import { confirmDialog, svelteDialog } from "@/libs/dialog";
    import { removalMessage } from "./delete-confirmation";
    import { confirmNoteRemoval, openNoteTags, promptNoteTitle } from "./note-dialogs";
    import { readThrownMessage } from "@/utils/thrown-message";
    import { filterNotes, STICKY_COLORS, type StickyColor, type StickyNote, type StickyOpenMode } from "./model";
    import { stickySurfaceForClick, type StickySurfaceKind } from "./management";
    import type { ControlMenuItem } from "@/ui/menu";
    import TagSearch from "./TagSearch.svelte";
    import { matchesTags, type TagMode } from "./tag-search-model";
    import BatchTags from "./BatchTags.svelte";
    import { sortNotes, searchExcerpt, searchWords, STICKY_SORTS, type StickySort } from "./manager-model";
    import CompanionPicker from "./CompanionPicker.svelte";
    import CardCompanionButton from "./CardCompanionButton.svelte";
    import { createButtonHint } from "./create-shortcut";
    import { companionPortrait } from "./companion-portrait";
    import StickyDocumentIcon from "./StickyDocumentIcon.svelte";
    import StickyTagIcon from "./StickyTagIcon.svelte";
    import StickyWindowDrawer from "./StickyWindowDrawer.svelte";
    import StickyGroupsMenu from "./StickyGroupsMenu.svelte";
    import { editDocumentIcon } from "./document-icon";
    import { documentClickHint, floatingClickHint } from "./action-hints";
    import { formatStickyTime } from "./metadata";

    let { ctx, chooser = false, onClose }: { ctx: PluginContext; chooser?: boolean; onClose?: () => void } = $props();
    let selectionMode = $state(false);
    let selectedIds = $state<string[]>([]);
    let selectedTags = $state<string[]>([]);
    let tagMode = $state<TagMode>("or");
    let untagged = $state(false);
    let starred = $state(false);
    let selectedColors = $state.raw<StickyColor[]>([...STICKY_COLORS]);
    let search = $state("");
    let scope = $state("active");
    let tagFilter = $state("");
    let sort = $state<StickySort>("created-desc");
    let selected = $state(0);
    let queryState = $state.raw<QueryState<StickyNote[]>>({ status: "loading", refreshing: false, stale: false });
    let error = $state("");
    let busy = $state(false);
    let archiveNotice = $state.raw<{ ids: string[]; message: string }>();
    let grid = $state<HTMLDivElement>();
    const pendingOpen = new SvelteSet<string>();
    const pendingCardUpdates = new SvelteSet<string>();
    const sticky = $derived(ctx.sticky);
    const documents = $derived(queryState.data ?? []);
    const library = $derived(chooser ? [] : sortNotes(documents, sort, { starredFirst: true }));
    const words = $derived(searchWords(search));
    const notes = $derived(chooser
        ? filterNotes(documents, search, scope).filter((note) => !tagFilter || (tagFilter === "untagged" ? !note.tags.length : note.tags.includes(tagFilter.slice(4))))
        : library.filter((note) => (scope === "all" || note.archived === (scope === "archived")) && matchesLibrary(note)));
    let page = $state(1);
    let preferredSurface = $state<StickySurfaceKind>("desktop");
    let pageSize = $state(DEFAULT_LIBRARY_PAGE_SIZE);
    let expandedIds = $state.raw<string[]>([]);
    let pageState = $state.raw<QueryState<StickyNote[]>>();
    const pageCount = $derived(Math.max(1, Math.ceil(notes.length / pageSize)));
    const currentPage = $derived(Math.min(page, pageCount));
    const pageNotes = $derived(notes.slice((currentPage - 1) * pageSize, currentPage * pageSize));
    const fullText = $derived(chooser || words.length > 0);
    const querySource = $derived(fullText ? sticky.service.source : sticky.service.libraryIndex);
    const detailKey = $derived(fullText ? "" : [...new Set([...pageNotes.map(({ id }) => id), ...expandedIds])].sort().join(","));
    const summaries = $derived(new Map(pageState?.data?.map(({ id, summary }) => [id, summary])));
    const drawerNotes = $derived(documents.map((note) => summaries.has(note.id) && !fullText
        ? { ...note, summary: summaries.get(note.id)! } : note));
    function turnPage(value: number) {
        page = value;
        if (grid) grid.scrollTop = 0;
    }
    $effect(() => ctx.settings?.subscribe((value) => {
        preferredSurface = value.managerSurfaceFirst ?? "desktop";
        const size = value.libraryPageSize ?? DEFAULT_LIBRARY_PAGE_SIZE;
        if (size !== untrack(() => pageSize)) { pageSize = size; page = 1; }
    }));
    $effect(() => {
        const key = detailKey;
        if (!key || !sticky.service.libraryPage) { pageState = undefined; return; }
        const source = sticky.service.libraryPage(new Set(key.split(",")));
        return untrack(() => ctx.resources.watch(source, { itemId: key, values: {}, limit: 0 }, (next) => { pageState = next; }));
    });
    function matchesLibrary(note: StickyNote) {
        if (starred && !note.managerPinned || untagged && note.tags.length) return false;
        if (!selectedColors.includes(note.color)) return false;
        if (!matchesTags(note.tags, selectedTags, tagMode)) return false;
        if (!words.length) return true;
        const content = `${note.title}\n${note.summary}\n${note.hpath}\n${note.tags.map((tag) => `#${tag}#`).join(" ")}`.toLocaleLowerCase();
        return words.every((word) => content.includes(word));
    }
    const selectedIndex = $derived(Math.min(selected, Math.max(0, notes.length - 1)));
    const defaultMode = $derived(sticky.windows.mobile ? "document" : chooser && sticky.windows.supported ? "floating" : "in-app");
    const stickyHint = $derived(floatingClickHint(sticky.windows.supported));
    const chosenIds = $derived(selectedIds.filter((id) => queryState.data?.some((note) => note.id === id)));
    const allSelected = $derived(Boolean(pageNotes.length) && pageNotes.every((note) => chosenIds.includes(note.id)));
    const colorsFiltered = $derived(selectedColors.length !== STICKY_COLORS.length);
    const filtered = $derived(Boolean(search.trim() || scope !== "active" || (chooser ? tagFilter : selectedTags.length || starred || untagged || colorsFiltered)));
    const tags = $derived([...new Set([...(queryState.data ?? []).flatMap((note) => note.tags), ...selectedTags])].sort((a, b) => a.localeCompare(b)));
    const tagOptions = $derived.by(() => {
        const tags = [...new Set((queryState.data ?? []).flatMap((note) => note.tags))].sort((a, b) => a.localeCompare(b));
        // 当前标签暂时消失时保留选项，避免后台刷新悄悄清掉用户的筛选。
        if (tagFilter.startsWith("tag:") && !tags.includes(tagFilter.slice(4))) tags.push(tagFilter.slice(4));
        return [{ value: "", label: t("manager.tagsAll") }, { value: "untagged", label: t("manager.untagged") },
            ...tags.map((tag) => ({ value: `tag:${tag}`, label: `#${tag}` }))];
    });
    function resetFilters() {
        search = ""; scope = "active"; tagFilter = ""; selectedTags = []; starred = false; untagged = false; tagMode = "or"; selected = 0; page = 1;
        selectedColors = [...STICKY_COLORS];
    }
    function selectTags(values: string[]) { selectedTags = values; if (values.length) untagged = false; selected = 0; page = 1; }
    function selectUntagged(value: boolean) { untagged = value; if (value) selectedTags = []; selected = 0; page = 1; }
    function toggleTag(tag: string) {
        selectTags(selectedTags.includes(tag) ? selectedTags.filter((item) => item !== tag) : [...selectedTags, tag]);
    }
    function toggleSelected(id: string, checked = !selectedIds.includes(id)) {
        selectedIds = checked ? [...new Set([...selectedIds, id])] : selectedIds.filter((item) => item !== id);
    }
    function selectAll(checked: boolean) {
        const current = new Set(pageNotes.map((note) => note.id));
        selectedIds = checked ? [...new Set([...selectedIds, ...current])] : selectedIds.filter((id) => !current.has(id));
    }
    function exitSelection() { selectionMode = false; selectedIds = []; }
    function cardItems(note: StickyNote, colors: ControlMenuItem[]): ControlMenuItem[] {
        return noteMenuItems(note, {
            desktop: sticky.windows.supported, mobile: sticky.windows.mobile, colors,
            opening: pendingOpen.has(note.id), updating: pendingCardUpdates.has(note.id),
            document: (event) => openLibraryDocument(note, event), locate: (kind) => openFloating(note.id, kind),
            star: () => toggleStar(note), rename: () => promptNoteTitle(note, (value) => run(() => sticky.service.rename(note.id, value))),
            icon: () => {
                const anchor = grid?.querySelector<HTMLElement>(`[data-note-id="${CSS.escape(note.id)}"]:not([hidden]) .sn-manager-note-icon`);
                if (anchor) editDocumentIcon(anchor, sticky.service, note.id, fail);
            },
            tags: () => editDocumentTags(note), archive: () => run(() => archive(note)),
            detach: () => remove(note, true), remove: () => remove(note),
        });
    }
    const libraryCreateMode = $derived(sticky.windows.mobile ? "document" : sticky.windows.supported && preferredSurface === "desktop" ? "floating" : "in-app");
    let closeTags: (() => void) | undefined;
    onDestroy(() => closeTags?.());
    function editDocumentTags(note: StickyNote) {
        closeTags?.();
        closeTags = openNoteTags(sticky, note.id, () => { closeTags = undefined; });
    }
    function openCompanionDialog(note: StickyNote) {
        closeTags?.();
        const dialog = svelteDialog({ title: t("sticky.companion"), component: CompanionPicker, width: "304px",
            props: { color: note.color, selected: note.companion, onchange: (companion: StickyNote["companion"]) => {
                dialog.close();
                void updateCard(note.id, { companion });
            } }, callback: () => { closeTags = undefined; } });
        closeTags = dialog.close;
    }
    function editBatchTags() {
        closeTags?.();
        const dialog = svelteDialog({ title: t("manager.batchTags"), component: BatchTags, width: "460px",
            props: { ids: [...chosenIds], service: sticky.service, onclose: () => closeTags?.() }, callback: () => { closeTags = undefined; } });
        closeTags = dialog.close;
    }
    async function batchArchive(archived: boolean) {
        const result = await changeArchive([...chosenIds], archived);
        selectedIds = selectedIds.filter((id) => !result.succeeded.includes(id));
        if (result.failed.length) error = t("manager.batchFailed", { success: result.succeeded.length, failed: result.failed.length });
    }
    async function confirmBatchRemoval(deleteDocuments: boolean) {
        const ids = [...chosenIds];
        if (!ids.length) return;
        const groups = deleteDocuments ? await sticky.service.planDocumentRemoval(ids) : undefined;
        const extra = groups?.reduce((count, group) => count + 1 + group.descendants.length - group.selected.length, 0);
        confirmDialog({
            title: t(deleteDocuments ? "sticky.deleteDocument" : "sticky.detach"),
            content: removalMessage(t(deleteDocuments ? "manager.batchDeleteConfirm" : "manager.batchDetachConfirm", { count: ids.length }), extra),
            confirm: () => run(async () => {
                const result = groups ? await sticky.service.removeDocumentGroups(groups) : await sticky.service.batchDetach(ids);
                if ("removed" in result) for (const id of result.removed) sticky.windows.close(id);
                removeFromArchiveNotice(result.succeeded);
                selectedIds = selectedIds.filter((id) => !result.succeeded.includes(id));
                if (result.failed.length) error = t("manager.batchFailed", { success: result.succeeded.length, failed: result.failed.length });
            }),
        });
    }
    async function changeArchive(ids: readonly string[], archived: boolean) {
        const result = await sticky.service.batchArchive(ids, archived);
        if (archived && result.changed.length) {
            showArchiveNotice(result.changed);
            for (const id of result.changed) sticky.windows.close(id);
        } else if (!archived) removeFromArchiveNotice(result.succeeded);
        return result;
    }
    function showArchiveNotice(ids: string[]) {
        archiveNotice = ids.length
            ? { ids, message: t(ids.length === 1 ? "manager.archivedOne" : "manager.archivedNotice", { count: ids.length }) }
            : undefined;
    }
    function removeFromArchiveNotice(ids: readonly string[]) {
        if (!archiveNotice?.ids.length || !ids.length) return;
        const removed = new Set(ids);
        const remaining = archiveNotice.ids.filter((id) => !removed.has(id));
        if (remaining.length !== archiveNotice.ids.length) showArchiveNotice(remaining);
    }
    async function undoArchive() {
        if (!archiveNotice?.ids.length) return;
        const result = await sticky.service.batchArchive(archiveNotice.ids, false);
        archiveNotice = {
            ids: result.failed.map(({ id }) => id),
            message: result.failed.length
                ? t("manager.archiveUndoFailed", { success: result.succeeded.length, failed: result.failed.length })
                : t("manager.archiveUndone"),
        };
    }
    $effect(() => {
        const source = querySource;
        return untrack(() => ctx.resources.watch(source, { itemId: "", values: {}, limit: 0 }, (next) => {
            // 刷新期间保留已有行和滚动容器，查询状态只控制覆盖指示。
            queryState = next.data === undefined ? { ...next, data: queryState.data } : next;
        }));
    });

    // Retain focus when sorting or refreshing a keyed library card.
    function restoreCardFocus(original: HTMLElement, card: HTMLElement) {
        if (document.activeElement !== document.body && document.activeElement !== original) return;
        if (card.isConnected && !card.hidden && original.isConnected && !original.closest("[hidden]") && !original.matches(":disabled")) {
            if (document.activeElement !== original) original.focus({ preventScroll: true });
            return;
        }
        const title = card.isConnected && !card.hidden ? card.querySelector<HTMLElement>(".sn-sticky-list__open:not(:disabled)") : null;
        (title ?? grid?.closest(".sn-sticky-list")?.querySelector<HTMLElement>('input[role="combobox"]'))?.focus({ preventScroll: true });
    }
    $effect.pre(() => {
        if (chooser || !grid) return;
        library;
        const focused = document.activeElement;
        if (!(focused instanceof HTMLElement)) return;
        const card = focused.closest<HTMLElement>("article[data-note-id]");
        const id = card?.dataset.noteId;
        if (!card || !id || !grid.contains(card)) return;
        void tick().then(() => restoreCardFocus(focused, card));
    });

    async function run(action: () => Promise<void> | void) {
        if (busy) return;
        busy = true; error = "";
        try { await action(); } catch (e) { error = readThrownMessage(e, t("sticky.failed")); }
        finally { busy = false; }
    }
    function fail(errorValue: unknown) { error = readThrownMessage(errorValue, t("sticky.failed")); }
    function toggleStar(note: StickyNote) { void updateCard(note.id, { managerPinned: !note.managerPinned }); }
    async function updateCard(id: string, patch: Partial<Pick<StickyNote, "color" | "companion" | "managerPinned">>) {
        if (busy || pendingCardUpdates.has(id)) return;
        pendingCardUpdates.add(id);
        error = "";
        try { await sticky.service.update(id, patch); } catch (e) { fail(e); }
        finally { pendingCardUpdates.delete(id); }
    }
    async function openFloating(id: string, surface: StickySurfaceKind) {
        if (pendingOpen.has(id)) return;
        const focused = document.activeElement;
        const card = focused instanceof HTMLElement ? focused.closest<HTMLElement>("article[data-note-id]") : null;
        pendingOpen.add(id);
        error = "";
        try { await sticky.windows.locate(id, surface); } catch (e) { fail(e); }
        finally {
            pendingOpen.delete(id);
            if (card && focused instanceof HTMLElement && card.dataset.noteId === id) {
                await tick();
                restoreCardFocus(focused, card);
            }
        }
    }
    function titleHint(note: StickyNote) {
        if (sticky.windows.mobile) return tooltipText(note.title);
        const hint = note.archived ? documentClickHint() : stickyHint;
        return tooltipText(`${note.title} · ${hint}`);
    }
    function openLibraryDocument(note: StickyNote, event: MouseEvent) {
        return run(() => sticky.windows.openDocument(note.id, event));
    }
    function openTitle(note: StickyNote, event: MouseEvent) {
        if (selectionMode) toggleSelected(note.id);
        else if (sticky.windows.mobile || note.archived) void openLibraryDocument(note, event);
        else void openFloating(note.id, stickySurfaceForClick(sticky.windows.supported, event));
    }
    async function open(note: StickyNote, mode: StickyOpenMode = defaultMode, event?: MouseEvent) {
        if (note.archived && mode !== "document") return;
        if (mode === "document") {
            if (chooser) await sticky.windows.openInApp(note.id, event);
            else await sticky.windows.openDocument(note.id, event);
        }
        else if (mode === "in-app") await sticky.windows.openPanel(note.id);
        else await sticky.windows.open(note.id);
        if (chooser && !sticky.windows.mobile) onClose?.();
    }
    async function archive(note: StickyNote) {
        const { failed } = await changeArchive([note.id], !note.archived);
        if (failed.length) throw failed[0].error;
    }
    function remove(note: StickyNote, detach = false) {
        void run(async () => {
            const descendants = detach ? undefined : await sticky.service.descendantCount(note.id);
            confirmNoteRemoval(sticky, note, descendants, run, () => {
                removeFromArchiveNotice([note.id]);
                selectedIds = selectedIds.filter((id) => id !== note.id);
            });
        });
    }
    function keyboard(event: KeyboardEvent) {
        if (event.isComposing || event.keyCode === 229) return;
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault(); selected = Math.max(0, Math.min(notes.length - 1, selectedIndex + (event.key === "ArrowDown" ? 1 : -1)));
        } else if (event.key === "Enter" && notes[selectedIndex]) {
            event.preventDefault(); void run(() => open(notes[selectedIndex]));
        } else if (event.key === "Escape" && chooser) { event.preventDefault(); onClose?.(); }
    }
    function focusSearch(element: HTMLDivElement) { if (chooser && !sticky.windows.mobile) element.querySelector("input")?.focus(); }
    const options = $derived(["active", "archived", "all"].map((value) => ({ value, label: t(`sticky.scope.${value}`) })));
    const colorOptions = $derived(STICKY_COLORS.map((value) => ({ value, label: t(`sticky.color.${value}`), swatch: value })));
    const colorSummary = $derived.by(() => {
        if (!colorsFiltered) return t("manager.colorsAll");
        if (!selectedColors.length) return t("manager.colorsNone");
        if (selectedColors.length === 1) return t(`sticky.color.${selectedColors[0]}`);
        return t("manager.colorsSelected", { count: selectedColors.length });
    });
    const sortOptions = $derived(STICKY_SORTS.map((value) => ({ value, label: t(`manager.sort.${value}`) })));
</script>

{#snippet archiveStatus()}
    {#if archiveNotice}
        <div class="sn-manager-archive-status">
            <span role="status">{archiveNotice.message}</span>
            {#if archiveNotice.ids.length}
                <button type="button" class="sn-manager-action sn-manager-archive-undo" disabled={busy}
                    onclick={() => run(undoArchive)}>{t("manager.undoArchive")}</button>
            {/if}
            <button type="button" class="sn-manager-action sn-manager-icon" disabled={busy} aria-label={t("common.close")}
                onclick={() => { archiveNotice = undefined; }}><svg aria-hidden="true"><use href="#iconClose" /></svg></button>
        </div>
    {/if}
{/snippet}

{#if chooser}
<div class="sn-sticky-list" data-chooser="true" data-searching={Boolean(search.trim())}>
    <div class="sn-sticky-list__tools">
        <button class="b3-button b3-button--outline ariaLabel" data-position="south" data-tooltip-encoding="none" {@attach createButtonHint(defaultMode, sticky.createShortcut)} disabled={busy} onclick={() => run(() => sticky.create(defaultMode))}>{t(sticky.windows.mobile ? "manager.create" : defaultMode === "floating" ? "sticky.createFloating" : "sticky.createInApp")}</button>
        {#if sticky.windows.supported}<button class="b3-button b3-button--text ariaLabel" data-position="south" data-tooltip-encoding="none" {@attach createButtonHint(defaultMode === "floating" ? "in-app" : "floating", sticky.createShortcut)} disabled={busy} onclick={() => run(() => sticky.create(defaultMode === "floating" ? "in-app" : "floating"))}>{t(defaultMode === "floating" ? "sticky.createInApp" : "sticky.createFloating")}</button>{/if}
    </div>
    <div class="sn-sticky-list__search" {@attach focusSearch}>
        <TextField type="search" value={search} ariaLabel={t("sticky.search")} placeholder={t("manager.search")} oninput={(value) => { search = value; selected = 0; page = 1; }} onkeydown={keyboard} />
        <SelectField value={scope} {options} block={false} ariaLabel={t("sticky.scope")} onchange={(value) => { scope = value; selected = 0; page = 1; }} />
        <SelectField value={tagFilter} options={tagOptions} block={false} ariaLabel={t("manager.tagsFilter")} onchange={(value) => { tagFilter = value; selected = 0; page = 1; }} />
    </div>
    {@render archiveStatus()}
    <div class="sn-sticky-list__content" aria-busy={queryState.refreshing}>
        <QueryStatus loading={queryState.status === "loading" && !queryState.data?.length} refreshing={queryState.refreshing || (queryState.status === "loading" && Boolean(queryState.data?.length))} stale={queryState.stale} error={error || (queryState.error ? readThrownMessage(queryState.error, t("sticky.failed")) : "")} empty={notes.length === 0} {filtered} onClear={resetFilters} onRetry={() => sticky.service.invalidate()} />
        <div class="sn-sticky-list__rows">
            {#each notes as note, index (note.id)}
                <article class="sn-sticky-list__row" data-color={note.color} data-note-id={note.id} data-archived={note.archived} data-selected={index === selectedIndex}>
                    <button class="sn-sticky-list__open ariaLabel" data-position="south" data-tooltip-encoding="none" aria-label={titleHint(note)}
                        disabled={busy || (note.archived && !sticky.windows.mobile)} onclick={(event) => run(() => open(note, sticky.windows.mobile ? "document" : stickySurfaceForClick(sticky.windows.supported, event) === "desktop" ? "floating" : "in-app"))}>
                        <span class="sn-sticky-list__chooser-title">
                            <span class="sn-sticky-list__chooser-icon" aria-hidden="true"><StickyDocumentIcon value={note.icon} /></span>
                            <strong><HighlightedText text={note.title} {search} /></strong>
                        </span>
                        <span class="sn-manager-preview" data-empty={!note.summary}><HighlightedText text={note.summary ? searchExcerpt(note.summary, search, 180) : t("manager.noContent")} {search} /></span>
                        <small>{note.hpath}</small>
                    </button>
                    <div class="sn-manager-tags" aria-label={t("manager.tagsFilter")}>{#each note.tags as tag (tag)}<button class="sn-manager-tag ariaLabel" data-position="north" data-tooltip-encoding="none" aria-label={tooltipText(tag)} aria-pressed={tagFilter === `tag:${tag}`} onclick={() => { tagFilter = tagFilter === `tag:${tag}` ? "" : `tag:${tag}`; selected = 0; page = 1; }}><HighlightedText text={`#${tag}#`} {search} /></button>{:else}<span class="sn-manager-untagged">{t("manager.untagged")}</span>{/each}</div>
                    <div class="sn-sticky-list__actions">
                        {#if sticky.windows.supported && !note.archived}<button class="sn-manager-action" disabled={busy} onclick={() => run(() => open(note, defaultMode === "floating" ? "in-app" : "floating"))}>{t(defaultMode === "floating" ? "sticky.openPanel" : "sticky.openFloating")}</button>{/if}
                        {#if !sticky.windows.mobile}<button class="sn-manager-action ariaLabel" data-position="north" data-tooltip-encoding="none" aria-label={documentClickHint()} disabled={busy} onclick={(event) => run(() => open(note, "document", event))}>{t("sticky.openInApp")}</button>{/if}<span class="sn-manager-spacer"></span><button class="sn-manager-action" disabled={busy} onclick={() => run(() => archive(note))}>{t(note.archived ? "sticky.unarchive" : "sticky.archive")}</button><button class="sn-manager-action sn-manager-action--danger" disabled={busy} onclick={() => remove(note)}>{t("sticky.delete")}</button>
                    </div>
                </article>
            {/each}
        </div>
    </div>
</div>
{:else}
{#snippet pagination(compact: boolean)}
    {#if pageCount > 1}
        <nav class="sn-manager-pagination" class:sn-manager-pagination--top={compact} aria-label={t(compact ? "manager.paginationTop" : "manager.pagination")}>
            <button type="button" class="sn-manager-action" aria-label={t("manager.previousPage")} disabled={currentPage === 1} onclick={() => turnPage(currentPage - 1)}>
                {#if compact}<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m10 3-5 5 5 5"/></svg>{:else}{t("manager.previousPage")}{/if}
            </button>
            <span aria-live={compact ? "off" : "polite"}>{compact ? `${currentPage} / ${pageCount}` : t("manager.pageNumber", { page: currentPage, total: pageCount })}</span>
            <button type="button" class="sn-manager-action" aria-label={t("manager.nextPage")} disabled={currentPage === pageCount} onclick={() => turnPage(currentPage + 1)}>
                {#if compact}<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5"/></svg>{:else}{t("manager.nextPage")}{/if}
            </button>
        </nav>
    {/if}
{/snippet}
{#snippet libraryContent(windowManagerButton: Snippet | undefined, windowManagerOpen: boolean)}
<div class="sn-sticky-list" data-chooser="false" data-searching={Boolean(search.trim())} data-selecting={selectionMode} inert={windowManagerOpen}>
    <header class="sn-manager-heading">
        <div class="sn-manager-heading-title">
            <h2>{t("manager.library")}</h2>
            <span class="sn-manager-library-count">{t("manager.results", { count: documents.length })}</span>
            <button type="button" class="sn-manager-action sn-manager-icon sn-manager-settings-button ariaLabel" data-position="south" data-tooltip-encoding="none" aria-label={t("sticky.settings")} onclick={() => ctx.openSettings("sticky")}>
                <svg aria-hidden="true"><use href="#iconSettings" /></svg>
            </button>
        </div>
        <div class="sn-manager-heading-actions">
            <div class="sn-manager-note-actions">
                <button type="button" class="sn-manager-header-button sn-manager-select" aria-pressed={selectionMode} disabled={busy} onclick={() => { if (selectionMode) exitSelection(); else selectionMode = true; }}>{t(selectionMode ? "manager.exitSelection" : "manager.select")}</button>
                <button type="button" class="b3-button sn-manager-create ariaLabel" data-position="south" data-tooltip-encoding="none"
                    {@attach createButtonHint(libraryCreateMode, sticky.createShortcut)} disabled={busy} onclick={() => run(() => sticky.create(libraryCreateMode))}>
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>{t("manager.create")}
                </button>
            </div>
            <div class="sn-manager-window-actions">
                {#if sticky.windows.mobile}
                    <button class="sn-manager-action" onclick={() => run(() => sticky.windows.picker())}>{t("stickyPicker")}</button>
                {:else}
                    <StickyGroupsMenu {sticky} />
                    {@render windowManagerButton?.()}
                {/if}
            </div>
        </div>
    </header>
    <div class="sn-manager-search-row">
        <TagSearch value={search} oninput={(value) => { search = value; selected = 0; page = 1; }} {tags} selected={selectedTags}
            onselect={selectTags} {untagged} onuntagged={selectUntagged} mode={tagMode} onmodechange={(value) => { tagMode = value; selected = 0; page = 1; }}>
            {#snippet searchAction()}
                <button type="button" class="sn-manager-filter-control sn-manager-refresh ariaLabel" data-position="south" data-tooltip-encoding="none"
                    aria-label={t("manager.refresh")} disabled={queryState.status === "loading" || queryState.refreshing}
                    onclick={() => sticky.service.invalidate(false)}>
                    <svg aria-hidden="true"><use href="#iconRefresh" /></svg>
                </button>
            {/snippet}
            {#snippet controls(tagControl: Snippet)}
                <button type="button" class="sn-manager-filter-control" aria-pressed={starred} data-active={starred}
                    onclick={() => { starred = !starred; selected = 0; page = 1; }}>
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.2l-5.6 3 1.1-6.2L3 9.6l6.2-.9z" /></svg>{t("manager.starred")}
                </button>
                {@render tagControl()}
                <MultiSelectField value={selectedColors} options={colorOptions} label={colorSummary} allLabel={t("manager.colorsAll")}
                    block={false} ariaLabel={t("manager.colorFilter")} title={t("manager.colorFilter")} active={colorsFiltered}
                    className="sn-manager-filter-control" onchange={(value) => { selectedColors = value; selected = 0; page = 1; }} />
                <SelectField {options} value={scope} block={false} ariaLabel={t("sticky.scope")} title={t("sticky.scope")} className="sn-manager-filter-control"
                    onchange={(value) => { scope = value; selected = 0; page = 1; }} />
                <SelectField value={sort} options={sortOptions} block={false} ariaLabel={t("manager.sort")} title={t("manager.sort")} className="sn-manager-filter-control"
                    onchange={(value) => { sort = value; selected = 0; page = 1; }} />
                {@render pagination(true)}
            {/snippet}
        </TagSearch>
    </div>
    {#if filtered}
        <div class="sn-manager-active-filters">
            <button type="button" class="sn-manager-action" onclick={resetFilters}>{t("manager.clearAll")}</button>
            <span class="sn-manager-results" role="status">{t("manager.results", { count: notes.length })}</span>
        </div>
    {/if}
    {#if selectionMode}<div class="sn-manager-batch" aria-label={t("manager.select")}>
        <Checkbox label={t("manager.selectAll")} checked={allSelected} disabled={busy || !notes.length} onchange={selectAll} />
        <span class="sn-manager-batch-count" role="status">{t("manager.selectedCount", { count: chosenIds.length })}</span>
        <button class="sn-manager-action" disabled={busy || !chosenIds.length} onclick={() => run(() => batchArchive(true))}>{t("manager.batchArchive")}</button>
        <button class="sn-manager-action" disabled={busy || !chosenIds.length} onclick={() => run(() => batchArchive(false))}>{t("manager.batchUnarchive")}</button>
        <button class="sn-manager-action" disabled={busy || !chosenIds.length} onclick={editBatchTags}>{t("manager.batchTags")}</button>
        <button class="sn-manager-action" disabled={busy || !chosenIds.length} onclick={() => run(() => confirmBatchRemoval(false))}>{t("sticky.detach")}</button>
        <button class="sn-manager-action sn-manager-action--danger" disabled={busy || !chosenIds.length} onclick={() => run(() => confirmBatchRemoval(true))}>{t("sticky.deleteDocument")}</button>
    </div>{/if}
    {@render archiveStatus()}
    <div class="sn-sticky-list__content">
        <QueryStatus loading={queryState.status === "loading" && !queryState.data} stale={queryState.stale}
            error={error || readThrownMessage(queryState.error ?? pageState?.error, queryState.error || pageState?.error ? t("sticky.failed") : "")}
            empty={notes.length === 0} {filtered} onClear={resetFilters} onRetry={() => sticky.service.invalidate()} />
        <div class="sn-sticky-list__rows sn-manager-library" bind:this={grid}>
            {#each pageNotes as note (note.id)}
                {@const summary = fullText ? note.summary : summaries.get(note.id) ?? note.summary}
                {@const stamp = note.created || note.id.split("-")[0]}
                {@const created = formatStickyTime(stamp)}
                {@const updated = formatStickyTime(note.updated)}
                {@const actions = {} as { menu?: ReturnType<typeof MenuButton> }}
                <article class="sn-sticky-list__row sn-manager-card sn-sticky-paper" data-color={note.color} data-note-id={note.id}
                    data-archived={note.archived} data-selected={selectionMode && chosenIds.includes(note.id)}
                    oncontextmenu={(event) => actions.menu?.openContextMenu(event)}>
                    <header class="sn-manager-card-heading">
                        {#if selectionMode}
                            <Checkbox className="sn-manager-card-select" label={t("manager.selectionLabel", { title: note.title })} checked={chosenIds.includes(note.id)} disabled={busy} onchange={(checked) => toggleSelected(note.id, checked)} />
                        {/if}
                        <button type="button" class="sn-sticky-list__open ariaLabel" data-position="south" data-tooltip-encoding="none"
                            aria-label={selectionMode ? tooltipText(t("manager.selectionLabel", { title: note.title })) : titleHint(note)}
                            disabled={busy || (!selectionMode && pendingOpen.has(note.id))} onclick={(event) => openTitle(note, event)}>
                            <span class="sn-manager-note-icon" aria-hidden="true"><StickyDocumentIcon value={note.icon} /></span>
                            <strong><HighlightedText text={note.title} {search} /></strong>
                        </button>
                    </header>
                    {#if note.companion || summary.trim()}
                        <div class="sn-manager-card-body">
                            {#if note.companion}
                                <img class="sn-card-companion" src={companionPortrait(note.companion)} alt={t(`sticky.companion.${note.companion}`)} draggable="false" />
                            {/if}
                            {#if summary.trim()}<div class="sn-manager-preview"><HighlightedText text={searchExcerpt(summary, search, 180)} {search} /></div>{/if}
                        </div>
                    {/if}
                    <footer class="sn-manager-card-footer">
                        {#if note.tags.length}
                            <div class="sn-manager-tags" aria-label={t("manager.tagsFilter")}>
                                {#each note.tags as tag (tag)}<button type="button" class="sn-manager-tag ariaLabel" data-position="north" data-tooltip-encoding="none" aria-label={tooltipText(tag)} aria-pressed={selectedTags.includes(tag)} onclick={() => toggleTag(tag)}><StickyTagIcon {tag} store={sticky.tagIcons} /><HighlightedText text={`#${tag.slice(tag.lastIndexOf("/") + 1) || tag}#`} {search} /></button>{/each}
                            </div>
                        {/if}
                        {#if !selectionMode}
                            {@const colors = noteColorItems(note, pendingCardUpdates.has(note.id), (color) => updateCard(note.id, { color }))}
                            <div class="sn-manager-card-actions">
                                <button type="button" class="sn-manager-action sn-manager-icon sn-manager-star ariaLabel" data-position="north" data-tooltip-encoding="none" aria-label={t(note.managerPinned ? "manager.unstar" : "manager.star")} aria-pressed={Boolean(note.managerPinned)} disabled={busy}
                                    aria-disabled={pendingCardUpdates.has(note.id)} onclick={() => toggleStar(note)}>
                                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-2.9-5.6 2.9 1.1-6.2L3 9.6l6.2-.9z" /></svg>
                                </button>
                                <span class="sn-manager-color"><MenuButton label={t("sticky.color")} disabled={busy} items={colors} /></span>
                                <CardCompanionButton {note} disabled={busy || pendingCardUpdates.has(note.id)}
                                    onchange={(companion) => updateCard(note.id, { companion })} openDialog={() => openCompanionDialog(note)} />
                                <MenuButton bind:this={() => actions.menu, (menu) => actions.menu = menu} label={t("manager.more")} disabled={busy} items={cardItems(note, colors)} />
                                {#if !note.archived && !sticky.windows.mobile}
                                    <button type="button" class="sn-manager-header-button sn-manager-sticky-button ariaLabel" data-position="north" data-tooltip-encoding="none"
                                        aria-label={documentClickHint()} disabled={busy} onclick={(event) => openLibraryDocument(note, event)}>
                                        <svg aria-hidden="true"><use href="#iconFile" /></svg><span>{t("sticky.noteMenu.open")}</span>
                                    </button>
                                {/if}
                            </div>
                        {/if}
                        <div class="sn-manager-card-meta">
                            {#if note.hpath}
                                <div class="sn-manager-path ariaLabel" data-position="north" data-tooltip-encoding="none" aria-label={tooltipText(note.hpath)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 19V6a2 2 0 0 1 2-2h4l2 3h8a2 2 0 0 1 2 2v10z" /></svg><span>{note.hpath}</span></div>
                            {/if}
                            <div class="sn-manager-card-dates">
                                {#if created}<span>{t("manager.created")} <time class="ariaLabel" data-position="north" data-tooltip-encoding="none" aria-label={formatStickyTime(stamp, null)}>{created}</time></span>{/if}
                                {#if updated}<span>{t("manager.updated")} <time class="ariaLabel" data-position="north" data-tooltip-encoding="none" aria-label={formatStickyTime(note.updated, null)}>{updated}</time></span>{/if}
                            </div>
                        </div>
                    </footer>
                </article>
            {/each}
        </div>
    </div>
    {@render pagination(false)}
</div>
{/snippet}
{#if sticky.windows.mobile}
    {@render libraryContent(undefined, false)}
{:else}
    <StickyWindowDrawer {ctx} notes={drawerNotes} onExpanded={(ids) => { expandedIds = ids; }} onError={fail} children={libraryContent} />
{/if}
{/if}

