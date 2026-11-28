<script lang="ts">
    import { tooltipText } from "./tooltip";
    import type { FormFieldProps } from "./types";

    let {
        label,
        desc,
        variant = "form",
        column = false,
        labelRatio,
        align = "center",
        controlClass = "",
        children,
    }: FormFieldProps = $props();
</script>

<div
    class="sn-field"
    style:--sn-label-width={labelRatio === undefined ? undefined : `${labelRatio * 100}%`}
    class:sn-field--form={variant === "form"}
    class:sn-field--setting={variant === "setting"}
    class:sn-field--column={column}
    class:sn-field--start={align === "start"}
>
    <div class="sn-field__label">
        <div class="sn-field__title ariaLabel" data-position="north" data-tooltip-encoding="none" aria-label={tooltipText(label)}>{label}</div>
        {#if desc}
            <div class="sn-field__desc">{desc}</div>
        {/if}
    </div>
    <div class="sn-field__control {controlClass}">
        {@render children()}
    </div>
</div>
