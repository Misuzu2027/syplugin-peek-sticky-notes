<script lang="ts">
    import { t } from "@/i18n";
    import type { Companion, StickyNote } from "./model";
    import CompanionPicker from "./CompanionPicker.svelte";

    let { note, disabled, onchange, openDialog }: {
        note: StickyNote; disabled: boolean; onchange: (value?: Companion) => void; openDialog: () => void;
    } = $props();
    const id = $props.id();
    let anchor: HTMLButtonElement;
    let panel: HTMLDivElement;
    let open = $state(false);

    $effect(() => {
        if (!open) return;
        const position = () => {
            const rect = anchor.getBoundingClientRect();
            panel.style.left = Math.max(6, Math.min(rect.left, innerWidth - panel.offsetWidth - 6)) + "px";
            const top = rect.bottom + panel.offsetHeight + 6 > innerHeight ? rect.top - panel.offsetHeight - 4 : rect.bottom + 4;
            panel.style.top = Math.max(6, top) + "px";
        };
        position();
        panel.querySelector<HTMLElement>("button[aria-pressed=true]")?.focus({ preventScroll: true });
        const size = new ResizeObserver(position);
        size.observe(panel);
        size.observe(anchor);
        const visibility = new IntersectionObserver(([entry]) => {
            if (entry && !entry.isIntersecting && panel?.isConnected && panel.matches(":popover-open")) panel.hidePopover();
        });
        visibility.observe(anchor);
        window.addEventListener("scroll", position, true);
        window.addEventListener("resize", position);
        return () => {
            size.disconnect();
            visibility.disconnect();
            window.removeEventListener("scroll", position, true);
            window.removeEventListener("resize", position);
        };
    });

    function apply(value?: Companion) {
        if (disabled || !panel.matches(":popover-open")) return;
        panel.hidePopover();
        anchor.focus({ preventScroll: true });
        onchange(value);
    }
</script>

<button bind:this={anchor} type="button" class="sn-manager-action sn-manager-icon ariaLabel" aria-label={t("sticky.companion")}
    {disabled} aria-haspopup="dialog" aria-expanded={open} aria-controls={id} popovertarget={id}
    onclick={() => { if (typeof panel.showPopover !== "function") openDialog(); }}>
    <svg aria-hidden="true"><use href="#iconStickyCompanion" /></svg>
</button>
<div bind:this={panel} {id} class="sn-card-picker" hidden={!open} popover="auto" role="dialog" tabindex="-1" aria-label={t("sticky.companion")}
    onbeforetoggle={(event) => open = event.newState === "open"} oncontextmenu={(event) => event.stopPropagation()}>
    {#if open}<CompanionPicker color={note.color} selected={note.companion} {disabled} onchange={apply} />{/if}
</div>
