<script lang="ts">
    import { onMount } from "svelte";
    import { t } from "@/i18n";
    import DialogActions from "@/ui/DialogActions.svelte";
    import FormField from "@/ui/FormField.svelte";
    import type { StickyService } from "./service";
    import type { StickyTagIcons } from "./tag-icons";
    import { pickStickyIcon } from "./document-icon";
    import StickyDocumentIcon from "./StickyDocumentIcon.svelte";
    import TagPicker from "./TagPicker.svelte";
    import { isMacPlatform } from "@/utils/platform";
    import { readThrownMessage } from "@/utils/thrown-message";

    let { id, service, tagIcons, onclose }: {
        id: string;
        service: Pick<StickyService, "documentTags" | "updateDocumentTags">;
        tagIcons?: StickyTagIcons;
        onclose: () => void;
    } = $props();

    const saveModifier = isMacPlatform() ? "⌘" : "CTRL";
    let draft = $state.raw<string[]>([]);
    let tags = $state.raw<string[]>([]);
    let loading = $state(true);
    let loaded = $state(false);
    let saving = $state(false);
    let error = $state("");
    let active = true;

    async function load() {
        if (!active) return;
        loading = true;
        error = "";
        try {
            const next = await service.documentTags(id);
            if (!active) return;
            tags = next;
            draft = [...next];
            loaded = true;
        } catch {
            if (active) error = t("sticky.documentTagsLoadError");
        } finally {
            if (active) loading = false;
        }
    }

    async function save() {
        if (!active || !loaded || loading || saving) return;
        saving = true;
        error = "";
        try {
            const original = new Set(tags), selected = new Set(draft);
            const add = draft.filter((tag) => !original.has(tag));
            const remove = tags.filter((tag) => !selected.has(tag));
            if (add.length || remove.length) await service.updateDocumentTags(id, { add, remove });
            if (active) onclose();
        } catch {
            if (active) error = t("sticky.documentTagsSaveError");
        } finally {
            if (active) saving = false;
        }
    }

    function editIcon(anchor: HTMLElement, tag: string) {
        if (!tagIcons) return;
        const store = tagIcons;
        error = "";
        pickStickyIcon(anchor, (icon) => store.set(tag, icon), (cause) => {
            if (active) error = readThrownMessage(cause, t("sticky.failed"));
        });
    }

    onMount(() => {
        void load();
        return () => { active = false; };
    });
</script>

<div class="b3-dialog__content sn-document-tags">
    <section class="sn-document-tags__form">
        <p class="sn-config__hint">{t("sticky.documentTagsHint", { modifier: saveModifier })}</p>
        <TagPicker bind:value={draft} disabled={!loaded || loading || saving} onconfirm={save} />
        {#if tagIcons && tags.length}
            <FormField label={t("sticky.tagIcons")} column>
                <div class="sn-tag-icon-editor">
                    {#each tags as tag (tag)}
                        <button type="button" class="b3-button b3-button--outline" aria-label={t("sticky.tagIcon", { tag })}
                            onclick={(event) => editIcon(event.currentTarget, tag)} disabled={loading || saving}>
                            <StickyDocumentIcon value={$tagIcons?.get(tag)} fallback="iconTags" /><span>{tag}</span>
                        </button>
                    {/each}
                </div>
            </FormField>
        {/if}
        {#if loading}<p role="status">{t("common.loading")}</p>{/if}
        {#if error}
            <p role="alert">{error}</p>
            {#if !loaded}<button type="button" class="b3-button b3-button--text" onclick={() => void load()} disabled={loading}>{t("common.retry")}</button>{/if}
        {/if}
    </section>
</div>

<DialogActions onCancel={onclose} onConfirm={() => void save()} cancelDisabled={saving} confirmDisabled={!loaded || loading || saving} />

<style>
    .sn-document-tags { padding-block-start: 2px; }
    .sn-document-tags__form { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; }
    .sn-tag-icon-editor { display: flex; flex-wrap: wrap; gap: 6px; max-height: 118px; overflow: auto; }
    .sn-tag-icon-editor button { display: inline-flex; align-items: center; gap: 6px; min-width: 0; max-width: 100%; }
    .sn-tag-icon-editor button > span:last-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
