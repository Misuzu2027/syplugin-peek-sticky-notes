<script lang="ts">
    import { untrack } from "svelte";
    import { listNotebooks, type NotebookInfo } from "@/kernel";
    import { t } from "@/i18n";
    import type { StickyContext } from "./context";
    import type { StickyTarget } from "./model";
    import { readThrownMessage } from "@/utils/thrown-message";
    import Button from "@/ui/Button.svelte";
    import FormField from "@/ui/FormField.svelte";
    import SelectField from "@/ui/SelectField.svelte";
    import StickyParentPicker from "./StickyParentPicker.svelte";
    import { openTargetNotebook, readStickyParent, type StickyParentDocument } from "./target";

    let { sticky }: { sticky: StickyContext } = $props();
    let target = $state<StickyTarget>(untrack(() => ({ ...sticky.service.target.get() })));
    let notebooks = $state.raw<NotebookInfo[]>([]);
    let selected = $state.raw<StickyParentDocument>();
    let loading = $state(true);
    let parentMissing = $state(false);
    let error = $state("");
    let saved = $state(false);
    let busy = $state(false);
    const notebook = $derived(openTargetNotebook(notebooks, target.notebook));
    const notebookOptions = $derived([{ value: "", label: t("sticky.useDefaultLocation") },
        ...notebooks.filter((item) => !item.closed).map((item) => ({ value: item.id, label: item.name })),
        ...(target.notebook && !notebook ? [{ value: target.notebook, label: t("sticky.notebookUnavailable"), disabled: true }] : [])]);

    function load(initial: StickyTarget) {
        let alive = true;
        void listNotebooks().then(async (items) => {
            if (!alive) return;
            notebooks = items;
            if (!initial.parentId) return;
            const parent = openTargetNotebook(items, initial.notebook) ? await readStickyParent(initial.notebook, initial.parentId) : undefined;
            if (!alive) return;
            selected = parent;
            parentMissing = !parent;
        }).catch((cause) => { if (alive) error = readThrownMessage(cause, t("sticky.failed")); })
            .finally(() => { if (alive) loading = false; });
        return () => { alive = false; };
    }

    function selectParent(document?: StickyParentDocument) {
        selected = document;
        target.parentId = document?.id ?? "";
        parentMissing = false;
        saved = false;
        error = "";
    }

    async function saveTarget() {
        busy = true; error = ""; saved = false;
        try {
            const next = { ...target };
            if (next.notebook && !openTargetNotebook(await listNotebooks(), next.notebook)) throw new Error(t("sticky.notebookUnavailable"));
            if (next.parentId) {
                selected = await readStickyParent(next.notebook, next.parentId);
                parentMissing = !selected;
                if (parentMissing) throw new Error(t("sticky.parentUnavailable"));
            }
            await sticky.service.target.update(next);
            saved = true;
        } catch (e) { error = readThrownMessage(e, t("sticky.failed")); }
        finally { busy = false; }
    }
</script>

<div class="sn-settings-target" {@attach () => load(sticky.service.target.get())}>
    <FormField variant="setting" label={t("sticky.notebook")}>
        <SelectField value={target.notebook} options={notebookOptions} disabled={busy || loading} ariaLabel={t("sticky.notebook")}
            onchange={(value) => { target.notebook = value; selectParent(); }} />
    </FormField>
    <FormField variant="setting" column label={t("sticky.parent")} desc={t("sticky.parentHint")}>
        {#key target.notebook}
            <StickyParentPicker notebook={notebook?.id ?? ""} notebookName={notebook?.name}
                {selected} unavailable={parentMissing} disabled={busy || loading || !notebook} onchange={selectParent} />
        {/key}
    </FormField>
    {#if !loading && parentMissing && notebook}
        <p class="sn-settings-page__feedback" role="status">{t("sticky.parentFallback")}</p>
    {:else if !loading && target.notebook && !notebook && !error}
        <p class="sn-settings-page__feedback" role="status">{t("sticky.notebookFallback")}</p>
    {/if}
    <div class="sn-settings-page__actions">
        {#if saved}<p class="sn-settings-page__feedback" role="status">{t("sticky.targetSaved")}</p>{/if}
        <Button label={busy ? t("common.loading") : t("sticky.saveTarget")} primary disabled={busy || loading || !!target.notebook && !notebook || parentMissing}
            onclick={saveTarget} />
    </div>
    {#if error}<p class="sn-settings-page__error" role="alert">{error}</p>{/if}
</div>
