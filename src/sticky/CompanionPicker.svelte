<script lang="ts">
    import { untrack } from "svelte";
    import { t } from "@/i18n";
    import { COMPANION_GROUPS, type Companion, type StickyColor } from "./model";
    import { companionPortrait } from "./companion-portrait";
    import { dockArt, paintCompanion } from "./companion-art";

    let { color, selected, disabled = false, onchange }: {
        color: StickyColor; selected?: Companion; disabled?: boolean; onchange: (value?: Companion) => void;
    } = $props();
    let draft = $state<Companion | undefined>(untrack(() => selected));
    let group = $state(untrack(() => COMPANION_GROUPS.find(g => g.ids.some(id => id === selected)) ?? COMPANION_GROUPS[0]));
</script>

<div class="picker">
    <header>
        <div class="tabs" role="group" aria-label={t("sticky.companion")}>
            {#each COMPANION_GROUPS as category (category.name)}
                <button type="button" aria-pressed={group.name === category.name} {disabled} onclick={() => group = category}>{t(`sticky.companion.${category.name}`)}</button>
            {/each}
        </div>
        <button class="none" type="button" aria-pressed={!draft} {disabled} title={t("sticky.doubleClickApply")}
            onclick={() => draft = undefined} ondblclick={() => onchange(undefined)}>{t("sticky.companion.none")}</button>
    </header>
    <div class="grid" role="group" aria-label={t(`sticky.companion.${group.name}`)}>
        {#each group.ids as id (id)}
            {@const name = t(`sticky.companion.${id}`)}
            <button type="button" class="choice" aria-label={name} aria-pressed={draft === id} {disabled} title={t("sticky.doubleClickApply")}
                onclick={() => draft = id} ondblclick={() => onchange(id)}>
                <img src={companionPortrait(id)} alt="" draggable="false" /><span>{name.split(" · ").pop()}</span>
            </button>
        {/each}
    </div>
    <div class="selection">
        <button type="button" class="dock-preview sn-sticky-edge-tab sn-sticky-paper" data-color={color} data-dock-side="bottom"
            {disabled} title={t("sticky.doubleClickApply")} {@attach (tab) => paintCompanion(tab, dockArt(draft, false), 0)}
            onclick={(event) => { if (event.detail === 0) onchange(draft); }} ondblclick={() => onchange(draft)}>
            <span class="sn-title-icon" aria-hidden="true"><svg><use href="#iconFile" /></svg></span>
            <span class="sn-sticky-edge-tab__label" aria-live="polite">{t(`sticky.companion.${draft ?? "none"}`)}</span>
        </button>
        <button type="button" class="apply" {disabled} onclick={() => onchange(draft)}>{t("sticky.applyCompanion")}</button>
    </div>
</div>

<style>
    .picker { display:grid; gap:6px; padding:7px; font-size:12px; }
    header,.selection,.tabs { display:flex; align-items:center; gap:4px; }
    header { justify-content:space-between; }
    .tabs { background:var(--b3-theme-surface); border-radius:7px; padding:2px; }
    button { font:inherit; color:inherit; cursor:pointer; background:transparent; border:0; border-radius:5px; padding:4px 6px; }
    .tabs [aria-pressed=true],.none[aria-pressed=true] { background:var(--b3-theme-background); box-shadow:0 0 0 1px var(--b3-border-color); }
    .grid { display:grid; grid-template-columns:repeat(5,minmax(0,1fr)); gap:3px; }
    .choice { display:grid; justify-items:center; gap:2px; min-width:0; padding:2px; border:1px solid var(--b3-border-color); }
    .choice[aria-pressed=true] { border-color:var(--b3-theme-primary); background:var(--b3-theme-primary-lightest); }
    .choice span { width:100%; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; font-size:11px; }
    img { display:block; object-fit:contain; }
    .choice img { width:100%; height:37px; }
    .selection { gap:8px; min-height:46px; padding:3px 0; }
    .selection .dock-preview { position:relative; width:min(168px, 100%); min-width:0; height:26px; align-self:flex-end;
        border:1px solid var(--sticky-paper-line); background:var(--sticky-paper); color:var(--sticky-paper-ink); }
    .selection .dock-preview:global([data-companion-art]) { height:46px; }
    .apply { margin-inline-start:auto; background:var(--b3-theme-primary); color:var(--b3-theme-on-primary); }
</style>
