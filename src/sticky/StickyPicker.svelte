<script lang="ts">
    import type { PluginContext } from "@/context";
    import { t } from "@/i18n";
    import StickyList from "./StickyList.svelte";
    import { watchSurfaceColor } from "./surface-color";
    let { ctx, floating = false, onClose }: { ctx: PluginContext; floating?: boolean; onClose: () => void } = $props();
    const nativeChrome = $derived(floating && ctx.sticky.windows.supported && location.pathname.endsWith("/window.html"));
    function nativeSurface(element: HTMLElement) {
        if (!nativeChrome) return;
        const windows = ctx.sticky.windows;
        return watchSurfaceColor(element, (color) => windows.surfaceColor("picker", color));
    }
</script>

<div class="sn-sticky-picker" data-window-chrome={nativeChrome} {@attach nativeSurface}>
    <header class={nativeChrome ? "sn-sticky__caption" : "sn-sticky__bar"} data-native={nativeChrome}><strong class="sn-sticky__title">{t("sticky.label")}</strong>{#if !nativeChrome}<button class="b3-button b3-button--text" onclick={onClose}>{t("sticky.close")}</button>{/if}</header>
    <StickyList {ctx} chooser {onClose} />
</div>
