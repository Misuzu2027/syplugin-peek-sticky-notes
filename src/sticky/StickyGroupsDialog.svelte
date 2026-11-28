<script lang="ts">
    import { onDestroy, tick } from "svelte";
    import { createSubscriber } from "svelte/reactivity";
    import { fromStore } from "svelte/store";
    import { showMessage } from "siyuan";
    import { t } from "@/i18n";
    import { readThrownMessage } from "@/utils/thrown-message";
    import Button from "@/ui/Button.svelte";
    import DialogActions from "@/ui/DialogActions.svelte";
    import FormField from "@/ui/FormField.svelte";
    import MenuButton from "@/ui/MenuButton.svelte";
    import SelectField from "@/ui/SelectField.svelte";
    import TextField from "@/ui/TextField.svelte";
    import type { StickyGroup, StickyGroupEntry, StickyGroups } from "./groups";
    import type { StickySurfaceKind } from "./management";
    import type { StickyWindows } from "./windows";

    type GroupWindows = Pick<StickyWindows, "supported" | "subscribe" | "captureGroup" | "openGroup">;
    type Edit = { action: "create"; entries: StickyGroupEntry[] }
        | { action: "open" | "rename" | "remove"; group: StickyGroup }
        | { action: "replace"; group: StickyGroup; entries: StickyGroupEntry[] };

    let { groups, windows, onclose }: { groups: StickyGroups; windows: GroupWindows; onclose: () => void } = $props();
    const saved = $derived(fromStore(groups));
    const observeWindows = $derived(createSubscriber((update) => windows.subscribe(update)));
    const surfaces = $derived<StickySurfaceKind[]>(windows.supported ? ["desktop", "in-app"] : ["in-app"]);
    const openWindows = $derived.by(() => { observeWindows(); return windows.captureGroup(); });
    const canCapture = $derived(openWindows.some(({ surface }) => surfaces.includes(surface)));
    const editHeading = $props.id();
    let edit = $state.raw<Edit>();
    let name = $state("");
    let scope = $state<StickySurfaceKind>("in-app");
    let destination = $state<StickySurfaceKind>("in-app");
    let busy = $state(false);
    let error = $state("");
    let message = $state("");
    let content: HTMLDivElement;
    let alive = true;

    const snapshot = $derived(edit && "entries" in edit ? edit.entries : []);
    const selectedEntries = $derived(snapshot.filter(({ surface }) => surface === scope));
    const saveOptions = $derived(surfaces.map((surface) => {
        const count = snapshot.filter((entry) => entry.surface === surface).length;
        return { value: surface, label: t("groups.scopeCount", { location: locationLabel(surface), count }), disabled: !count };
    }));
    const openOptions = $derived(surfaces.map((value) => ({ value, label: locationLabel(value) })));
    const cannotConfirm = $derived(busy || !!edit && (
        (edit.action === "create" || edit.action === "rename") && !name.trim()
        || "entries" in edit && !selectedEntries.length
    ));

    onDestroy(() => { alive = false; });

    function locationLabel(surface: StickySurfaceKind) { return t(`manager.view.${surface}`); }

    function counts(entries: readonly StickyGroupEntry[]) {
        const desktop = entries.filter((entry) => entry.surface === "desktop").length;
        return t("groups.members", { desktop, inApp: entries.length - desktop });
    }

    async function run(action: () => Promise<void>) {
        if (busy) return;
        busy = true; error = ""; message = "";
        try { await action(); }
        catch (cause) { if (alive) error = readThrownMessage(cause, t("sticky.failed")); }
        finally { if (alive) busy = false; }
    }

    function begin(next: Edit) {
        if (busy || edit) return;
        if ("entries" in next) {
            const available = surfaces.filter((surface) => next.entries.some((entry) => entry.surface === surface));
            if (!available.length) { error = t("groups.empty"); return; }
            const original = next.action === "replace" ? next.group.entries[0].surface : undefined;
            scope = available.find((surface) => surface === original) ?? available[0];
        }
        if (next.action === "open") destination = windows.supported ? next.group.entries[0].surface : "in-app";
        name = next.action === "rename" ? next.group.name : "";
        error = ""; message = "";
        edit = next;
        void tick().then(() => {
            if (!alive || edit !== next) return;
            const field = content.querySelector<HTMLElement>("input:not(:disabled), button.sn-select:not(:disabled)");
            if (field) {
                field.focus({ preventScroll: true });
                if (field instanceof HTMLInputElement) field.select();
            } else content.querySelector<HTMLElement>(".group-edit")?.focus({ preventScroll: true });
        });
    }

    function finishEdit() {
        const finished = edit;
        edit = undefined;
        error = "";
        void tick().then(() => {
            if (!alive) return;
            const row = finished && "group" in finished && [...content.querySelectorAll<HTMLElement>("[data-group-id]")]
                .find((item) => item.dataset.groupId === finished.group.id);
            const control = row ? row.querySelector<HTMLElement>(finished?.action === "open" ? ".group-open button" : '[aria-haspopup="menu"]')
                : content.querySelector<HTMLElement>(".group-save button:not(:disabled)");
            (control ?? content.querySelector<HTMLElement>("button:not(:disabled)") ?? content).focus({ preventScroll: true });
        });
    }

    async function openGroup(group: StickyGroup, target: StickySurfaceKind) {
        const entries = group.entries.map(({ id }) => ({ id, surface: target }));
        const result = await windows.openGroup(entries);
        if (!alive) return;
        if (!result.skipped && !result.failed) {
            showMessage(t("groups.openSuccess", { name: group.name }));
            onclose();
        } else {
            const resultText = t("groups.openResult", { name: group.name, ...result });
            if (result.failed) error = resultText;
            else message = resultText;
        }
    }

    function applyEdit() {
        if (!edit || cannotConfirm) return;
        const current = edit;
        const draft = name.trim();
        const entries = selectedEntries;
        const target = destination;
        void run(async () => {
            if (current.action === "open") { await openGroup(current.group, target); return; }
            if (current.action === "create") await groups.create(draft, entries);
            else if (current.action === "rename") await groups.rename(current.group.id, draft);
            else if (current.action === "replace") await groups.replace(current.group.id, entries);
            else await groups.remove(current.group.id);
            if (!alive) return;
            finishEdit();
            const changedName = current.action === "create" || current.action === "rename" ? draft : current.group.name;
            message = t(current.action === "remove" ? "groups.removed" : "groups.saved", { name: changedName });
        });
    }

    function editKeydown(event: KeyboardEvent) {
        if (event.key === "Enter" && !event.isComposing) { event.preventDefault(); applyEdit(); }
    }
