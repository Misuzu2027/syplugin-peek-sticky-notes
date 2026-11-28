<script lang="ts">
    import { t } from "@/i18n";

    import type { DialogActionsProps } from "./types";

    let {
        onCancel,
        onConfirm,
        cancelLabel = t("common.cancel"),
        confirmLabel = t("common.save"),
        cancelDisabled = false,
        confirmDisabled = false,
    }: DialogActionsProps = $props();
</script>

<div class="b3-dialog__action">
    <button class="b3-button b3-button--cancel" onclick={onCancel} disabled={cancelDisabled}>{cancelLabel}</button>
    <div class="fn__space"></div>
    <button class="b3-button b3-button--text" onclick={onConfirm} disabled={confirmDisabled}>{confirmLabel}</button>
</div>
