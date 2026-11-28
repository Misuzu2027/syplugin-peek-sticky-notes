<script lang="ts">
    import type { Snippet } from "svelte";
    import { tooltipText } from "./tooltip";

    let { label, swatch, ariaLabel, title, className = "", block = true, active = false, disabled = false, children }: {
        label: string;
        swatch?: string;
        ariaLabel?: string;
        title?: string;
        className?: string;
        block?: boolean;
        active?: boolean;
        disabled?: boolean;
        children: Snippet<[() => void]>;
    } = $props();

    const id = $props.id();
    const maxMenuHeight = 320;
    let anchor = $state<HTMLButtonElement>();
    let popup = $state<HTMLDivElement>();
    let open = $state(false);

    function supportsPopover(element: HTMLElement) {
        return typeof element.showPopover === "function" && typeof element.hidePopover === "function";
    }

    function position() {
        if (!anchor || !popup || !open) return;
        const rect = anchor.getBoundingClientRect();
        const margin = 8;
        const gap = 4;
        popup.style.minWidth = `${Math.min(rect.width, Math.max(0, window.innerWidth - 2 * margin))}px`;
        const below = Math.max(0, window.innerHeight - rect.bottom - gap - margin);
        const above = Math.max(0, rect.top - gap - margin);
        const flip = Math.min(maxMenuHeight, popup.scrollHeight + 2) > below && above > below;
        popup.style.maxHeight = `${Math.min(maxMenuHeight, flip ? above : below)}px`;
        popup.style.left = `${Math.max(margin, Math.min(rect.left, window.innerWidth - popup.offsetWidth - margin))}px`;
        popup.style.top = `${Math.max(margin, flip ? rect.top - gap - popup.offsetHeight : rect.bottom + gap)}px`;
    }

    function buttons() {
        return [...(popup?.querySelectorAll<HTMLButtonElement>('button[role^="menuitem"]:not(:disabled)') ?? [])];
    }

    function focusOption(element?: HTMLElement) {
        element?.focus({ preventScroll: true });
        element?.scrollIntoView?.({ block: "nearest" });
    }

    function close(restoreFocus: boolean) {
        if (!open || !popup) return;
        open = false;
        if (supportsPopover(popup)) popup.hidePopover();
        else popup.hidden = true;
        if (restoreFocus) anchor?.focus({ preventScroll: true });
    }

    function show(edge?: "first" | "last") {
        if (disabled || open || !anchor || !popup) return;
        open = true;
        const portal = anchor.closest("[popover]") ?? document.body;
        if (supportsPopover(popup)) {
            popup.showPopover();
            // Chromium can fail to lay out a reopened popover inside a size container after resizing.
            if (anchor.offsetWidth > 0 && popup.offsetWidth === 0 && popup.parentElement !== portal) {
                popup.hidePopover();
                portal.append(popup);
                popup.showPopover();
            }
        } else {
            portal.append(popup);
            popup.hidden = false;
        }
        position();
        const options = buttons();
        const selected = options.find((item) => item.getAttribute("role") === "menuitemradio" && item.getAttribute("aria-checked") === "true");
        if (edge === "last") focusOption(options[options.length - 1] ?? popup);
        else focusOption((edge === "first" ? options[0] : selected ?? options[0]) ?? popup);
    }

    function triggerKeys(event: KeyboardEvent) {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            event.stopPropagation();
            show(event.key === "ArrowDown" ? "first" : "last");
        }
    }

    function menuKeys(event: KeyboardEvent) {
        if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            close(true);
            return;
        }
        if (event.key === "Tab") {
            close(true);
            return;
        }
        const options = buttons();
        if (!options.length) return;
        const current = options.findIndex((item) => item === document.activeElement);
        if (!event.isComposing && !event.ctrlKey && !event.metaKey && !event.altKey && /^[^\s]$/u.test(event.key)) {
            const key = event.key.toLocaleLowerCase();
            const ordered = [...options.slice(current + 1), ...options.slice(0, current + 1)];
            const match = ordered.find((item) => item.querySelector(".sn-dropdown__option-label")?.textContent?.trim().toLocaleLowerCase().startsWith(key));
            if (match) {
                event.preventDefault();
                event.stopPropagation();
                focusOption(match);
            }
            return;
        }
        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        let next = 0;
        if (event.key === "End") next = options.length - 1;
        else if (event.key === "ArrowDown") next = (current + 1) % options.length;
        else if (event.key === "ArrowUp") next = (Math.max(0, current) + options.length - 1) % options.length;
        focusOption(options[next]);
    }

    function observePopup(element: HTMLDivElement) {
        const parent = element.parentElement;
        if (!supportsPopover(element)) {
            element.hidden = true;
            element.removeAttribute("popover");
            element.classList.add("sn-dropdown__popup--fallback");
        }
        const sync = () => { if (!element.matches(":popover-open")) open = false; };
        const outside = (event: PointerEvent) => {
            if (event.target instanceof Node && !element.contains(event.target) && !anchor?.contains(event.target)) close(false);
        };
        const scroll = (event: Event) => { if (event.target !== element) position(); };
        element.addEventListener("toggle", sync);
        // Close the inner popup first when it is nested inside the tag menu.
        element.addEventListener("keydown", menuKeys);
        document.addEventListener("pointerdown", outside, true);
        window.addEventListener("resize", position);
        window.addEventListener("scroll", scroll, true);
        return () => {
            element.removeEventListener("toggle", sync);
            element.removeEventListener("keydown", menuKeys);
            document.removeEventListener("pointerdown", outside, true);
            window.removeEventListener("resize", position);
            window.removeEventListener("scroll", scroll, true);
            if (element.parentElement !== parent) element.remove();
        };
    }

    $effect(() => { if (disabled) close(false); });
</script>

<div class={["sn-dropdown", { "sn-dropdown--block": block }]}>
    <button bind:this={anchor} type="button" class={["sn-select sn-dropdown__trigger", className, { ariaLabel: Boolean(title) }]} {disabled}
        aria-label={title ? tooltipText(ariaLabel ?? title) : ariaLabel ?? label} aria-haspopup="menu" aria-controls={id} popovertarget={id} aria-expanded={open} data-active={active}
        data-position="south" data-tooltip-encoding="none" onclick={(event) => { event.preventDefault(); if (open) close(false); else show(); }} onkeydown={triggerKeys}>
        {#if swatch}<span class="sn-dropdown__swatch sn-sticky-paper" data-color={swatch} aria-hidden="true"></span>{/if}
        <span class="sn-dropdown__label">{label}</span>
        <svg class="sn-dropdown__chevron" aria-hidden="true" viewBox="0 0 16 16"><path d="m4 6 4 4 4-4" /></svg>
    </button>
    <div bind:this={popup} {id} class="sn-dropdown__popup" popover="auto" tabindex="-1"
        role="menu" aria-label={ariaLabel ?? title ?? label} aria-hidden={!open} {@attach observePopup}>
        {@render children(() => close(true))}
    </div>
</div>
