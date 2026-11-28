<script lang="ts">
    import { tick, type Snippet } from "svelte";
    import { t } from "@/i18n";
    import Checkbox from "@/ui/Checkbox.svelte";
    import TextField from "@/ui/TextField.svelte";
    import SelectField from "@/ui/SelectField.svelte";
    import HighlightedText from "@/ui/HighlightedText.svelte";
    import { tooltipText } from "@/ui/tooltip";
    import { inlineTagToken, suggestTags, type TagMode, type TagToken } from "./tag-search-model";

    let { value = "", oninput, tags = [], selected = [], onselect, untagged, onuntagged, mode = "or", onmodechange, searchAction, controls }: {
        value?: string; oninput: (value: string) => void; tags: string[]; selected: string[];
        onselect: (tags: string[]) => void; untagged: boolean; onuntagged: (value: boolean) => void;
        mode: TagMode; onmodechange: (mode: TagMode) => void; searchAction?: Snippet; controls?: Snippet<[Snippet]>;
    } = $props();
    const id = $props.id();
    let panel = $state<HTMLDivElement>();
    let host = $state<HTMLDivElement>();
    let quickButton = $state<HTMLButtonElement>();
    let quickInput = $state<TextField>();
    let token = $state<TagToken | null>(null);
    let quick = $state(false);
    let query = $state("");
    let open = $state(false);
    let active = $state(0);
    const candidates = $derived(suggestTags(tags, quick ? query : token?.query ?? "", quick ? [] : selected));
    const activeIndex = $derived(Math.min(active, Math.max(0, candidates.length - 1)));
    const modes = $derived([
        { value: "or" as const, label: t("manager.tagModeOr") },
        { value: "and" as const, label: t("manager.tagModeAnd") },
    ]);

    function position() {
        if (!panel?.matches(":popover-open") || !host) return;
        const rect = (quick ? quickButton : host)?.getBoundingClientRect();
        if (!rect) return;
        panel.style.width = `${quick ? 320 : Math.min(380, Math.max(280, host.clientWidth))}px`;
        panel.style.left = `${Math.max(8, Math.min(window.innerWidth - panel.offsetWidth - 8, quick ? rect.right - panel.offsetWidth : rect.left))}px`;
        panel.style.top = `${Math.max(8, Math.min(rect.bottom + 6, window.innerHeight - panel.offsetHeight - 8))}px`;
    }
    function close() { panel?.hidePopover(); open = false; quick = false; token = null; }
    async function show() {
        await tick();
        if (!panel || (!quick && !token)) return;
        panel.showPopover(); open = true; position();
    }
    function popup(element: HTMLDivElement) {
        const toggle = () => { open = element.matches(":popover-open"); if (!open) { quick = false; token = null; } };
        const dismiss = (event: KeyboardEvent) => {
            if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); quickButton?.focus(); }
        };
        element.addEventListener("toggle", toggle); element.addEventListener("keydown", dismiss);
        return () => { element.removeEventListener("toggle", toggle); element.removeEventListener("keydown", dismiss); };
    }
    $effect(() => {
        const anchor = quick ? quickButton : host;
        if (!open || !panel || !anchor) return;
        const observer = new ResizeObserver(position);
        observer.observe(panel);
        observer.observe(anchor);
        window.addEventListener("scroll", position, true);
        window.addEventListener("resize", position);
        return () => {
            observer.disconnect();
            window.removeEventListener("scroll", position, true);
            window.removeEventListener("resize", position);
        };
    });
    function inspect(input: HTMLInputElement) {
        quick = false;
        token = inlineTagToken(input.value, input.selectionStart ?? input.value.length, input.selectionEnd ?? input.value.length);
        active = 0;
        if (token) void show(); else close();
    }
    function changed(next: string, event: InputEvent | null) {
        oninput(next);
        if (event?.currentTarget instanceof HTMLInputElement) inspect(event.currentTarget);
        else { token = null; close(); }
    }
    async function choose(tag: string) {
        onselect(selected.includes(tag) ? selected.filter((item) => item !== tag) : [...selected, tag]);
        if (quick) { await tick(); position(); return; }
        const input = host?.querySelector<HTMLInputElement>("input");
        const current = input?.value ?? value;
        const at = token?.start ?? current.length;
        if (token) oninput(current.slice(0, token.start) + current.slice(token.end));
        close();
        await tick(); input?.focus(); input?.setSelectionRange(at, at);
    }
    function keyboard(event: KeyboardEvent) {
        if (event.isComposing || event.keyCode === 229 || !open) return;
        if (["ArrowDown", "ArrowUp"].includes(event.key)) {
            event.preventDefault();
            active = (activeIndex + (event.key === "ArrowDown" ? 1 : -1) + Math.max(1, candidates.length)) % Math.max(1, candidates.length);
            panel?.querySelector<HTMLElement>(`[data-option="${active}"]`)?.scrollIntoView?.({ block: "nearest" });
        } else if ((event.key === "Enter" || event.key === "Tab" && !quick && !event.shiftKey) && candidates[activeIndex]) {
            event.preventDefault(); void choose(candidates[activeIndex]);
        } else if (event.key === "Escape") {
            event.preventDefault(); event.stopPropagation();
            const fromQuick = quick; close();
            if (fromQuick) quickButton?.focus();
        }
    }
    function optionKeys(event: KeyboardEvent, index: number) {
        if (!quick || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const offset = event.key === "ArrowDown" ? 1 : -1;
        active = event.key === "Home" ? 0 : event.key === "End" ? candidates.length - 1 : (index + offset + candidates.length) % candidates.length;
        panel?.querySelector<HTMLElement>(`[data-option="${active}"]`)?.focus();
    }
    function inputAttrs() {
        return { role: "combobox", "aria-autocomplete": "list" as const, "aria-expanded": open && !quick,
            "aria-controls": `${id}-list`, "aria-activedescendant": open && !quick && candidates.length ? `${id}-option-${activeIndex}` : undefined,
            onclick: (event: MouseEvent) => inspect(event.currentTarget as HTMLInputElement),
            onkeyup: (event: KeyboardEvent) => { if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) inspect(event.currentTarget as HTMLInputElement); } };
    }
    async function showQuick() {
        if (open && quick) { close(); return; }
        quick = true; token = null; query = ""; active = 0;
        await show(); if (open && quick) quickInput?.focus();
    }