</script>

<div class="b3-dialog__content group-content" bind:this={content} aria-busy={busy} tabindex="-1">
    {#if edit}
        <section class="group-edit" aria-labelledby={editHeading} tabindex="-1">
            <h3 id={editHeading}>{edit.action === "create" ? t("groups.saveCurrent") : t(`groups.${edit.action}Title`, { name: edit.group.name })}</h3>
            {#if edit.action === "remove"}
                <p>{t("groups.removeConfirm")}</p>
            {:else}
                <div class="group-fields">
                    {#if edit.action === "create" || edit.action === "rename"}
                        <FormField label={t("groups.name")} column>
                            <TextField bind:value={name} disabled={busy} ariaLabel={t("groups.name")} autocomplete="off" onkeydown={editKeydown} />
                        </FormField>
                    {/if}
                    {#if "entries" in edit}
                        <FormField label={t("groups.saveScope")} column>
                            <SelectField value={scope} options={saveOptions} disabled={busy} ariaLabel={t("groups.saveScope")} onchange={(value) => { scope = value; }} />
                        </FormField>
                    {:else if edit.action === "open"}
                        <FormField label={t("groups.openDestination")} column>
                            <SelectField value={destination} options={openOptions} disabled={busy} ariaLabel={t("groups.openDestination")} onchange={(value) => { destination = value; }} />
                        </FormField>
                    {/if}
                </div>
            {/if}
        </section>
    {:else}
        <div class="group-current">
            <div>
                <strong>{t("groups.currentWindows")}</strong>
                <p class="group-meta">{counts(openWindows)}</p>
            </div>
            <div class="group-save">
                <Button label={t("groups.saveCurrent")} primary disabled={busy || !canCapture}
                    onclick={() => begin({ action: "create", entries: windows.captureGroup() })} />
            </div>
        </div>
        {#if saved.current.length}
            <ul class="group-list" aria-label={t("groups.title")}>
                {#each saved.current as group (group.id)}
                    <li class="group-card" data-group-id={group.id}>
                        <div class="group-title">
                            <strong>{group.name}</strong>
                            <span class="group-meta">{counts(group.entries)}</span>
                        </div>
                        <div class="group-tools">
                            <div class="group-open"><Button label={t("groups.open")} disabled={busy} onclick={() => begin({ action: "open", group })} /></div>
                            <MenuButton label={t("groups.actions", { name: group.name })} disabled={busy} items={[
                                { label: t("groups.rename"), select: () => begin({ action: "rename", group }) },
                                { label: t("groups.replace"), disabled: !canCapture, select: () => begin({ action: "replace", group, entries: windows.captureGroup() }) },
                                { label: t("groups.remove"), select: () => begin({ action: "remove", group }) },
                            ]} />
                        </div>
                    </li>
                {/each}
            </ul>
        {:else}<p class="group-empty">{t("groups.noSaved")}</p>{/if}
    {/if}
    {#if error}<p class="group-error" role="alert">{error}</p>{/if}
    {#if message}<p class="group-feedback" role="status">{message}</p>{/if}
</div>
{#if edit}
    <DialogActions onCancel={finishEdit} onConfirm={applyEdit}
        confirmLabel={t(edit.action === "open" ? "groups.open" : edit.action === "remove" ? "groups.remove" : "common.save")}
        cancelDisabled={busy} confirmDisabled={cannotConfirm} />
{:else}
    <div class="b3-dialog__action"><Button label={t("common.close")} onclick={onclose} /></div>
{/if}

<style>
    .group-content { --group-control-height: 32px; --sn-dropdown-height: var(--group-control-height); display: flex; flex-direction: column; gap: 14px; padding: 16px; }
    .group-current { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px 16px; }
    .group-current strong, .group-title strong { font-size: 13px; font-weight: 650; line-height: 1.45; }
    .group-meta, .group-empty, .group-edit p { color: var(--b3-theme-on-surface-light); font-size: 12px; line-height: 1.55; }
    .group-content p { margin: 0; }
    .group-current .group-meta { margin-top: 2px; }
    .group-content :global(.b3-button), .group-content :global(.sn-menu-button),
    .group-content :global(.b3-text-field) {
        box-sizing: border-box;
        height: var(--group-control-height);
        min-height: var(--group-control-height);
    }
    .group-content :global(.sn-menu-button) { width: var(--group-control-height); }
    .group-content + :global(.b3-dialog__action) :global(.b3-button) { box-sizing: border-box; min-height: 32px; }
    .group-list { margin: 0; padding: 0; border: 1px solid var(--b3-border-color); border-radius: var(--b3-border-radius); list-style: none; }
    .group-card { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 12px; padding: 10px 12px; }
    .group-card + .group-card { border-top: 1px solid var(--b3-border-color); }
    .group-title { display: grid; gap: 2px; overflow-wrap: anywhere; }
    .group-tools { display: flex; align-items: center; gap: 8px; }
    .group-empty { padding: 12px; border: 1px dashed var(--b3-border-color); border-radius: var(--b3-border-radius); }
    .group-edit { display: grid; gap: 14px; }
    .group-edit h3 { margin: 0; font-size: 14px; line-height: 1.45; overflow-wrap: anywhere; }
    .group-fields { display: grid; gap: 12px; }
    .group-fields :global(.sn-field) { min-height: 0; gap: 6px; padding: 0; border: 0; }
    .group-error { color: var(--b3-theme-error); }
    .group-feedback { color: var(--b3-theme-primary); }
    .group-error, .group-feedback { font-size: 12px; line-height: 1.55; }
</style>
