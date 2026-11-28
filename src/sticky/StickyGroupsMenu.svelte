<script lang="ts">
    import { onDestroy } from "svelte";
    import { svelteDialog } from "@/libs/dialog";
    import { t } from "@/i18n";
    import type { StickyContext } from "./context";
    import StickyGroupsDialog from "./StickyGroupsDialog.svelte";

    let { sticky }: { sticky: StickyContext } = $props();
    let closeDialog: (() => void) | undefined;

    function open() {
        if (!sticky.groups || closeDialog) return;
        const { groups, windows } = sticky;
        const dialog = svelteDialog({
            title: t("groups.title"),
            width: "min(560px, calc(100vw - 32px))",
            component: StickyGroupsDialog,
            props: { groups, windows, onclose: () => closeDialog?.() },
            callback: () => { closeDialog = undefined; },
        });
        closeDialog = dialog.close;
    }

    onDestroy(() => closeDialog?.());
</script>

{#if sticky.groups}<button type="button" class="sn-manager-header-button" onclick={open}>{t("groups.title")}</button>{/if}
