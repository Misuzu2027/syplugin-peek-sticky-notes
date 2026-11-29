<script lang="ts">
    import { t } from "@/i18n";
    import Checkbox from "@/ui/Checkbox.svelte";
    import NumberField from "@/ui/NumberField.svelte";
    import { PAPER_COLORS, stickyFontSize, type StickyColor } from "./model";

    type Tab = "paper" | "font";
    const tabs = ["paper", "font"] as const;
    const uid = $props.id();
    let { tab = $bindable("paper"), color, size, defaultSize, disabled, oncolor, onsize }: {
        tab?: Tab; color: StickyColor; size: number | null; defaultSize: number; disabled: boolean;
        oncolor: (value: StickyColor) => void; onsize: (value: number | null) => Promise<void>;
    } = $props();
    const effectiveSize = $derived(size ?? defaultSize);

    function navigate(event: KeyboardEvent) {
        let next: Tab;
        switch (event.key) {
            case "Home": next = "paper"; break;
            case "End": next = "font"; break;
            case "ArrowLeft":
            case "ArrowRight": next = tab === "paper" ? "font" : "paper"; break;
            default: return;
        }
        event.preventDefault();
        tab = next;
        (event.currentTarget as HTMLElement).ownerDocument.getElementById(`${uid}-${next}`)?.focus();
    }

    function commitSize(value: number | null, event: Event | null) {
        const input = event?.currentTarget as HTMLInputElement | undefined;
        const normalized = stickyFontSize(value, effectiveSize);
        if (input) input.value = String(normalized);
        if (value !== null) void onsize(normalized);
    }
</script>

<div class="appearance">
    <div class="tabs" role="tablist" aria-label={t("sticky.appearance")}>
        {#each tabs as item (item)}
            <button type="button" role="tab" id={`${uid}-${item}`} aria-controls={`${uid}-${item}-panel`}
                aria-selected={tab === item} tabindex={tab === item ? 0 : -1} onkeydown={navigate} onclick={() => tab = item}>
                {t(item === "paper" ? "sticky.color" : "sticky.noteMenu.font")}
            </button>
        {/each}
    </div>
    <div role="tabpanel" id={`${uid}-paper-panel`} aria-labelledby={`${uid}-paper`} hidden={tab !== "paper"}>
        <div class="palette">
            {#each PAPER_COLORS as paper (paper)}
                <button class="swatch" type="button" data-color={paper} title={t(`sticky.color.${paper}`)}
                    aria-label={t(`sticky.color.${paper}`)} aria-pressed={color === paper} {disabled} onclick={() => oncolor(paper)}>
                    <span class="chip sn-sticky-paper" data-color={paper}>
                        {#if color === paper}
                            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3 8 3 3 7-7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
                        {/if}
                    </span>
                </button>
            {/each}
        </div>
        <div class="foot">
            <span>{t(color === "theme" ? "sticky.themePaper" : `sticky.color.${color}`)}</span>
            <button type="button" class="theme" aria-pressed={color === "theme"} {disabled} onclick={() => oncolor("theme")}>{t("sticky.color.theme")}</button>
        </div>
    </div>
    <div role="tabpanel" id={`${uid}-font-panel`} aria-labelledby={`${uid}-font`} hidden={tab !== "font"}>
        <div class="size-row"><span>{t("sticky.bodySize")}</span>
            <div class="stepper">
                <button type="button" aria-label={t("sticky.decreaseSize")} disabled={disabled || effectiveSize <= 10} onclick={() => onsize(effectiveSize - 1)}>−</button>
                <NumberField ariaLabel={t("sticky.bodySize")} value={effectiveSize} min={10} max={32} {disabled} onchange={commitSize} />
                <small>px</small>
                <button type="button" aria-label={t("sticky.increaseSize")} disabled={disabled || effectiveSize >= 32} onclick={() => onsize(effectiveSize + 1)}>+</button>
            </div>
        </div>
        <div class="presets">
            {#each [12, 14, 16, 18] as preset (preset)}
                <button type="button" aria-label={`${preset} px`} aria-pressed={effectiveSize === preset} {disabled} onclick={() => onsize(preset)}>{preset}</button>
            {/each}
        </div>
        <div class="foot font-foot">
            <Checkbox controlled checked={size === null} label={t("sticky.followFont")} {disabled} onchange={(follow) => onsize(follow ? null : effectiveSize)} />
            <span>{t("sticky.defaultSizeValue", { size: defaultSize })}</span>
        </div>
    </div>
</div>

<style>
    .appearance { font-size:12px; line-height:1.4; --line:var(--b3-border-color); --muted:var(--b3-theme-on-surface); }
    button { font:inherit; color:inherit; cursor:pointer; border:0; padding:0; background:none; border-radius:5px; }
    button:hover:not(:disabled) { background:var(--b3-list-hover); }
    button:focus-visible { outline:2px solid var(--b3-theme-primary); outline-offset:-1px; }
    button:disabled { cursor:default; opacity:.5; }
    .tabs { display:flex; padding:2px; background:var(--b3-list-hover); border-radius:7px; }
    .tabs button { flex:1; padding:4px 2px; color:var(--muted); }
    .tabs [aria-selected="true"] { color:var(--b3-theme-on-background); background:var(--b3-theme-background); box-shadow:0 1px 3px #0002; font-weight:600; }
    .palette { display:grid; grid-template-columns:repeat(5, minmax(0,1fr)); gap:3px; margin:7px 0; }
    .swatch { height:25px; display:grid; place-items:center; }
    .chip { display:grid; place-items:center; box-sizing:border-box; width:min(24px, 90%); height:19px; border:1px solid var(--sticky-paper-border); border-radius:5px; }
    .swatch[aria-pressed="true"] .chip { outline:1.5px solid var(--sticky-paper-accent); outline-offset:1px; }
    .chip svg { width:13px; height:13px; }
    .foot, .size-row { display:flex; align-items:center; justify-content:space-between; gap:5px; }
    .foot { border-top:1px solid var(--line); padding-top:6px; color:var(--muted); }
    .theme { padding:3px 5px; }
    .theme[aria-pressed="true"], .presets [aria-pressed="true"] { background:var(--b3-list-hover); color:var(--b3-theme-on-background); }
    .size-row { padding:10px 0; font-weight:600; }
    .stepper { display:flex; align-items:center; border:1px solid var(--line); border-radius:6px; background:var(--b3-theme-background); }
    .stepper button { width:24px; height:24px; font-size:16px; }
    .stepper :global(.sn-number) { appearance:textfield; width:29px; min-width:0; padding:0; text-align:center; font:inherit; font-variant-numeric:tabular-nums; color:inherit; border:0; background:transparent; box-shadow:none; }
    .stepper :global(input::-webkit-inner-spin-button) { appearance:none; }
    .stepper small { font-weight:400; color:var(--muted); margin-inline-end:3px; }
    .presets { display:flex; gap:4px; margin-bottom:8px; }
    .presets button { flex:1; padding:3px; border:1px solid var(--line); }
    .presets [aria-pressed="true"] { border-color:currentColor; }
    .font-foot { font-size:11px; flex-wrap:wrap; }
    .font-foot :global(.sn-check) { font:inherit; color:inherit; }
</style>
