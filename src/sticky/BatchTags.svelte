<script lang="ts">
    import { onDestroy, untrack } from "svelte";
    import { t } from "@/i18n";
    import FormField from "@/ui/FormField.svelte";
    import DialogActions from "@/ui/DialogActions.svelte";
    import type { StickyService, StickyBatchResult } from "./service";
    import TagPicker from "./TagPicker.svelte";

    let { ids, service, onclose, onresult }: { ids: string[]; service: Pick<StickyService, "batchAddTags">; onclose: () => void; onresult?: (result: StickyBatchResult) => void } = $props();
    let pending = $state.raw(untrack(() => [...new Set(ids)]));
    let draft = $state.raw<string[]>([]);
    let saving = $state(false);
    let error = $state("");
    let succeeded = $state(0);
    let alive = true;
    onDestroy(() => { alive = false; });
    async function save() {
        if (saving || !pending.length || !draft.length) return;
        saving = true; error = "";
        try {
            const result = await service.batchAddTags(pending, draft);
            if (!alive) return;
            onresult?.(result);
            succeeded += result.succeeded.length;
            pending = result.failed.map((item) => item.id);
            if (!pending.length) onclose();
            else error = t("manager.batchTagsPartial", { success: succeeded, failed: pending.length });
        } catch { if (alive) error = t("sticky.documentTagsSaveError"); }
        finally { if (alive) saving = false; }
    }
</script>

<div class="b3-dialog__content sn-form">
    <section class="sn-form__section">
        <p>{t("manager.batchTagsCount", { count: pending.length })}</p>
        <FormField label={t("sticky.documentTags")} desc={t("manager.batchTagsHint")} column>
            <TagPicker bind:value={draft} disabled={saving} onconfirm={save} />
        </FormField>
        {#if error}<p role="alert">{error}</p>{/if}
    </section>
</div>
<DialogActions onCancel={onclose} onConfirm={() => void save()} cancelDisabled={saving} confirmDisabled={saving || !draft.length || !pending.length} confirmLabel={pending.length && succeeded ? t("manager.retryFailed") : t("common.save")} />
