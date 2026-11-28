<script lang="ts">
    import { onDestroy } from "svelte";
    import { confirmNoteRemoval, openNoteTags, promptNoteTitle } from "@/sticky/note-dialogs";
    import { noteColorItems, noteMenuItems } from "@/sticky/note-menu";
    import { pickStickyIcon } from "@/sticky/document-icon";
    import { t } from "@/i18n";
    import { documentClickHint, floatingClickHint } from "@/sticky/action-hints";
    import type { StickySurface, StickySurfaceKind } from "@/sticky/management";
    import { formatStickyTime } from "@/sticky/metadata";
    import type { StickyNote } from "@/sticky/model";
    import StickyDocumentIcon from "@/sticky/StickyDocumentIcon.svelte";
    import StickyTagIcon from "@/sticky/StickyTagIcon.svelte";
    import type { StickyTagIcons } from "@/sticky/tag-icons";
    import HighlightedText from "@/ui/HighlightedText.svelte";
    import MenuButton from "@/ui/MenuButton.svelte";
    import type { ControlMenuItem } from "@/ui/menu";
    import { tooltipText } from "@/ui/tooltip";
    import { searchExcerpt } from "@/utils/text-search";
    import type { StickyHomeCardModel } from "./home-card-model";

    let { model, note, surfaces, view, search, busy, blocked, showSummary, desktop, mobile, tagIcons, onMenuOpen, onTitleKeydown }: {
        model: StickyHomeCardModel;
        note: StickyNote;
        surfaces: StickySurface[];
        view: StickySurfaceKind;
        search: string;
        busy: boolean;
        blocked: boolean;
        showSummary: boolean;
        desktop: boolean;
        mobile: boolean;
        tagIcons?: StickyTagIcons;
        onMenuOpen(menu: ReturnType<typeof MenuButton> | undefined): void;
        onTitleKeydown(event: KeyboardEvent): void;
    } = $props();

    let menu = $state<ReturnType<typeof MenuButton>>();
    const surface = $derived(surfaces.find((item) => item.kind === view));
    const openSurfaces = $derived(surfaces.filter((item) => item.state !== "closed"));
    const windowItems = $derived<ControlMenuItem[]>([
        { label: t("manager.show"), disabled: !surface || ["visible", "opening"].includes(surface.state),
            select: () => { void model.action("show", { noteId: note.id }); } },
        { label: t("sticky.dock.collapse"), disabled: surface?.state !== "visible" || surface.dockAvailable === false,
            select: () => { void model.action("dock", { noteId: note.id }); } },
        ...(view === "desktop" ? [pinItem(surface?.pinned ?? false)] : []),
        { label: t("sticky.close"), disabled: !surface || surface.state === "closed",
            select: () => { void model.action("close", { noteId: note.id }); } },
    ]);

    function pinItem(pinned: boolean): ControlMenuItem {
        const action = pinned ? "unpin" : "pin";
        return {
            label: t(`sticky.${action}`),
            disabled: !surface || ["closed", "opening"].includes(surface.state),
            select: () => { void model.action(action, { noteId: note.id }); },
        };
    }

    let iconAnchor: HTMLSpanElement;
    let closeTags: (() => void) | undefined;
    onDestroy(() => closeTags?.());

    const items = $derived(cardItems(note));
    function cardItems(snapshot: StickyNote) {
        const { id } = snapshot;
        const edit = (operation: Parameters<StickyHomeCardModel["editNote"]>[1]) => model.editNote(id, operation);
        const remove = (detach: boolean) => edit(async (current, sticky) => {
            const descendants = detach ? undefined : await sticky.service.descendantCount(id);
            if (!iconAnchor?.isConnected || model.getState().blocked) return;
            confirmNoteRemoval(sticky, current, descendants, (operation) => edit(operation));
        });
        return noteMenuItems(snapshot, {
            desktop, mobile, opening: busy, updating: busy, windowItems,
            colors: noteColorItems(snapshot, busy, (color) => edit((_, sticky) => sticky.service.update(id, { color }))),
            document: (event) => model.action("document", { noteId: id, modifiers: event }),
            locate: (kind) => edit((current, { windows }) => {
                if (!current.archived && !windows.mobile && (kind === "in-app" || windows.supported)) return windows.locate(id, kind);
            }),
            star: () => edit((current, { service }) => {
                if (Boolean(current.managerPinned) === Boolean(snapshot.managerPinned)) return service.update(id, { managerPinned: !snapshot.managerPinned });
            }),
            rename: () => edit((current) => {
                void promptNoteTitle(current, (value) => edit((_, { service }) => service.rename(id, value))).catch((error) => model.reportError(error));
            }),
            icon: () => edit(() => pickStickyIcon(iconAnchor, (value) => edit((_, { service }) => service.setDocumentIcon(id, value)), (error) => model.reportError(error))),
            tags: () => edit((_, sticky) => {
                closeTags?.();
                closeTags = openNoteTags(sticky, id, () => { closeTags = undefined; });
            }),
            archive: () => edit(async (current, sticky) => {
                if (current.archived !== snapshot.archived) return;
                const result = await sticky.service.batchArchive([id], !current.archived);
                if (result.failed.length) throw result.failed[0].error;
                if (!current.archived && result.changed.length) sticky.windows.close(id);
            }),
            detach: () => remove(true), remove: () => remove(false),
        });
    }
