<script lang="ts">
    import { tooltipText } from "./tooltip";
    import type { CheckboxProps } from "./types";

    let {
        checked = $bindable(false),
        controlled = false,
        label,
        title,
        disabled = false,
        className = "",
        onchange,
    }: CheckboxProps = $props();

    function handleChange(event: Event) {
        const input = event.currentTarget as HTMLInputElement;
        const next = input.checked;
        if (controlled) input.checked = checked;
        else checked = next;
        onchange?.(next, event);
    }
</script>

<label class="sn-check {className}">
    <input type="checkbox" {checked} {disabled} onchange={handleChange} />
    <span class="sn-check__text" class:ariaLabel={Boolean(title)} data-position="north" data-tooltip-encoding="none" aria-label={title ? tooltipText(title) : undefined}>{label}</span>
</label>
