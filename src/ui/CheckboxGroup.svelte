<script lang="ts">
    import { t } from "@/i18n";

    import type { CheckboxGroupProps } from "./types";
    import { toggleSelection } from "./value";
    import { tooltipText } from "./tooltip";

    let {
        value = $bindable([]),
        options,
        summary,
        clearLabel,
        loading = false,
        loadingLabel = t("common.loading"),
        emptyLabel,
        ariaLabel,
        className = "",
        onchange,
        onclear,
    }: CheckboxGroupProps = $props();

    function toggle(optionValue: string, event: Event) {
        const checked = (event.currentTarget as HTMLInputElement).checked;
        value = toggleSelection(value, optionValue, checked);
        onchange?.(value, event);
    }

    function clear() {
        value = [];
        onchange?.([], null);
        onclear?.();
    }
</script>

<div class="sn-checkbox-group {className}">
    {#if summary || (clearLabel && value.length > 0)}
        <div class="sn-checks-head">
            {#if summary}
                <span class="sn-checks-head__summary">{summary}</span>
            {/if}
            {#if clearLabel && value.length > 0}
                <button type="button" class="b3-button b3-button--text sn-checks-head__clear" onclick={clear}>
                    {clearLabel}
                </button>
            {/if}
        </div>
    {/if}
    <div class="sn-check-grid" role="group" aria-label={ariaLabel}>
        {#if loading}
            <span class="sn-field__desc">{loadingLabel}</span>
        {:else}
            {#each options as option (option.value)}
                <label class="sn-check">
                    <input
                        type="checkbox"
                        checked={value.includes(option.value)}
                        disabled={option.disabled}
                        onchange={(event) => toggle(option.value, event)}
                    />
                    <span class="sn-check__text" class:ariaLabel={Boolean(option.title)} data-position="north" data-tooltip-encoding="none" aria-label={option.title ? tooltipText(option.title) : undefined}>{option.label}</span>
                </label>
            {/each}
            {#if options.length === 0 && emptyLabel}
                <span class="sn-field__desc">{emptyLabel}</span>
            {/if}
        {/if}
    </div>
</div>
