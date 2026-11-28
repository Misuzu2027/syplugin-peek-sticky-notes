<script lang="ts" generics="T extends string">
    import DropdownField from "./DropdownField.svelte";
    import type { SelectOption } from "./types";

    let { value, options, label, allLabel, ariaLabel, title, className, disabled, block, active, onchange }: {
        value: T[];
        options: SelectOption<T>[];
        label: string;
        allLabel: string;
        ariaLabel?: string;
        title?: string;
        className?: string;
        disabled?: boolean;
        block?: boolean;
        active?: boolean;
        onchange: (value: T[], event: Event) => void;
    } = $props();

    const enabled = $derived(options.filter((option) => !option.disabled).map((option) => option.value));
    const all = $derived(enabled.length > 0 && enabled.every((item) => value.includes(item)));
    const some = $derived(enabled.some((item) => value.includes(item)));
    const swatch = $derived(value.length === 1 ? options.find((option) => option.value === value[0])?.swatch : undefined);

    function toggleAll(event: Event) {
        const retained = value.filter((item) => !enabled.includes(item));
        onchange(all ? retained : [...retained, ...enabled], event);
    }

    function toggle(item: T, event: Event) {
        onchange(value.includes(item) ? value.filter((selected) => selected !== item) : [...value, item], event);
    }
</script>

<DropdownField {label} {swatch} {ariaLabel} {title} {className} {disabled} {block} {active}>
    <div class="sn-dropdown__actions" role="group">
        <button type="button" role="menuitemcheckbox" class="sn-dropdown__option" aria-checked={all ? true : some ? "mixed" : false}
            tabindex="-1" disabled={!enabled.length} onclick={toggleAll}>
            {#if some && !all}
                <span class="sn-dropdown__check" aria-hidden="true">−</span>
            {:else}
                <svg class="sn-dropdown__check" aria-hidden="true"><use href="#iconSelect" /></svg>
            {/if}
            <span class="sn-dropdown__option-label">{allLabel}</span>
        </button>
    </div>
    {#each options as option (option.value)}
        <button type="button" role="menuitemcheckbox" class={["sn-dropdown__option", option.swatch && "sn-sticky-paper sn-sticky-color-option"]}
            data-value={option.value} data-color={option.swatch}
            aria-checked={value.includes(option.value)} disabled={option.disabled} tabindex="-1" onclick={(event) => toggle(option.value, event)}>
            <svg class="sn-dropdown__check" aria-hidden="true"><use href="#iconSelect" /></svg>
            <span class="sn-dropdown__option-label">{option.label}</span>
        </button>
    {/each}
</DropdownField>
