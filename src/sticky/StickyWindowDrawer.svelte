<script lang="ts">
    import { flushSync, tick, untrack, type Snippet } from "svelte";
    import { createSubscriber, SvelteSet } from "svelte/reactivity";
    import type { PluginContext } from "@/context";
    import { t } from "@/i18n";
    import { tooltipText } from "@/ui/tooltip";
    import { readThrownMessage } from "@/utils/thrown-message";
    import type { StickySurface, StickySurfaceKind } from "./management";
    import { formatStickyTime } from "./metadata";
    import { isArchivedSticky, type StickyNote } from "./model";
    import { companionArt } from "./companion-art";
    import StickyDocumentIcon from "./StickyDocumentIcon.svelte";
    import StickyTagIcon from "./StickyTagIcon.svelte";

    const actions = ["show", "dock", "close"] as const;
    type Action = typeof actions[number];
    const actionIcons: Record<Action, string> = {
        show: "M5 12h14M12 5v14",
        dock: "M5 5v14m4-7h10m-10 0 4-4m-4 4 4 4",
        close: "m6 6 12 12m0-12L6 18",
    };
    let { ctx, notes, onError, onExpanded, children }: {
        ctx: PluginContext;
        notes: readonly StickyNote[];
        onExpanded: (ids: string[]) => void;
        onError: (error: unknown) => void;
        children: Snippet<[Snippet, boolean]>;
    } = $props();
    const uid = $props.id();
    const sticky = $derived(ctx.sticky);
    const windows = $derived(sticky.windows);
    let preferred = $state<StickySurfaceKind>(untrack(() => ctx.settings?.get().managerSurfaceFirst ?? "desktop"));
    let requested = $state<StickySurfaceKind>(untrack(() => preferred));
    const scope = $derived<StickySurfaceKind>(windows.supported ? requested : "in-app");
    const locations = $derived<StickySurfaceKind[]>(!windows.supported ? ["in-app"] : preferred === "in-app" ? ["in-app", "desktop"] : ["desktop", "in-app"]);
    let drawer: HTMLElement;
    let trigger: HTMLButtonElement;
    let drawerBody: HTMLDivElement;
    let open = $state(false);
    let located = $state("");
    let announcement = $state("");
    let error = $state("");
    let batchBusy = $state(false);
    const expanded = new SvelteSet<string>();
    const pending = new SvelteSet<string>();
    const keyFor = (kind: StickySurfaceKind, id: string) => `${kind}:${id}`;
    const subscribe = createSubscriber((notify) => windows.subscribe?.(notify));
    const noteIndex = $derived(new Map(notes.map((note, index) => [note.id, { note, index }])));
    const inventory = $derived.by(() => {
        subscribe();
        const entries = windows.captureGroup?.();
        const ids = entries ? [...new Set(entries.map(({ id }) => id))] : [...noteIndex.keys()];
        const indexOf = (id: string) => noteIndex.get(id)?.index ?? Number.MAX_SAFE_INTEGER;
        ids.sort((a, b) => indexOf(a) - indexOf(b) || a.localeCompare(b));
        const counts: Record<StickySurfaceKind, number> = { desktop: 0, "in-app": 0 };
        const items = ids.flatMap((id) => {
            const note: StickyNote = noteIndex.get(id)?.note ?? windows.windowNote?.(id)
                ?? { id, title: id, summary: "", updated: "", hpath: "", tags: [], isSticky: true, archived: false, color: "theme", fontSize: null };
            if (isArchivedSticky(note)) return [];
            const opened = (windows.surfaces?.(id) ?? []).filter((view) => view.state !== "closed");
            for (const view of opened) counts[view.kind]++;
            return opened.length ? [{ note, views: opened }] : [];
        });
        return { counts, items };
    });
    const rows = $derived(inventory.items.map(({ note, views }) => ({ note, view: views.find((view) => view.kind === scope) })));
    const count = $derived(inventory.counts.desktop + inventory.counts["in-app"]);
    const canShow = (view: StickySurface | undefined) => view?.state === "docked" || view?.state === "minimized";
    function canChange(view: StickySurface | undefined, action: Action) {
        if (!view || view.state === "closed" || view.state === "opening") return false;
        if (action === "show") return canShow(view);
        if (action === "dock") return view.state === "visible" && view.dockAvailable !== false;
        return true;
    }
    const batchTargets = $derived.by(() => {
        const result: Record<Action, string[]> = { show: [], dock: [], close: [] };
        for (const { note, view } of rows) {
            if (pending.has(keyFor(scope, note.id))) continue;
            for (const action of actions) if (canChange(view, action)) result[action].push(note.id);
        }
        return result;
    });

    $effect(() => ctx.settings?.subscribe((settings) => {
        const first = settings.managerSurfaceFirst ?? "desktop";
        if (first !== untrack(() => preferred)) {
            preferred = first;
            requested = first;
            located = "";
        }
    }));
    function chooseLocation(kind: StickySurfaceKind) { requested = kind; located = ""; error = ""; }
    function toggleDrawer() {
        if (open) { closeDrawer(); return; }
        error = "";
        located = "";
        flushSync(() => { open = true; });
        focusScope();
    }
    function closeDrawer(restoreFocus = true) {
        flushSync(() => { open = false; });
        if (restoreFocus) trigger.focus({ preventScroll: true });
    }
    function onEscape(event: KeyboardEvent) {
        if (!open || event.defaultPrevented || event.key !== "Escape" || !(event.target instanceof Node)) return;
        if (event.target === trigger || drawer.contains(event.target)) {
            event.preventDefault();
            closeDrawer();
        }
    }
    function disclosure(key: string) {
        if (expanded.has(key)) expanded.delete(key);
        else expanded.add(key);
        onExpanded([...expanded].map((item) => item.slice(item.indexOf(":") + 1)));
    }
    function updateWindow(id: string, kind: StickySurfaceKind, action: Action) {
        if (action !== "show" && located === keyFor(kind, id)) located = "";
        if (action === "show") return windows.locate(id, kind);
        if (action === "dock") return windows.dockSurface(id, kind);
        return windows.closeSurface(id, kind);
    }
    function focusScope() {
        drawer?.querySelector<HTMLElement>('.sn-manager-location [aria-pressed="true"]')?.focus({ preventScroll: true });
    }
    async function locate(note: StickyNote, kind: StickySurfaceKind) {
        const key = keyFor(kind, note.id);
        if (pending.has(key)) return;
        pending.add(key);
        error = "";
        if (kind === "in-app") closeDrawer(false);
        try {
            await windows.locate(note.id, kind);
            if (kind === scope && open) {
                located = key;
                announcement = t("manager.windowLocated", { title: note.title });
            }
        } catch (e) {
            if (open) error = readThrownMessage(e, t("sticky.failed"));
            else onError(e);
        } finally { pending.delete(key); }
    }
    async function change(id: string, kind: StickySurfaceKind, action: Action, event: MouseEvent) {
        const key = keyFor(kind, id);
        if (pending.has(key)) return;
        const control = event.currentTarget as HTMLButtonElement;
        const visibleRows = [...drawerBody.querySelectorAll<HTMLElement>(".sn-window-row:not([hidden])")];
        const index = visibleRows.findIndex((row) => row.dataset.windowId === id);
        pending.add(key);
        error = "";
        let closed = false;
        try {
            await updateWindow(id, kind, action);
            if (action === "close") { expanded.delete(key); closed = true; }
        } catch (e) { error = readThrownMessage(e, t("sticky.failed")); }
        finally {
            pending.delete(key);
            await tick();
            if (open && scope === kind && [document.body, drawer, control].includes(document.activeElement as HTMLElement)) {
                if (closed) {
                    const next = visibleRows[index + 1] ?? visibleRows[index - 1];
                    const button = next?.querySelector<HTMLElement>(".sn-window-row-title:not(:disabled)");
                    if (button && next.isConnected && !next.hidden) button.focus({ preventScroll: true });
                    else focusScope();
                } else if (control.isConnected && !control.disabled) control.focus({ preventScroll: true });
            }
        }
    }
    async function batch(action: Action, event: MouseEvent) {
        const ids = batchTargets[action];
        if (batchBusy || !ids.length) return;
        const kind = scope;
        const control = event.currentTarget as HTMLButtonElement;
        batchBusy = true;
        error = "";
        for (const id of ids) pending.add(keyFor(kind, id));
        let failures = 0;
        try {
            for (const id of ids) {
                try {
                    if (!canChange(windows.surfaces(id).find((view) => view.kind === kind), action)) continue;
                    await updateWindow(id, kind, action);
                    if (action === "close") expanded.delete(keyFor(kind, id));
                } catch { failures++; }
            }
            if (failures) error = t("manager.windowBatchFailed", { failed: failures });
        } finally {
            for (const id of ids) pending.delete(keyFor(kind, id));
            batchBusy = false;
            await tick();
            if (open && scope === kind && [document.body, drawer, control].includes(document.activeElement as HTMLElement)) {
                if (control.disabled) focusScope();
                else control.focus({ preventScroll: true });
            }
        }
    }
