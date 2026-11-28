<script lang="ts">
    import { t } from "@/i18n";

    import type { TextFieldProps } from "./types";
    import { isClearVisible } from "./value";
    import { tooltipText } from "./tooltip";

    let {
        inputAttrs = {},
        value = $bindable(""),
        type = "text",
        width = "full",
        placeholder = "",
        ariaLabel,
        title,
        disabled = false,
        readOnly = false,
        clearable,
        clearOnEscape = false,
        clearLabel = t("common.clear"),
        autocomplete,
        spellcheck,
        className = "",
        oninput,
        onchange,
        onkeydown,
        onblur,
        onclear,
    }: TextFieldProps = $props();

    let inputEl = $state<HTMLInputElement | null>(null);
    const canClear = $derived(clearable ?? (type !== "date" && type !== "time"));
    const showClear = $derived(isClearVisible(type, value, canClear, disabled || readOnly));

    export function focus(selectAll = false) {
        inputEl?.focus();
        if (selectAll) inputEl?.select();
    }

    function handleInput(event: Event) {
        if (!(event as InputEvent).isComposing) oninput?.((event.currentTarget as HTMLInputElement).value, event as InputEvent);
    }

    function handleChange(event: Event) {
        onchange?.((event.currentTarget as HTMLInputElement).value, event);
    }

    function clear() {
        if (!value || disabled || readOnly || !canClear) return;
        value = "";
        oninput?.("", null);
        onchange?.("", null);
        onclear?.();
        inputEl?.focus();
    }

    function handleKeydown(event: KeyboardEvent) {
        onkeydown?.(event);
        if (event.defaultPrevented || event.isComposing) return;
        if (clearOnEscape && event.key === "Escape" && value) {
            event.preventDefault();
            clear();
        }
    }

    function keepFocus(event: MouseEvent) {
        // 清空不应该先让输入框失焦，否则焦点会跑到按钮上
        event.preventDefault();
    }
</script>

<div class="sn-input-wrap sn-input-wrap--{width} {className}">
    <input
        {...inputAttrs}
        bind:this={inputEl}
        class="b3-text-field sn-input"
        class:sn-input--clearable={showClear}
        class:ariaLabel={Boolean(title)}
        {type}
        bind:value
        {placeholder}
        {disabled}
        readonly={readOnly}
        aria-label={title ? tooltipText(ariaLabel ?? title) : ariaLabel}
        data-position="north"
        data-tooltip-encoding="none"
        autocomplete={autocomplete}
        spellcheck={spellcheck}
        oninput={handleInput}
        oncompositionend={(event) => oninput?.(event.currentTarget.value, null)}
        onchange={handleChange}
        onkeydown={handleKeydown}
        {onblur}
    />
    {#if showClear}
        <button
            type="button"
            class="sn-input__clear ariaLabel"
            aria-label={tooltipText(clearLabel)}
            data-position="north"
            data-tooltip-encoding="none"
            onmousedown={keepFocus}
            onclick={clear}
        >
            <svg><use xlink:href="#iconCloseRound"></use></svg>
        </button>
    {/if}
</div>
