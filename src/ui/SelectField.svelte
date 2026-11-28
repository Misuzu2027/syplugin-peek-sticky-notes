<script lang="ts" generics="T extends string">
    import { t } from "@/i18n";
    import DropdownField from "./DropdownField.svelte";
    import type { SelectFieldProps } from "./types";

    let { value = "" as T, options, disabled, block, ariaLabel, title, className, onchange }: SelectFieldProps<T> = $props();
    const selected = $derived(options.find((option) => option.value === value));
    const label = $derived(selected?.label ?? ariaLabel ?? t("common.selectOption"));
</script>

<DropdownField {label} swatch={selected?.swatch} {ariaLabel} {title} {className} {disabled} {block}>
    {#snippet children(close: () => void)}
        {#each options as option (option.value)}
            <button type="button" role="menuitemradio" class={["sn-dropdown__option", option.swatch && "sn-sticky-paper sn-sticky-color-option"]}
                data-value={option.value} data-color={option.swatch}
                aria-checked={option.value === value} disabled={option.disabled} tabindex="-1"
                onclick={(event) => { close(); if (option.value !== value) onchange?.(option.value, event); }}>
                <svg class="sn-dropdown__check" aria-hidden="true"><use href="#iconSelect" /></svg>
                <span class="sn-dropdown__option-label">{option.label}</span>
            </button>
        {/each}
    {/snippet}
</DropdownField>