</script>

<article class="sn-home-card__row sn-sticky-paper" data-note-id={note.id} data-color={note.color}
    oncontextmenu={(event) => menu?.openContextMenu(event)}>
    <header>
        <button type="button" class="sn-home-card__note ariaLabel" aria-label={tooltipText(mobile ? note.title : `${note.title} · ${documentClickHint()}`)}
            data-position="south" data-tooltip-encoding="none" disabled={blocked} aria-disabled={busy || blocked}
            onkeydown={onTitleKeydown} onclick={(event) => { void model.action("document", { noteId: note.id, modifiers: event }); }}>
            <span bind:this={iconAnchor} class="sn-home-card__icon" aria-hidden="true"><StickyDocumentIcon value={note.icon} /></span>
            <span class="sn-home-card__title"><HighlightedText text={note.title} {search} /></span>
        </button>
        {#if note.managerPinned}
            <svg class="sn-home-card__star" viewBox="0 0 24 24" role="img" aria-label={t("manager.starred")}>
                <path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.2l-5.6 3 1.1-6.2L3 9.6l6.2-.9z" />
            </svg>
        {/if}
        {#if !note.archived && !mobile}
            <button type="button" class="sn-home-card__sticky ariaLabel" aria-label={floatingClickHint(desktop)}
                data-position="south" data-tooltip-encoding="none" disabled={blocked} aria-disabled={busy || blocked}
                onclick={(event) => { void model.action("openSticky", { noteId: note.id, modifiers: event }); }}>
                <svg aria-hidden="true"><use href="#iconOpen" /></svg>
            </button>
        {/if}
        <MenuButton bind:this={menu} label={t("homeProvider.noteActions", { title: note.title })}
            {items} disabled={busy || blocked} onopen={() => onMenuOpen(menu)} />
    </header>
    {#if showSummary && note.summary.trim()}
        <p class="sn-home-card__summary"><HighlightedText text={searchExcerpt(note.summary, search, 100)} {search} /></p>
    {/if}
    {#if note.tags.length}
        <div class="sn-home-card__tags">
            {#each note.tags as tag (tag)}
                <span class="sn-home-card__tag" title={tag}>
                    <StickyTagIcon {tag} store={tagIcons} />
                    <HighlightedText text={`#${tag.split("/").pop() || tag}#`} {search} />
                </span>
            {/each}
        </div>
    {/if}
    <footer>
        <div class="sn-home-card__status">
            {#if note.archived}<span>{t("sticky.scope.archived")}</span>{/if}
            {#each openSurfaces as item (item.kind)}
                {@const label = `${t(`manager.view.${item.kind}`)} ${t(`manager.state.${item.state}`)}`}
                <span title={item.display ? `${label} · ${item.display}` : label} data-state={item.state}>
                    {label}
                    {#if item.pinned}
                        <svg role="img" aria-label={t("sticky.pin")}><use href="#iconPin" /></svg>
                    {/if}
                </span>
            {:else}
                {#if !note.archived && !mobile}<span>{t("manager.state.closed")}</span>{/if}
            {/each}
        </div>
        {#if note.hpath}<span class="sn-home-card__path" title={note.hpath}>{note.hpath}</span>{/if}
        {#if note.updated}
            <span class="sn-home-card__updated">{t("manager.updated")} <time title={formatStickyTime(note.updated, null)}>{formatStickyTime(note.updated)}</time></span>
        {/if}
    </footer>
</article>

<style>
    .sn-home-card__row {
        display: flex;
        flex-direction: column;
        gap: 4px;
        min-width: 0;
        padding: 6px 7px;
        border: 1px solid var(--sticky-paper-border);
        border-radius: 8px;
        color: var(--sticky-paper-ink);
        font-size: 12px;
        line-height: 1.4;
    }
    header { display: flex; align-items: center; gap: 2px; min-width: 0; }
    .sn-home-card__icon { display: grid; place-items: center; flex: none; width: 20px; font-size: 15px; }
    .sn-home-card__icon :global(svg) { width: 14px; height: 14px; fill: currentColor; }
    .sn-home-card__note, .sn-home-card__sticky {
        padding: 3px;
        border: 0;
        border-radius: 4px;
        background: none;
        color: inherit;
        cursor: pointer;
        font: inherit;
    }
    .sn-home-card__note {
        flex: 1 1 auto;
        display: flex;
        align-items: center;
        gap: 5px;
        min-width: 0;
        padding-inline-start: 0;
        font-size: 13px;
        font-weight: 650;
        text-align: start;
    }
    .sn-home-card__title {
        display: -webkit-box;
        min-width: 0;
        overflow: hidden;
        overflow-wrap: anywhere;
        -webkit-box-orient: vertical;
        -webkit-line-clamp: 2;
        line-clamp: 2;
    }
    .sn-home-card__sticky { display: grid; flex: none; place-items: center; width: 28px; min-height: 28px; }
    .sn-home-card__sticky svg, .sn-home-card__star { width: 14px; height: 14px; flex: none; fill: currentColor; }
    .sn-home-card__note:hover:not([aria-disabled="true"]), .sn-home-card__sticky:hover:not([aria-disabled="true"]),
    header :global(.sn-menu-button:hover:not(:disabled)), header :global(.sn-menu-button[aria-expanded="true"]) {
        background: var(--sticky-paper-hover);
        color: var(--sticky-paper-ink);
    }
    header :global(.sn-menu-button) { color: var(--sticky-paper-muted); }
    button:focus-visible { outline: 2px solid var(--b3-theme-primary); outline-offset: -1px; }
    button[aria-disabled="true"] { cursor: default; }
    .sn-home-card__summary {
        display: -webkit-box;
        overflow: hidden;
        overflow-wrap: anywhere;
        margin: 0;
        -webkit-box-orient: vertical;
        -webkit-line-clamp: 1;
        line-clamp: 1;
    }
    .sn-home-card__tags { display: flex; gap: 4px; overflow: hidden; }
    .sn-home-card__tag {
        flex: 0 0 auto;
        box-sizing: border-box;
        max-width: 100%;
        overflow: hidden;
        padding-inline: 4px;
        border: 1px solid var(--sticky-paper-line);
        border-radius: 4px;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
    .sn-home-card__tag :global(svg) { width: 1em; height: 1em; fill: currentColor; vertical-align: text-bottom; }
    footer { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 6px; margin-top: auto; color: var(--sticky-paper-muted); font-size: 11px; }
    .sn-home-card__status { display: flex; flex-wrap: wrap; gap: 3px; min-width: 0; }
    .sn-home-card__status span { display: inline-flex; align-items: center; gap: 3px; }
    .sn-home-card__status [data-state] { padding-inline: 4px; border-radius: 4px; background: var(--sticky-paper-hover); }
    .sn-home-card__status [data-state="visible"] { color: var(--sticky-paper-ink); }
    .sn-home-card__status svg { width: 10px; height: 10px; fill: currentColor; }
    .sn-home-card__path { flex: 1 1 70px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .sn-home-card__updated { flex-basis: 100%; }
</style>
