<script lang="ts">
    import { stickyIcon } from "./icon-value";
    let { value, fallback = "iconFile" }: { value?: string; fallback?: "iconFile" | "iconTags" } = $props();
    let imageFailed = $state<string>();
    const icon = $derived(stickyIcon(value));
</script>

{#if icon?.src && icon.src !== imageFailed}
    <img class="sn-document-icon" src={icon.src} alt="" referrerpolicy="no-referrer" onerror={(event) => { imageFailed = event.currentTarget.getAttribute("src") ?? undefined; }} />
{:else if icon?.text}
    <span class="sn-document-emoji" aria-hidden="true">{icon.text}</span>
{:else}
    <svg aria-hidden="true"><use href={`#${fallback}`} /></svg>
{/if}

<style>
    .sn-document-icon { width: 1em; height: 1em; object-fit: contain; }
    .sn-document-emoji { line-height: 1; font-family: "Segoe UI Emoji", "Apple Color Emoji", sans-serif; }
</style>
