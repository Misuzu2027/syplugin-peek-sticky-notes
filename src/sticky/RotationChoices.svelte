<script lang="ts" generics="T extends string">
    import type { Snippet } from "svelte";
    import { t } from "@/i18n";
    import SwitchField from "@/ui/SwitchField.svelte";

    let { title, items, queue, enabled, label, visual, portraits = false, onchange, ontoggle }: {
        title: string;
        items: readonly T[];
        queue: readonly T[];
        enabled: boolean;
        label: (id: T) => string;
        visual: Snippet<[T]>;
        portraits?: boolean;
        onchange: (items: T[]) => void;
        ontoggle: (enabled: boolean) => void;
    } = $props();

    function selectAll() {
        onchange([...queue, ...items.filter(id => !queue.includes(id))]);
    }
</script>

<div class="rotation" role="group" aria-label={title}>
    <div class="head">
        <h3>{title}</h3>
        <span class="count">{queue.length}/{items.length}</span>
        <div class="actions">
            <button type="button" disabled={queue.length === items.length} onclick={selectAll}>{t("sticky.rotationAll")}</button>
            <button type="button" disabled={!queue.length} onclick={() => onchange([])}>{t("common.clear")}</button>
            <SwitchField checked={enabled} disabled={!queue.length} ariaLabel={title} onchange={ontoggle} />
        </div>
    </div>
    <div class="options" class:portraits>
        {#each items as id (id)}
            {@const order = queue.indexOf(id) + 1}
            <button type="button" class="choice" aria-pressed={order > 0}
                aria-label={order ? t("sticky.rotationPosition", { name: label(id), position: order }) : label(id)}
                onclick={() => onchange(order ? queue.filter(item => item !== id) : [...queue, id])}>
                {@render visual(id)}
                <span class="name">{label(id)}</span>
                {#if order}<span class="order" aria-hidden="true">{order}</span>{/if}
            </button>
        {/each}
    </div>
    <p aria-live="polite">
        {#if queue.length}<strong>{t("sticky.rotationOrder")}</strong> {queue.map(label).join(" → ")}
        {:else}{t("sticky.rotationEmpty")}{/if}
    </p>
</div>

<style>
    .rotation { container-type:inline-size; padding:12px 0; border-bottom:1px solid var(--b3-border-color); }
    .head, .actions { display:flex; align-items:center; gap:6px; }
    .head { flex-wrap:wrap; margin-bottom:8px; }
    h3 { margin:0; color:var(--sn-settings-accent); font-size:13px; }
    .count, p { font-size:11px; color:var(--b3-theme-on-surface); }
    .count { font-variant-numeric:tabular-nums; }
    .actions { margin-inline-start:auto; }
    .actions button { border:0; background:transparent; color:var(--sn-settings-accent); padding:3px 5px; border-radius:4px; font:inherit; font-size:12px; cursor:pointer; }
    .actions button:hover:not(:disabled) { background:var(--b3-list-hover); }
    .actions button:disabled { opacity:.45; cursor:default; }
    .actions :global(.sn-switch) { align-self:center; margin-inline-start:4px; }
    .options { display:grid; grid-template-columns:repeat(5,minmax(0,1fr)); gap:5px; }
    .choice { position:relative; display:flex; align-items:center; justify-content:center; gap:5px; min-width:0; min-height:32px;
        padding:5px 11px 5px 4px; border:1px solid var(--b3-border-color); border-radius:6px; background:var(--b3-theme-background);
        font:inherit; font-size:12px; line-height:1.25; color:var(--b3-theme-on-background); cursor:pointer; }
    .choice:hover { background:var(--b3-list-hover); }
    .choice[aria-pressed="true"] { background:var(--b3-theme-primary-lightest); border-color:color-mix(in srgb, var(--b3-theme-primary) 60%, var(--b3-border-color)); }
    button:focus-visible { outline:2px solid var(--b3-theme-primary); outline-offset:1px; }
    .portraits .choice { flex-direction:column; gap:2px; padding:4px 3px; }
    .name { overflow-wrap:anywhere; }
    .order { position:absolute; inset-block-start:0; inset-inline-end:0; min-width:13px; padding:0 1px; border-radius:0 5px 0 4px;
        background:var(--sn-settings-accent); color:var(--b3-theme-background); font-size:10px; line-height:13px; font-variant-numeric:tabular-nums; }
    p { margin:6px 0 0; line-height:1.45; overflow-wrap:anywhere; }
    p strong { margin-inline-end:3px; font-weight:600; }
    @container (max-width:465px) { .options { grid-template-columns:repeat(4,minmax(0,1fr)); } }
    @container (max-width:355px) { .options { grid-template-columns:repeat(3,minmax(0,1fr)); } }
    @container (max-width:250px) { .options { grid-template-columns:repeat(2,minmax(0,1fr)); } }
</style>
