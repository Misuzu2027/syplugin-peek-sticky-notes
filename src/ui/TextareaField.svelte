<script lang="ts">
    import type { TextareaFieldProps } from "./types";
    import { tooltipText } from "./tooltip";

    let {
        value = $bindable(""),
        variant = "default",
        rows = 3,
        placeholder,
        ariaLabel,
        title,
        disabled = false,
        readOnly = false,
        className = "",
        oninput,
        onchange,
        onkeydown,
    }: TextareaFieldProps = $props();

    function handleInput(event: Event) {
        if (!(event as InputEvent).isComposing) oninput?.((event.currentTarget as HTMLTextAreaElement).value, event as InputEvent);
    }

    function handleChange(event: Event) {
        onchange?.((event.currentTarget as HTMLTextAreaElement).value, event);
    }
</script>

<textarea
    class="b3-text-field fn__block sn-textarea sn-textarea--{variant} {className}"
    class:ariaLabel={Boolean(title)}
    bind:value
    {rows}
    {placeholder}
    {disabled}
    readonly={readOnly}
    aria-label={title ? tooltipText(ariaLabel ?? title) : ariaLabel}
    data-position="north"
    data-tooltip-encoding="none"
    oninput={handleInput}
        oncompositionend={(event) => oninput?.(event.currentTarget.value, null)}
    onchange={handleChange}
    {onkeydown}
></textarea>
