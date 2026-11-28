<script lang="ts">
    import { fromStore } from "svelte/store";
    import type { PluginContext } from "./context";
    import { t } from "./i18n";
    import { readThrownMessage } from "./utils/thrown-message";
    import { STICKY_COLORS, COMPANIONS, PAPER_COLORS, type RestorePolicy } from "./sticky/model";
    import type { StickySurfaceKind } from "./sticky/management";
    import { expandStickyTitleTemplate } from "./sticky/title-template";
    import { companionPortrait } from "./sticky/companion-portrait";
    import RotationChoices from "./sticky/RotationChoices.svelte";
    import StickySettings from "./sticky/StickySettings.svelte";
    import FormField from "./ui/FormField.svelte";
    import NumberField from "./ui/NumberField.svelte";
    import SelectField from "./ui/SelectField.svelte";
    import SwitchField from "./ui/SwitchField.svelte";
    import TextField from "./ui/TextField.svelte";
    import { LIBRARY_PAGE_SIZES, type DeviceSettings } from "./settings";
    import "./settings-ui.scss";

    let { ctx }: { ctx: PluginContext } = $props();
    const pageId = $props.id();
    type Section = "create" | "appearance" | "library" | "windows";
    let activeSection = $state<Section>("create");
    const sections = $derived([
        { id: "create", label: t("sticky.create"), icon: "iconAdd" },
        { id: "appearance", label: t("sticky.appearance"), icon: "iconTheme" },
        { id: "library", label: t("manager.library"), icon: "iconFolder" },
        ...(!ctx.sticky.windows.mobile
            ? [{ id: "windows", label: t("manager.windows"), icon: "iconStickyNotesManager" } as const]
            : []),
    ] as const);
    const device = $derived(fromStore<DeviceSettings>(ctx.settings));
    const settings = $derived(device.current);
    const groupStore = $derived(ctx.sticky.groups && fromStore(ctx.sticky.groups));
    const groups = $derived(groupStore?.current ?? []);
    let settingsError = $state("");
    let titleTemplateError = $state("");
    const colors = $derived(STICKY_COLORS.map((value) => ({ value, label: t(`sticky.color.${value}`), swatch: value })));
    const restorePolicies: RestorePolicy[] = ["all", "group", "pinned", "none"];
    const restore = $derived(restorePolicies.map((value) => ({
        value, label: t(`sticky.policy.${value}`),
        disabled: value === "pinned" && !ctx.sticky.windows.supported && settings.stickyRestore !== value,
    })));
    const selectedGroupMissing = $derived(Boolean(settings.stickyRestoreGroup)
        && !groups.some((group) => group.id === settings.stickyRestoreGroup));
    const restoreGroups = $derived([
        { value: "", label: t("sticky.startupGroupChoose"), disabled: true },
        ...(selectedGroupMissing ? [{ value: settings.stickyRestoreGroup, label: t("sticky.startupGroupMissing"), disabled: true }] : []),
        ...groups.map((group) => ({ value: group.id, label: group.name })),
    ]);
    const surfaceOrder: { value: StickySurfaceKind; label: string }[] = [
        { value: "desktop", label: t("sticky.managerSurfaceOrder.desktop") },
        { value: "in-app", label: t("sticky.managerSurfaceOrder.in-app") },
    ];

    function update(patch: Partial<DeviceSettings>) {
        try { ctx.settings.update(patch); settingsError = ""; }
        catch (cause) { settingsError = readThrownMessage(cause, t("sticky.failed")); }
    }

    function saveTitleTemplate(value: string) {
        const template = value.trim();
        try {
            if (template) expandStickyTitleTemplate(template);
            ctx.settings.update({ stickyTitleTemplate: template });
            titleTemplateError = "";
        } catch (cause) { titleTemplateError = readThrownMessage(cause, t("sticky.failed")); }
    }

</script>

