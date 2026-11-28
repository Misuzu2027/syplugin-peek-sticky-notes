<script lang="ts">
    import StickyDocumentIcon from "./StickyDocumentIcon.svelte";
    import type { StickyTagIcons } from "./tag-icons";
    let { tag, store }: { tag: string; store?: StickyTagIcons } = $props();
    const value = $derived($store?.get(tag));
</script>

{#if value}<StickyDocumentIcon {value} fallback="iconTags" />{/if}
