<script lang="ts">
    import type { NumberFieldProps } from "./types";

    let {
        value = $bindable(null),
        min,
        max,
        step = 1,
        disabled = false,
        ariaLabel,
        className = "",
        oninput,
        onchange,
    }: NumberFieldProps = $props();

    function readValue(event: Event): number | null {
        const input = event.currentTarget as HTMLInputElement;
        return Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : null;
    }

    function handleInput(event: Event) {
        oninput?.(readValue(event), event as InputEvent);
    }

    function handleChange(event: Event) {
        onchange?.(readValue(event), event);
    }
</script>

<input
    type="number"
    class="b3-text-field sn-number {className}"
    bind:value
    {min}
    {max}
    {step}
    {disabled}
    aria-label={ariaLabel}
    oninput={handleInput}
    onchange={handleChange}
/>