</script>

<svelte:window onkeydown={onEscape} />

{#snippet windowManagerButton()}
    <button type="button" class="sn-manager-header-button sn-window-drawer-trigger" bind:this={trigger} aria-expanded={open} aria-controls={`${uid}-drawer`} onclick={toggleDrawer}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="13" height="12" rx="2" /><path d="M8 20h11a2 2 0 0 0 2-2V9M3 8h13" /></svg>
        {t("manager.windowManager")}<span class="sn-manager-count">{count}</span>
    </button>
{/snippet}

<div class="sn-manager-workspace" data-drawer-open={open}>
    {@render children(windowManagerButton, open)}
    <button type="button" class="sn-window-drawer-scrim" tabindex="-1" inert={!open} aria-label={t("manager.closeWindowManager")} onclick={() => closeDrawer()}></button>
    <aside class="sn-window-drawer" id={`${uid}-drawer`} bind:this={drawer} aria-labelledby={`${uid}-title`} inert={!open}>
        <header class="sn-window-drawer__heading">
            <h2 id={`${uid}-title`}>{t("manager.windowManager")}</h2>
            <button type="button" class="sn-manager-action sn-manager-icon ariaLabel" data-position="south" data-tooltip-encoding="none" aria-label={t("manager.closeWindowManager")} onclick={() => closeDrawer()}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12m0-12L6 18" /></svg>
            </button>
        </header>
        <div class="sn-window-drawer__tools">
            <div class="sn-manager-location" role="group" aria-label={t("manager.location")}>
                {#each locations as kind (kind)}
                    <button type="button" class="sn-manager-location__item" aria-pressed={scope === kind} onclick={() => chooseLocation(kind)}>
                        <svg viewBox="0 0 24 24" aria-hidden="true">{#if kind === "in-app"}<path d="M3 4h18v16H3zM9 4v16" />{:else}<path d="M3 4h18v13H3zM8 21h8m-4-4v4" />{/if}</svg>
                        {t(`manager.view.${kind}`)}<span class="sn-manager-count">{inventory.counts[kind]}</span>
                    </button>
                {/each}
            </div>
            <div class="sn-manager-window-batch" role="group" aria-label={t("manager.windowActions", { location: t(`manager.view.${scope}`) })}>
                {#each actions as action (action)}
                    <button type="button" class="sn-manager-header-button" data-window-action={action} disabled={batchBusy || !batchTargets[action].length} onclick={(event) => batch(action, event)}>
                        <svg viewBox="0 0 24 24" aria-hidden="true"><path d={actionIcons[action]} /></svg>
                        {t(`manager.windowBatch.${action}`)}
                    </button>
                {/each}
            </div>
        </div>
        <div class="sn-window-drawer__body" bind:this={drawerBody}>
            {#if error}<p class="sn-window-drawer__error" role="alert">{error}</p>{/if}
            <div class="sn-window-list">
                {#each rows as { note, view } (note.id)}
                    {@const key = keyFor(scope, note.id)}
                    {@const disclosed = expanded.has(key)}
                    {@const disabled = !view || view.state === "opening" || pending.has(key)}
                    {@const toggle = canShow(view) ? "show" : "dock"}
                    <article class="sn-window-row sn-sticky-paper" data-window-id={note.id} data-color={note.color} data-state={view?.state} data-located={located === key}
                        data-expanded={disclosed} hidden={!view || view.state === "closed"}>
                        <header class="sn-window-row-heading">
                            <button type="button" class="sn-manager-action sn-manager-icon sn-window-disclosure ariaLabel" data-position="south" data-tooltip-encoding="none" aria-expanded={disclosed} aria-controls={`${uid}-${note.id}`}
                                aria-label={tooltipText(t(disclosed ? "manager.collapseWindow" : "manager.expandWindow", { title: note.title }))} onclick={() => disclosure(key)}>
                                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m10 6 6 6-6 6" /></svg>
                            </button>
                            <span class="sn-window-row-icon"><StickyDocumentIcon value={note.icon} /></span>
                            <button type="button" class="sn-window-row-title ariaLabel" data-position="south" data-tooltip-encoding="none"
                                aria-label={tooltipText(`${t("manager.locateWindow", { title: note.title })}${view?.display ? ` · ${view.display}` : ""}`)}
                                {disabled} onclick={() => locate(note, scope)}>{#if note.companion}<img class="sn-window-companion" width="19" height="15" src={companionArt(note.companion)} alt={t(`sticky.companion.${note.companion}`)} />{/if}{note.title}</button>
                            <span class="sn-manager-window-state">{t(`manager.state.${view?.state ?? "closed"}`)}</span>
                            <div class="sn-manager-window-actions">
                                <button type="button" class="sn-manager-action sn-manager-icon ariaLabel" data-position="south" data-tooltip-encoding="none" aria-label={t(toggle === "show" ? "manager.show" : "sticky.dock.collapse")} disabled={disabled || !canChange(view, toggle)} onclick={(event) => change(note.id, scope, toggle, event)}>
                                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d={actionIcons[toggle]} /></svg>
                                </button>
                                <button type="button" class="sn-manager-action sn-manager-icon sn-manager-close ariaLabel" data-position="south" data-tooltip-encoding="none" aria-label={t("sticky.close")} {disabled} onclick={(event) => change(note.id, scope, "close", event)}>
                                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12m0-12L6 18" /></svg>
                                </button>
                            </div>
                        </header>
                        <div class="sn-window-row-details" id={`${uid}-${note.id}`} hidden={!disclosed}>
                            {#if disclosed}
                                {@const stamp = note.created || note.id.split("-")[0]}
                                {@const created = formatStickyTime(stamp)}
                                {@const updated = formatStickyTime(note.updated)}
                                {#if note.summary.trim()}<div class="sn-window-row-body">{note.summary}</div>{/if}
                                {#if note.tags.length}<div class="sn-manager-tags">{#each note.tags as tag (tag)}<span class="sn-manager-tag ariaLabel" data-position="north" data-tooltip-encoding="none" aria-label={tooltipText(tag)}><StickyTagIcon {tag} store={sticky.tagIcons} />{tag.slice(tag.lastIndexOf("/") + 1) || tag}</span>{/each}</div>{/if}
                                {#if note.hpath || created || updated}<div class="sn-manager-card-meta">
                                    {#if note.hpath}<span class="sn-window-row-path">{note.hpath}</span>{/if}
                                    <div class="sn-manager-card-dates">
                                        {#if created}<span>{t("manager.created")} <time class="ariaLabel" data-position="north" data-tooltip-encoding="none" aria-label={formatStickyTime(stamp, null)}>{created}</time></span>{/if}
                                        {#if updated}<span>{t("manager.updated")} <time class="ariaLabel" data-position="north" data-tooltip-encoding="none" aria-label={formatStickyTime(note.updated, null)}>{updated}</time></span>{/if}
                                    </div>
                                </div>{/if}
                            {/if}
                        </div>
                    </article>
                {/each}
            </div>
            {#if !inventory.counts[scope]}<p class="sn-window-drawer__empty">{t("manager.emptyOpened")}</p>{/if}
        </div>
        <span class="sn-manager-sr-only" role="status">{announcement}</span>
    </aside>
</div>
