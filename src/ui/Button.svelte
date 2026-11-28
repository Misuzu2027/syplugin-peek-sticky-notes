<script lang="ts">
    let { label, disabled = false, primary = false, onclick }: { label: string; disabled?: boolean; primary?: boolean; onclick: () => void } = $props();
</script>
<button type="button" class="b3-button" class:b3-button--outline={!primary} {disabled} {onclick}>{label}</button>
