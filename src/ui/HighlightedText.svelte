<script lang="ts">
    import { highlightText } from "@/utils/text-search";

    let { text, search = "" }: { text: string; search?: string } = $props();
    const parts = $derived(highlightText(text, search));
</script>

{#each parts as part, index (index)}{#if part.match}<mark>{part.text}</mark>{:else}{part.text}{/if}{/each}
