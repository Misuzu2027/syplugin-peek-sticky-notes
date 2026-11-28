<script lang="ts">
    import { onMount, tick } from "svelte";
    import { t } from "@/i18n";
    import { listTagTree } from "@/kernel";
    import HighlightedText from "@/ui/HighlightedText.svelte";
    import TextField from "@/ui/TextField.svelte";
    import { createTagTree, filterTagTree, parseTagEntries, tagAncestorsToExpand, tagSearchText, tagTreeLabels, type TagTreeNode } from "./tag-catalog";

    let { value = $bindable<string[]>([]), disabled = false, onconfirm }: {
        value?: string[]; disabled?: boolean; onconfirm?: () => void | Promise<void>;
    } = $props();
    const id = $props.id();
    const createId = `${id}-create`;
    let tree = $state.raw<TagTreeNode[]>([]);
    let query = $state("");
    let openBranches = $state.raw(new Map<string, boolean>());
    let loading = $state(true);
    let loadFailed = $state(false);
    let invalid = $state(false);
    let input = $state<TextField>();
    let list = $state<HTMLDivElement>();
    let activeId = $state<string>();
    let alive = true;
    let focused = false;

    const selected = $derived(new Set(value));
    const labels = $derived(tagTreeLabels(tree));
    const search = $derived(tagSearchText(query));
    const filtered = $derived(filterTagTree(tree, search));
    const automatic = $derived(tagAncestorsToExpand(filtered, search));
    const entries = $derived(readEntries(query));
    const unselected = $derived(entries.filter((entry) => !selected.has(entry)));
    const canCreate = $derived(unselected.length > 0 && (entries.length > 1 || !labels.has(entries[0])));
    const rows = $derived.by(() => {
        const visible: { node: TagTreeNode; depth: number; open: boolean }[] = [];
        function append(nodes: TagTreeNode[], depth: number) {
            for (const node of nodes) {
                const open = openBranches.get(node.label) ?? automatic.has(node.label);
                visible.push({ node, depth, open });
                if (open) append(node.children, depth + 1);
            }
        }
        append(filtered, 0);
        return visible;
    });

    async function load() {
        loading = true;
        loadFailed = false;
        activeId = undefined;
        try {
            const tags = await listTagTree();
            if (alive) tree = createTagTree(tags);
        } catch {
            if (alive) loadFailed = true;
        } finally {
            if (alive) loading = false;
        }
    }
    onMount(() => {
        void load();
        return () => { alive = false; };
    });
    $effect(() => {
        if (disabled || !input || focused) return;
        focused = true;
        input.focus();
    });

    function changeQuery(next: string) {
        query = next;
        activeId = undefined;
        openBranches = new Map();
        invalid = false;
    }

    function toggle(tag: string) {
        value = selected.has(tag) ? value.filter((item) => item !== tag) : [...value, tag];
    }

    function confirmTag(tag: string) {
        toggle(tag);
        changeQuery("");
        input?.focus();
    }

    function setBranch(tag: string, open: boolean) {
        openBranches = new Map(openBranches).set(tag, open);
    }

    function readEntries(raw: string): string[] {
        const exact = tagSearchText(raw);
        return labels.has(exact) ? [exact] : parseTagEntries(raw);
    }

    function add(tags: string[]) {
        if (!tags.length) return;
        value = [...new Set([...value, ...tags])];
        changeQuery("");
        input?.focus();
    }

    function paste(event: ClipboardEvent) {
        const text = event.clipboardData?.getData("text/plain") ?? "";
        if (disabled || !/[,，\r\n]/.test(text)) return;
        const tags = readEntries(text);
        if (!tags.length) return;
        event.preventDefault();
        add(tags);
    }

    function tagId(tag: string) { return `${id}-tag-${encodeURIComponent(tag)}`; }

    function handled(event: KeyboardEvent) {
        event.preventDefault();
        event.stopPropagation();
    }

    async function confirmFromKeyboard() {
        await onconfirm?.();
        await tick();
        if (alive) input?.focus();
    }

    function keyboard(event: KeyboardEvent) {
        if (disabled || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
        const { key, target } = event;
        if (key === "Enter" && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && onconfirm) {
            handled(event);
            if (!event.repeat) void confirmFromKeyboard();
            return;
        }
        if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
        if (key === "Escape" && (query || activeId)) {
            handled(event);
            changeQuery("");
            input?.focus();
            return;
        }
        const fromInput = target instanceof HTMLInputElement;
        const fromOption = target instanceof HTMLButtonElement && target.matches('button[role="treeitem"]');
        if (!fromInput && !fromOption) return;
        if (key === "Backspace" && fromInput && !query && value.length && !event.repeat) {
            handled(event);
            activeId = undefined;
            value = value.slice(0, -1);
            return;
        }
        if (!["Enter", "ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"].includes(key)) return;
        const choices = [...(list?.querySelectorAll<HTMLButtonElement>('button[role="treeitem"]:not(:disabled)') ?? [])];
        const current = choices.findIndex((button) => fromInput ? button.id === activeId : button === target);
        const option = choices[current];
        if (key === "Enter") {
            handled(event);
            if (event.repeat) return;
            if (option?.dataset.tagOption) confirmTag(option.dataset.tagOption);
            else if (entries.length) add(entries);
            else if (query.trim() && !/^[#,，\s]+$/.test(query)) invalid = true;
        } else if (key === "ArrowDown" || key === "ArrowUp") {
            if (!choices.length) return;
            handled(event);
            const next = key === "ArrowDown" ? (current + 1) % choices.length : current <= 0 ? choices.length - 1 : current - 1;
            activeId = choices[next].id;
            input?.focus();
            choices[next].scrollIntoView?.({ block: "nearest", inline: "nearest" });
        } else if (option?.dataset.tagOption && option.getAttribute("aria-expanded") === String(key === "ArrowLeft")) {
            handled(event);
            setBranch(option.dataset.tagOption, key === "ArrowRight");
        }
    }

    function pickerKeys(element: HTMLElement) {
        element.addEventListener("keydown", keyboard);
        return () => element.removeEventListener("keydown", keyboard);
    }
</script>

<div class="sn-tag-picker" {@attach pickerKeys}>
    <TextField bind:this={input} value={query} oninput={changeQuery} onblur={() => { activeId = undefined; }} ariaLabel={t("sticky.tagPickerSearch")}
        placeholder={t("sticky.documentTagsPlaceholder")} autocomplete="off" spellcheck={false} {disabled}
        inputAttrs={{ role: "combobox", "aria-autocomplete": "list", "aria-haspopup": "tree", "aria-expanded": true,
            "aria-controls": `${id}-results`, "aria-activedescendant": activeId, "aria-keyshortcuts": "Control+Enter Meta+Enter", onpaste: paste }} />
    {#if value.length}
        <div class="sn-tag-picker__chips" role="group" aria-label={t("manager.selectedTags")}>
            {#each value as tag (tag)}
                <button type="button" class="sn-tag-picker__chip" aria-label={t("sticky.tagPickerRemove", { tag })} {disabled}
                    onclick={() => { toggle(tag); input?.focus(); }}>
                    <span>#{tag}</span><svg aria-hidden="true"><use href="#iconClose" /></svg>
                </button>
            {/each}
        </div>
    {/if}
    {#if invalid}<p class="sn-tag-picker__status" role="status">{t("sticky.documentTagsInvalid")}</p>{/if}
    <div class="sn-tag-picker__results">
        {#if loading}
            <p class="sn-tag-picker__status" role="status">{t("common.loading")}</p>
        {:else if loadFailed}
            <div class="sn-tag-picker__status" role="status">
                <span>{t("sticky.tagPickerLoadError")}</span>
                <button type="button" class="b3-button b3-button--text" {disabled} onclick={load}>{t("common.retry")}</button>
            </div>
        {/if}
        <div id={`${id}-results`} role="tree" aria-multiselectable="true" aria-label={t("sticky.tagPickerResults")} bind:this={list}>
            {#each rows as { node, depth, open } (node.label)}
                {@const optionId = tagId(node.label)}
                <div class="sn-tag-picker__row" role="none" style:--sn-tag-indent={`${Math.min(depth, 8) * 14}px`}>
                    {#if node.children.length}
                        <button type="button" class="sn-tag-picker__expand" aria-expanded={open} {disabled}
                            aria-label={t(open ? "sticky.tagPickerCollapse" : "sticky.tagPickerExpand", { tag: node.label })}
                            onclick={() => { activeId = undefined; setBranch(node.label, !open); }}>
                            <svg aria-hidden="true"><use href="#iconRight" /></svg>
                        </button>
                    {:else}<span class="sn-tag-picker__spacer" aria-hidden="true"></span>{/if}
                    <button type="button" role="treeitem" id={optionId} class="sn-tag-picker__option" data-tag-option={node.label}
                        data-active={activeId === optionId} title={node.label} aria-label={node.label} aria-level={depth + 1}
                        aria-selected={selected.has(node.label)} aria-expanded={node.children.length ? open : undefined}
                        disabled={disabled || !node.selectable} onclick={(event) => event.detail === 0 ? confirmTag(node.label) : toggle(node.label)}>
                        <svg aria-hidden="true"><use href={selected.has(node.label) ? "#iconSelect" : "#iconTags"} /></svg>
                        <span class="sn-tag-picker__name"><HighlightedText text={node.name} {search} /></span>
                        {#if node.count}<span class="sn-tag-picker__count" aria-hidden="true">{node.count}</span>{/if}
                    </button>
                </div>
            {/each}
            {#if !loading && canCreate}
                <button type="button" role="treeitem" id={createId} class="sn-tag-picker__create" data-active={activeId === createId}
                    aria-level="1" aria-selected={false} {disabled} onclick={() => add(entries)}>
                    <svg aria-hidden="true"><use href="#iconAdd" /></svg>
                    <span>{t(unselected.length === 1 ? "sticky.tagPickerCreate" : "sticky.tagPickerCreateMany", { tag: unselected[0], count: unselected.length })}</span>
                </button>
            {/if}
        </div>
        {#if !loading && !loadFailed && !rows.length && !canCreate}
            <p class="sn-tag-picker__status" role="status">{t(search ? "common.noMatches" : "sticky.tagPickerEmpty")}</p>
        {/if}
    </div>
</div>

<style>
    .sn-tag-picker { display: grid; gap: 7px; width: 100%; min-width: 0; }
    .sn-tag-picker__chips { display: flex; flex-wrap: wrap; gap: 4px; max-height: 72px; overflow: auto; }
    .sn-tag-picker__chip, .sn-tag-picker__expand, .sn-tag-picker__option, .sn-tag-picker__create {
        display: inline-flex; align-items: center; gap: 6px; color: inherit; font: inherit; cursor: pointer;
    }
    .sn-tag-picker__chip { min-width: 0; max-width: 100%; padding: 2px 6px; border: 1px solid var(--b3-border-color); border-radius: 6px; background: var(--b3-theme-primary-lightest); font-size: 12px; }
    .sn-tag-picker__chip span, .sn-tag-picker__name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .sn-tag-picker svg { width: 13px; height: 13px; flex: none; fill: currentColor; }
    .sn-tag-picker__chip svg { width: 10px; height: 10px; }
    .sn-tag-picker__results { min-height: 40px; max-height: min(234px, 36vh); overflow: auto; overscroll-behavior: contain; border: 1px solid var(--b3-border-color); border-radius: 6px; padding: 3px; }
    .sn-tag-picker__row { display: flex; align-items: center; padding-inline-start: var(--sn-tag-indent); }
    .sn-tag-picker__spacer, .sn-tag-picker__expand { flex: 0 0 24px; width: 24px; box-sizing: border-box; }
    .sn-tag-picker__expand, .sn-tag-picker__option, .sn-tag-picker__create { border: 0; border-radius: 4px; background: transparent; min-height: 28px; }
    .sn-tag-picker__expand { justify-content: center; padding: 0; }
    .sn-tag-picker__expand[aria-expanded="true"] svg { rotate: 90deg; }
    .sn-tag-picker__option { flex: 1; min-width: 0; padding: 3px 6px; text-align: start; }
    .sn-tag-picker__option[aria-selected="true"] { background: var(--b3-theme-primary-lightest); color: var(--b3-theme-primary); }
    .sn-tag-picker__count { margin-inline-start: auto; font-size: 11px; color: var(--b3-theme-on-surface-light); }
    .sn-tag-picker__create { display: flex; padding: 3px 6px; width: 100%; text-align: start; color: var(--b3-theme-primary); overflow-wrap: anywhere; }
    .sn-tag-picker :is(button:not(:disabled):hover, button:focus-visible) { background: var(--b3-list-hover); }
    .sn-tag-picker button:is(:focus-visible, [data-active="true"]) { outline: 2px solid var(--b3-theme-primary); outline-offset: -2px; }
    .sn-tag-picker button:disabled { opacity: .6; cursor: default; }
    .sn-tag-picker__status { margin: 0; padding: 5px 6px; font-size: 12px; color: var(--b3-theme-on-surface); }
</style>
