<script lang="ts">
    import type { SwitchFieldProps } from "./types";
    import { tooltipText } from "./tooltip";

    let {
        checked = $bindable(false),
        disabled = false,
        ariaLabel,
        title,
        className = "",
        onchange,
    }: SwitchFieldProps = $props();

    function handleChange(event: Event) {
        onchange?.((event.currentTarget as HTMLInputElement).checked, event);
    }
</script>

<input
    type="checkbox"
    class="b3-switch sn-switch {className}"
    class:ariaLabel={Boolean(title)}
    bind:checked
    {disabled}
    aria-label={title ? tooltipText(ariaLabel ?? title) : ariaLabel}
    data-position="north"
    data-tooltip-encoding="none"
    onchange={handleChange}
/>
