<script lang="ts">
    import { createSubscriber } from "svelte/reactivity";
    import { createButtonHint } from "@/sticky/create-shortcut";
    import type { StickyContext } from "@/sticky/context";
    import { t } from "@/i18n";
    import type { StickySurfaceKind } from "@/sticky/management";
    import type { StickyTagIcons } from "@/sticky/tag-icons";
    import MenuButton from "@/ui/MenuButton.svelte";
    import QueryStatus from "@/ui/QueryStatus.svelte";
    import TextField from "@/ui/TextField.svelte";
    import type { ControlMenuItem } from "@/ui/menu";
    import HomeNoteCard from "./HomeNoteCard.svelte";
    import { HOME_CARD_SCOPES, HOME_CARD_STATES, type StickyHomeCardModel } from "./home-card-model";

    let { model, tagIcons, createShortcut }: { model: StickyHomeCardModel; createShortcut?: StickyContext["createShortcut"]; tagIcons?: StickyTagIcons } = $props();

    let filterButton: ReturnType<typeof MenuButton> | undefined;
    let moreButton: ReturnType<typeof MenuButton> | undefined;
    let activeMenu: ReturnType<typeof MenuButton> | undefined;

    function activateMenu(menu: ReturnType<typeof MenuButton> | undefined) {
        if (activeMenu !== menu) activeMenu?.close();
        activeMenu = menu;
    }

    export function closeMenus() {
        activeMenu?.close();
        activeMenu = undefined;
    }

    const subscribe = $derived.by(() => {
        const current = model;
        return createSubscriber((update) => current.subscribe(update));
    });
    const card = $derived.by(() => {
        subscribe();
        return model.getState();
    });
    const filtered = $derived(Boolean(card.search.trim()) || card.starred || card.scope !== "active" || card.state !== "all");
    const filterSummary = $derived([
        card.starred && t("homeProvider.starredOnly"),
        card.scope !== "active" && t(`sticky.scope.${card.scope}`),
        card.state !== "all" && t(`manager.filter.${card.state}`),
        card.desktop && t(`manager.view.${card.view}`),
    ].filter(Boolean).join(" · "));
    const views: StickySurfaceKind[] = ["in-app", "desktop"];
    const filterMenu = $derived<ControlMenuItem[]>([
        { label: t("homeProvider.starredOnly"), checked: card.starred, select: () => model.change("starred", !card.starred) },
        { label: t("sticky.scope"), children: HOME_CARD_SCOPES.map((scope) => ({
            label: t(`sticky.scope.${scope}`), checked: card.scope === scope, select: () => model.change("scope", scope),
        })) },
        ...(!card.mobile ? [{ label: t("manager.statusFilter"), children: HOME_CARD_STATES.filter((state) => state !== "pinned" || card.desktop).map((state) => ({
            label: t(`manager.filter.${state}`), checked: card.state === state, select: () => model.change("state", state),
        })) }] : []),
        ...(card.desktop ? [{ label: t("homeProvider.view"), children: views.map((view) => ({
            label: t(`manager.view.${view}`), checked: card.view === view, select: () => model.change("view", view),
        })) }] : []),
        { label: t("common.clearFilter"), disabled: !filtered, select: () => model.clearFilters() },
    ]);
    const moreMenu = $derived<ControlMenuItem[]>([
        { label: t("homeProvider.manager"), select: () => { void model.action("manager"); } },
        { label: t("homeProvider.showSummary"), checked: card.showSummary, select: () => model.change("showSummary", !card.showSummary) },
        { label: t("sticky.settings"), select: () => { void model.action("settings"); } },
    ]);

    function navigateNotes(event: KeyboardEvent) {
        if (event.isComposing || event.keyCode === 229 || card.blocked || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
        const title = event.currentTarget;
        if (!(title instanceof HTMLButtonElement)) return;
        const list = title.closest<HTMLElement>(".sn-home-card__rows");
        if (!list) return;

        const titles = [...list.querySelectorAll<HTMLButtonElement>(".sn-home-card__note")];
        const current = titles.indexOf(title);
        const next = event.key === "Home" ? 0 : event.key === "End" ? titles.length - 1
            : Math.max(0, Math.min(titles.length - 1, current + (event.key === "ArrowDown" ? 1 : -1)));
        const target = titles[next];
        if (!target) return;

        event.preventDefault();
        target.focus({ preventScroll: true });
        const viewport = list.getBoundingClientRect();
        const row = target.getBoundingClientRect();
        if (row.top < viewport.top) list.scrollTop -= viewport.top - row.top;
        else if (row.bottom > viewport.bottom) list.scrollTop += row.bottom - viewport.bottom;
    }
</script>

<div class="sn-home-card" inert={card.blocked} aria-busy={card.loading || card.refreshing}>
    <div class="sn-home-card__toolbar">
        <TextField type="search" value={card.search} ariaLabel={t("manager.search")} placeholder={t("homeProvider.search")}
            disabled={card.blocked} oninput={(value) => model.change("search", value)} />
        <div class="sn-home-card__actions">
            <button type="button" class="sn-home-card__create ariaLabel" data-position="south" data-tooltip-encoding="none"
                {@attach createButtonHint(card.mobile ? "document" : card.view === "desktop" ? "floating" : "in-app", createShortcut)} disabled={card.blocked || card.busy}
                onclick={() => { void model.action("create"); }}>
                <svg aria-hidden="true"><use href="#iconAdd" /></svg>
                <span>{t("manager.create")}</span>
            </button>
            <button type="button" class="sn-menu-button sn-menu-button--icon ariaLabel" data-position="south" data-tooltip-encoding="none"
                aria-label={t("homeProvider.refresh")} disabled={card.blocked || card.loading || card.refreshing}
                onclick={() => model.refresh("retry")}>
                <svg aria-hidden="true"><use href="#iconRefresh" /></svg>
            </button>
            <span class="sn-home-card__filter" data-filtered={filtered}>
                <MenuButton bind:this={filterButton} label={t("manager.filterTitle")} icon="iconFilter" items={filterMenu}
                    disabled={card.blocked} onopen={() => activateMenu(filterButton)} />
            </span>
            <MenuButton bind:this={moreButton} label={t("homeProvider.more")} items={moreMenu}
                disabled={card.blocked || card.busy} onopen={() => activateMenu(moreButton)} />
        </div>
    </div>
    {#if filterSummary}<div class="sn-home-card__filters" title={filterSummary}>{filterSummary}</div>{/if}
    <div class="sn-home-card__content">
        <QueryStatus loading={card.loading} refreshing={card.refreshing} stale={card.stale} error={card.error}
            empty={!card.rows.length} {filtered} onClear={() => model.clearFilters()} onRetry={() => model.refresh("retry")} />
        <div class="sn-home-card__rows">
            {#each card.rows as note (note.id)}
                <HomeNoteCard {model} {note} surfaces={card.surfaces[note.id]} view={card.view} search={card.search}
                    busy={card.busy} blocked={card.blocked} showSummary={card.showSummary} desktop={card.desktop} mobile={card.mobile}
                    {tagIcons} onMenuOpen={activateMenu} onTitleKeydown={navigateNotes} />
            {/each}
        </div>
    </div>
</div>

<style>
    .sn-home-card {
        container-type: inline-size;
        display: flex;
        flex-direction: column;
        gap: 6px;
        box-sizing: border-box;
        width: 100%;
        height: 100%;
        min-width: 0;
        min-height: 0;
        padding: 8px;
        overflow: auto;
        overscroll-behavior: contain;
        color: var(--b3-theme-on-background);
    }
    .sn-home-card__toolbar {
        display: flex;
        flex: none;
        flex-wrap: wrap;
        align-items: center;
        justify-content: flex-end;
        gap: 6px;
    }
    .sn-home-card__toolbar > :global(.sn-input-wrap) {
        flex: 1 1 140px;
        min-width: 0;
    }
    .sn-home-card__toolbar > :global(.sn-input-wrap) > :global(.sn-input) {
        display: block;
        box-sizing: border-box;
        width: 100%;
        min-width: 0;
        min-height: 30px;
        margin: 0;
    }
    .sn-home-card__actions { display: flex; flex: none; align-items: center; gap: 4px; }
    .sn-home-card__filter { display: flex; }
    .sn-home-card__filter[data-filtered="true"] :global(button) {
        color: var(--b3-theme-primary);
        background: color-mix(in srgb, var(--b3-theme-primary) 12%, transparent);
    }
    .sn-home-card__create {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 4px;
        min-height: 30px;
        padding: 0 7px;
        border: 0;
        border-radius: var(--b3-border-radius, 6px);
        background: color-mix(in srgb, var(--b3-theme-primary) 14%, transparent);
        color: var(--b3-theme-primary);
        cursor: pointer;
        font: inherit;
        font-size: 12px;
        white-space: nowrap;
    }
    .sn-home-card__create:hover:not(:disabled) { background: color-mix(in srgb, var(--b3-theme-primary) 21%, transparent); }
    .sn-home-card__create:focus-visible { outline: 2px solid var(--b3-theme-primary); outline-offset: 1px; }
    .sn-home-card__create:disabled { opacity: .55; cursor: default; }
    .sn-home-card__create svg { width: 16px; height: 16px; fill: currentColor; }
    .sn-home-card__create span { display: none; }
    .sn-home-card__filters {
        flex: none;
        overflow: hidden;
        padding-inline: 2px;
        color: var(--b3-theme-on-surface);
        font-size: 11px;
        line-height: 1.4;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
    .sn-home-card__content { position: relative; flex: 1 0 74px; min-height: 74px; }
    .sn-home-card__rows {
        position: absolute;
        inset: 0;
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(min(100%, 240px), 1fr));
        align-content: start;
        gap: 6px;
        overflow: auto;
        overscroll-behavior: contain;
        scrollbar-gutter: stable;
        padding: 1px 3px 2px 1px;
    }
    @container (min-width: 360px) {
        .sn-home-card__create span { display: inline; }
    }
</style>