<div class="sn-settings-page">
    <nav class="sn-settings-page__nav" aria-label={t("sticky.settings")}>
        {#each sections as section (section.id)}
            <button type="button" class="sn-settings-page__nav-item"
                aria-current={activeSection === section.id ? "true" : undefined}
                aria-controls={`${pageId}-${section.id}`} onclick={() => { activeSection = section.id; }}>
                <svg aria-hidden="true"><use href={`#${section.icon}`} /></svg>
                <span>{section.label}</span>
            </button>
        {/each}
    </nav>

    <div class="sn-settings-page__content">
        <section class="sn-settings-page__section" id={`${pageId}-create`}
            aria-labelledby={`${pageId}-create-heading`} hidden={activeSection !== "create"}>
            <header class="sn-settings-page__heading">
                <h2 id={`${pageId}-create-heading`}>{t("sticky.create")}</h2>
            </header>
            <FormField variant="setting" column label={t("sticky.titleTemplate")} desc={t("sticky.titleTemplateHint")}>
                <TextField value={settings.stickyTitleTemplate} placeholder={t("sticky.newTitleTemplate")}
                    ariaLabel={t("sticky.titleTemplate")} spellcheck={false} autocomplete="off"
                    inputAttrs={{ "aria-invalid": Boolean(titleTemplateError),
                        "aria-describedby": titleTemplateError ? `${pageId}-title-template-error` : undefined }}
                    onchange={saveTitleTemplate} />
                {#if titleTemplateError}
                    <p class="sn-settings-page__error" id={`${pageId}-title-template-error`} role="alert">{titleTemplateError}</p>
                {/if}
            </FormField>
            <h3 class="sn-settings-page__subheading">{t("sticky.saveLocation")}</h3>
            <StickySettings sticky={ctx.sticky} />
        </section>
        <section class="sn-settings-page__section" id={`${pageId}-appearance`}
            aria-labelledby={`${pageId}-appearance-heading`} hidden={activeSection !== "appearance"}>
            <header class="sn-settings-page__heading">
                <h2 id={`${pageId}-appearance-heading`}>{t("sticky.appearance")}</h2>
                <p class="sn-settings-page__hint">{t("sticky.appearanceDefaultsHint")}</p>
            </header>
            <RotationChoices title={t("sticky.rotateColors")} items={PAPER_COLORS} queue={settings.colorQueue}
                enabled={settings.stickyRotateColors} ontoggle={(stickyRotateColors) => update({ stickyRotateColors })}
                label={(id) => t(`sticky.color.${id}`)} onchange={(colorQueue) => update({ colorQueue })}>
                {#snippet visual(id)}<i class="rotation-swatch sn-sticky-paper" data-color={id}></i>{/snippet}
            </RotationChoices>
            {#if !settings.stickyRotateColors}
                <FormField variant="setting" label={t("sticky.defaultColor")}>
                    <SelectField value={settings.stickyColor} options={colors} ariaLabel={t("sticky.defaultColor")}
                        onchange={(value) => update({ stickyColor: value })} />
                </FormField>
            {/if}
            <RotationChoices title={t("sticky.rotateCompanions")} items={COMPANIONS} queue={settings.companionQueue} portraits
                enabled={settings.rotateCompanions} ontoggle={(rotateCompanions) => update({ rotateCompanions })}
                label={(id) => t(`sticky.companion.${id}`)} onchange={(companionQueue) => update({ companionQueue })}>
                {#snippet visual(id)}<img class="rotation-portrait" width="44" height="32" src={companionPortrait(id)} alt="" />{/snippet}
            </RotationChoices>
            {#if !ctx.sticky.windows.mobile}
                <FormField variant="setting" label={t("sticky.fontSize")}>
                    <NumberField value={settings.stickyFontSize} min={10} max={32} ariaLabel={t("sticky.fontSize")}
                        onchange={(value) => { if (value !== null) update({ stickyFontSize: value }); }} />
                </FormField>
            {/if}
        </section>
        <section class="sn-settings-page__section" id={`${pageId}-library`}
            aria-labelledby={`${pageId}-library-heading`} hidden={activeSection !== "library"}>
            <header class="sn-settings-page__heading">
                <h2 id={`${pageId}-library-heading`}>{t("manager.library")}</h2>
            </header>
            <FormField variant="setting" label={t("sticky.libraryPageSize")}>
                <SelectField value={String(settings.libraryPageSize)} ariaLabel={t("sticky.libraryPageSize")}
                    options={LIBRARY_PAGE_SIZES.map((size) => ({ value: String(size), label: t("manager.results", { count: size }) }))}
                    onchange={(value) => update({ libraryPageSize: Number(value) })} />
            </FormField>
            {#if ctx.sticky.windows.supported}
                <FormField variant="setting" label={t("sticky.managerSurfaceOrder")} desc={t("sticky.managerSurfaceOrderHint")}>
                    <SelectField value={settings.managerSurfaceFirst} options={surfaceOrder} ariaLabel={t("sticky.managerSurfaceOrder")}
                        onchange={(value) => update({ managerSurfaceFirst: value })} />
                </FormField>
            {/if}
        </section>
        {#if !ctx.sticky.windows.mobile}
            <section class="sn-settings-page__section" id={`${pageId}-windows`}
                aria-labelledby={`${pageId}-windows-heading`} hidden={activeSection !== "windows"}>
                <header class="sn-settings-page__heading">
                    <h2 id={`${pageId}-windows-heading`}>{t("manager.windows")}</h2>
                </header>
                {#if ctx.sticky.windows.supported}
                    <FormField variant="setting" label={t("sticky.defaultPin")}>
                        <SwitchField checked={settings.stickyAlwaysOnTop} ariaLabel={t("sticky.defaultPin")} onchange={(checked) => update({ stickyAlwaysOnTop: checked })} />
                    </FormField>
                {/if}
                <FormField variant="setting" label={t("sticky.defaultRestore")} desc={t("sticky.restoreHint")}>
                    <SelectField value={settings.stickyRestore} options={restore} ariaLabel={t("sticky.defaultRestore")}
                        onchange={(value) => update({ stickyRestore: value })} />
                </FormField>
                {#if settings.stickyRestore === "group"}
                    <FormField variant="setting" label={t("sticky.startupGroup")}
                        desc={t(groups.length ? "sticky.startupGroupHint" : "sticky.startupGroupEmpty")}>
                        <SelectField value={settings.stickyRestoreGroup} options={restoreGroups} disabled={!groups.length}
                            ariaLabel={t("sticky.startupGroup")} onchange={(value) => update({ stickyRestoreGroup: value })} />
                    </FormField>
                {/if}
            </section>
        {/if}
        {#if settingsError}<p class="sn-settings-page__error" role="alert">{settingsError}</p>{/if}
    </div>
    {#if ctx.sticky.windows.supported}
        <footer class="sn-settings-page__shortcut-hint">{t("sticky.shortcutsHint")}</footer>
    {/if}
</div>

<style>
    .rotation-portrait { max-width:100%; object-fit:contain; }
    .rotation-swatch { flex:none; width: 16px; height: 13px; border: 1px solid var(--sticky-paper-border); background: var(--sticky-paper); border-radius: 4px; }
</style>
