<script lang="ts">
    import { t } from "@/i18n";
    import { readThrownMessage } from "@/utils/thrown-message";
    import TextField from "@/ui/TextField.svelte";
    import StickyDocumentIcon from "./StickyDocumentIcon.svelte";
    import { searchStickyParents, stickyParentPath, type StickyParentDocument } from "./target";

    let { notebook, notebookName = "", selected, unavailable, disabled, onchange }: {
        notebook: string;
        notebookName?: string;
        selected?: StickyParentDocument;
        unavailable: boolean;
        disabled: boolean;
        onchange: (document?: StickyParentDocument) => void;
    } = $props();

    const id = $props.id();
    let open = $state(false);
    let query = $state("");
    let active = $state(-1);
    let results = $state.raw<StickyParentDocument[]>([]);
    let loading = $state(false);
    let error = $state("");
    const expanded = $derived(open && !disabled);
    const options = $derived(query.trim() ? results : [undefined, ...results]);

    function search(book: string, keyword: string) {
        results = [];
        active = -1;
        error = "";
        loading = true;
        let current = true;
        const timer = setTimeout(async () => {
            try {
                const matches = await searchStickyParents(book, keyword);
                if (current) results = matches;
            } catch (cause) {
                if (current) error = readThrownMessage(cause, t("sticky.failed"));
            } finally {
                if (current) loading = false;
            }
        }, keyword ? 180 : 0);
        return () => { current = false; clearTimeout(timer); };
    }

    function close() {
        open = false;
        query = "";
        active = -1;
    }

    function choose(document?: StickyParentDocument) {
        onchange(document);
        close();
    }

    function keyboard(event: KeyboardEvent) {
        if (event.isComposing || event.keyCode === 229) return;
        if (event.key === "Escape" && expanded) {
            event.preventDefault();
            event.stopPropagation();
            close();
        } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            event.stopPropagation();
            if (!expanded) { open = true; return; }
            if (!options.length) return;
            const step = event.key === "ArrowDown" ? 1 : -1;
            active = active < 0 && step < 0 ? options.length - 1 : (active + step + options.length) % options.length;
            document.getElementById(`${id}-${active}`)?.scrollIntoView?.({ block: "nearest" });
        } else if (event.key === "Enter" && expanded && active >= 0 && active < options.length) {
            event.preventDefault();
            event.stopPropagation();
            choose(options[active]);
        }
    }
</script>

{#snippet documentTitle(document: StickyParentDocument)}
    <span class="sn-parent-picker__title">
        <span class="sn-parent-picker__icon" aria-hidden="true"><StickyDocumentIcon value={document.icon} /></span>
        <span>{document.content || t("sticky.untitled")}</span>
    </span>
{/snippet}

<div class="sn-parent-picker">
    <TextField value={query} ariaLabel={t("sticky.parent")}
        placeholder={t(notebook ? "sticky.parentSearch" : "sticky.chooseNotebook")}
        disabled={disabled} spellcheck={false} autocomplete="off"
        inputAttrs={{ role: "combobox", "aria-autocomplete": "list", "aria-expanded": expanded,
            "aria-controls": `${id}-list`, "aria-describedby": `${id}-selected`,
            "aria-activedescendant": expanded && active >= 0 && active < options.length ? `${id}-${active}` : undefined,
            onfocus: () => { open = true; }, onclick: () => { open = true; } }}
        oninput={(value) => { query = value; open = true; }} onkeydown={keyboard} onblur={close} />
    <div id={`${id}-list`} role="listbox" class="sn-parent-picker__options" aria-label={t("sticky.parent")}
        hidden={!expanded} aria-busy={expanded && loading}>
        {#if expanded}
            <span hidden {@attach () => search(notebook, query.trim())}></span>
            {#each options as document, index (document?.id ?? "")}
                <button type="button" role="option" tabindex="-1" id={`${id}-${index}`} data-active={index === active}
                    aria-selected={!unavailable && document?.id === selected?.id} onmousedown={(event) => event.preventDefault()}
                    onclick={() => choose(document)}>
                    {#if document}
                        {@render documentTitle(document)}
                        <small>{notebookName}{stickyParentPath(document)}</small>
                    {:else}
                        <span>{t("sticky.notebookRoot")}</span>
                    {/if}
                </button>
            {/each}
        {/if}
    </div>
    {#if expanded && (error || loading || !results.length)}
        <p class="sn-parent-picker__hint" role="status">{error || t(loading ? "common.loading" : "common.noMatches")}</p>
    {/if}
    <div id={`${id}-selected`} class="sn-parent-picker__selection" aria-live="polite">
        {#if selected}
            {@render documentTitle(selected)}
            <small>{notebookName}{selected.hpath}</small>
        {:else if notebook && !unavailable}
            <small>{t("sticky.notebookRoot")}</small>
        {/if}
    </div>
</div>

<style>
    .sn-parent-picker { display: grid; gap: 4px; min-width: 0; }
    .sn-parent-picker__options { max-height: 190px; overflow: auto; padding: 4px; border: 1px solid var(--b3-border-color); border-radius: 6px; }
    .sn-parent-picker__options button {
        display: block; width: 100%; padding: 5px 8px; border: 0; border-radius: 4px;
        text-align: start; font: inherit; color: inherit; background: transparent; cursor: pointer;
    }
    .sn-parent-picker__options button:hover, .sn-parent-picker__options button[data-active="true"] { background: var(--b3-list-hover); }
    .sn-parent-picker__selection { padding-inline: 8px; }
    .sn-parent-picker__selection:empty { display: none; }
    .sn-parent-picker__hint { margin: 0; padding-inline: 8px; }
    .sn-parent-picker__title { display: flex; align-items: baseline; gap: 6px; }
    .sn-parent-picker__icon { display: inline-flex; align-items: center; flex: none; }
    .sn-parent-picker__icon :global(svg) { width: 1em; height: 1em; fill: currentColor; }
    .sn-parent-picker span, .sn-parent-picker small { overflow-wrap: anywhere; }
    .sn-parent-picker small, .sn-parent-picker__hint { display: block; color: var(--b3-theme-on-surface); font-size: 12px; }
</style>