</script>

{#snippet tagControl()}
    <button bind:this={quickButton} type="button" class="sn-manager-filter-control ariaLabel" data-position="south" data-tooltip-encoding="none"
        data-active={untagged || selected.length > 0} aria-label={t("manager.tagsFilter")} aria-haspopup="dialog"
        aria-controls={`${id}-popup`} popovertarget={`${id}-popup`} aria-expanded={open && quick}
        onclick={(event) => { event.preventDefault(); void showQuick(); }}>
        <span aria-hidden="true">#</span>{t("manager.tagAdd")}
        <svg class="sn-dropdown__chevron" viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
    </button>
{/snippet}

<div class="sn-tag-search">
    <div class="sn-tag-search__row">
        <div class="sn-tag-search__main">
            <div class="sn-tag-search__field" bind:this={host}>
                <TextField {value} oninput={changed} onkeydown={keyboard} clearOnEscape ariaLabel={t("manager.search")} placeholder={t("manager.tagSearchPlaceholder")} inputAttrs={inputAttrs()} />
            </div>
            {@render searchAction?.()}
        </div>
        <div class="sn-tag-search__controls">
            {#if controls}
                {@render controls(tagControl)}
            {:else}
                {@render tagControl()}
            {/if}
        </div>
    </div>
    {#if selected.length || untagged}
        <div class="sn-tag-search__chips" aria-label={t("manager.selectedTags")}>
            {#if untagged}
                <button type="button" class="sn-tag-search__chip ariaLabel" data-position="south" data-tooltip-encoding="none"
                    aria-label={t("manager.tagRemove", { tag: t("manager.untagged") })}
                    onclick={() => onuntagged(false)}>{t("manager.untagged")}<span aria-hidden="true">×</span></button>
            {/if}
            {#each selected as tag (tag)}
                <button type="button" class="sn-tag-search__chip ariaLabel" data-position="south" data-tooltip-encoding="none"
                    aria-label={tooltipText(t("manager.tagRemove", { tag }))}
                    onclick={() => onselect(selected.filter((item) => item !== tag))}>#{tag}<span aria-hidden="true">×</span></button>
            {/each}
        </div>
    {/if}
    <div id={`${id}-popup`} bind:this={panel} class="sn-dropdown__popup sn-tag-search__popup" popover="auto"
        role={quick ? "dialog" : undefined} aria-label={quick ? t("manager.tagsFilter") : undefined} {@attach popup}>
        {#if quick}
            <div class="sn-tag-search__query">
                <TextField bind:this={quickInput} value={query} ariaLabel={t("manager.tagQuery")} placeholder={t("manager.tagQuery")}
                    oninput={(next) => { query = next; active = 0; }} onkeydown={keyboard} />
                <div class="sn-tag-search__refine">
                    <Checkbox label={t("manager.untagged")} checked={untagged} onchange={(next) => onuntagged(next)} />
                    <SelectField value={mode} options={modes} block={false} ariaLabel={t("manager.tagMode")}
                        className="sn-manager-filter-control" disabled={untagged} onchange={(next) => onmodechange(next)} />
                </div>
            </div>
        {/if}
        <div id={`${id}-list`} role="listbox" aria-label={t("manager.tagChoose")} aria-multiselectable={quick} class="sn-tag-search__options">
            {#each candidates as tag, index (tag)}
                <button type="button" role="option" id={`${id}-option-${index}`} data-option={index} data-active={activeIndex === index}
                    aria-selected={quick ? selected.includes(tag) : activeIndex === index} class="sn-tag-search__option"
                    tabindex={quick ? undefined : -1} onmousedown={(event) => event.preventDefault()} onkeydown={(event) => optionKeys(event, index)}
                    onclick={() => void choose(tag)}>
                    <span class="sn-tag-search__check" aria-hidden="true">{selected.includes(tag) ? "✓" : "#"}</span><span><HighlightedText text={tag} search={quick ? query : token?.query ?? ""} /></span>
                </button>
            {:else}<p class="sn-tag-search__empty" role="status">{t("manager.tagEmpty")}</p>{/each}
        </div>
    </div>
</div>

<style>
    .sn-tag-search { flex: 1; min-width: 0; }
    .sn-tag-search__row, .sn-tag-search__controls { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
    .sn-tag-search__main { display: flex; align-items: center; gap: 6px; flex: 1 1 210px; min-width: min(210px, 100%); }
    .sn-tag-search__field { flex: 1; min-width: 0; }
    .sn-tag-search__controls { flex: 0 1 auto; max-width:100%; min-width:0; }
    @container (max-width: 780px) {
        .sn-tag-search__main, .sn-tag-search__controls { flex-basis:100%; }
    }
    .sn-tag-search__main :global(.sn-input), .sn-tag-search__query :global(.sn-input) {
        box-sizing: border-box; height: var(--sn-filter-height, 28px); min-height: var(--sn-filter-height, 28px);
        padding-block: 3px; border: 1px solid var(--b3-border-color); border-radius: 5px;
        background-color: var(--b3-theme-background); color: inherit; font: inherit;
    }
    .sn-tag-search__main :global(.sn-input:focus), .sn-tag-search__query :global(.sn-input:focus) { border-color: var(--b3-theme-primary); }
    .sn-tag-search__chips { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; padding-top: 6px; }
    .sn-tag-search__chip { display: inline-flex; align-items: center; gap: 6px; max-width: 100%; min-height: 22px; border: 1px solid var(--b3-border-color); border-radius: 5px; padding: 1px 6px; background: var(--b3-theme-primary-lightest); color: var(--b3-theme-on-background); font: inherit; font-size: 12px; cursor: pointer; overflow-wrap: anywhere; }
    .sn-tag-search__chip:hover { border-color: var(--b3-theme-primary); }
    .sn-tag-search__popup {
        max-height: min(360px, calc(100dvh - 16px)); z-index: 30;
    }
    .sn-tag-search__query { display: grid; gap: 6px; padding: 4px 4px 6px; border-bottom: 1px solid var(--b3-border-color); margin-bottom: 3px; }
    .sn-tag-search__refine { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px; }
    .sn-tag-search__options { display: flex; flex-direction: column; max-height: 252px; overflow: auto; gap: 2px; }
    .sn-tag-search__option { display: flex; align-items: center; gap: 6px; min-height: 28px; text-align: start; border: 0; border-radius: 4px; background: transparent; color: inherit; padding: 4px 8px; font: inherit; font-size: 12px; cursor: pointer; overflow-wrap: anywhere; }
    .sn-tag-search__option[data-active="true"], .sn-tag-search__option:hover { background: var(--b3-list-hover); }
    .sn-tag-search__option:focus-visible { outline: 2px solid var(--b3-theme-primary); outline-offset: -2px; }
    .sn-tag-search__check { width: 13px; flex: 0 0 auto; color: var(--b3-theme-primary); }
    .sn-tag-search__empty { padding: 10px; color: var(--b3-theme-on-surface); font-size: 12px; }
</style>
