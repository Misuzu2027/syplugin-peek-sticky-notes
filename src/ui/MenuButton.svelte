<script lang="ts">
    import { onDestroy } from "svelte";
    import { Menu } from "siyuan";
    import { menuText, type ControlMenuItem } from "./menu";
    import { tooltipText } from "./tooltip";
    let { label, icon = "iconMore", iconOnly = true, items, disabled = false, onopen }: {
        label: string; icon?: string; iconOnly?: boolean; items: ControlMenuItem[]; disabled?: boolean; onopen?: () => void;
    } = $props();
    let expanded = $state(false);
    let anchor: HTMLButtonElement;
    let active: Menu | undefined;
    type NativeItem = Parameters<Menu["addItem"]>[0];
    function showChecked(element: HTMLElement, checked: boolean) {
        element.setAttribute("aria-checked", String(checked));
        const mark = element.querySelector<SVGElement>(":scope > .b3-menu__checked");
        if (mark) {
            mark.setAttribute("aria-hidden", "true");
            mark.style.visibility = checked ? "" : "hidden";
        }
    }
    function entries(values: ControlMenuItem[]): NativeItem[] {
        return values.map((item) => {
            if (!("label" in item)) return { type: "separator" };
            return {
                label: menuText(item.label), icon: item.icon, warning: item.warning, disabled: item.disabled,
                // 保留原生勾选图标的位置，连续勾选时菜单宽度不会跳动。
                checked: item.oncheck ? true : item.checked,
                ...(item.children ? { type: "submenu" as const, submenu: entries(item.children) } : {}),
                bind: item.oncheck || item.swatch ? (element) => {
                    if (item.swatch) {
                        element.classList.add("sn-sticky-paper", "sn-sticky-color-option");
                        element.dataset.color = item.swatch;
                    }
                    if (item.oncheck || item.checked !== undefined) {
                        element.setAttribute("role", item.oncheck ? "menuitemcheckbox" : "menuitemradio");
                        showChecked(element, !!item.checked);
                    }
                } : undefined,
                click: item.oncheck || item.select ? (element, event) => {
                    if (disabled || item.disabled) return;
                    if (item.oncheck) {
                        const checked = element.getAttribute("aria-checked") !== "true";
                        if (item.oncheck(checked) !== false) showChecked(element, checked);
                        return true;
                    }
                    item.select?.(event);
                } : undefined,
            };
        });
    }
    function collapsePanels(root: Element) {
        for (const panel of root.querySelectorAll<HTMLElement>(".b3-menu__submenu")) { panel.style.display = ""; panel.parentElement?.removeAttribute("data-sn-keyboard-open"); }
    }
    function menuKeydown(event: KeyboardEvent, menu: Menu) {
        const item = (event.target as HTMLElement).closest<HTMLButtonElement>("button.b3-menu__item");
        if (!item) return;
        const submenu = item.querySelector<HTMLElement>(":scope > .b3-menu__submenu");
        if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
            event.preventDefault(); event.stopPropagation();
            const siblings = [...item.parentElement!.children].filter((el): el is HTMLButtonElement => el instanceof HTMLButtonElement && !el.disabled && !el.classList.contains("b3-menu__item--disabled"));
            const index = siblings.indexOf(item);
            const next = event.key === "Home" ? 0 : event.key === "End" ? siblings.length - 1 : (index + (event.key === "ArrowDown" ? 1 : -1) + siblings.length) % siblings.length;
            collapsePanels(item.parentElement!); siblings[next]?.focus();
        } else if (["ArrowRight", "Enter", " "].includes(event.key) && submenu) {
            event.preventDefault(); event.stopPropagation();
            // 原生方法只定位子菜单，主题默认依赖 :hover 显示；键盘打开需显式可见。
            submenu.parentElement!.setAttribute("data-sn-keyboard-open", "true");
            submenu.style.display = "block";
            menu.showSubMenu(submenu);
            submenu.querySelector<HTMLElement>("button:not([disabled]):not(.b3-menu__item--disabled)")?.focus();
        } else if (event.key === "ArrowLeft") {
            const panel = item.parentElement?.closest<HTMLElement>(".b3-menu__submenu");
            if (panel?.parentElement) { event.preventDefault(); event.stopPropagation(); panel.style.display = ""; panel.parentElement.removeAttribute("data-sn-keyboard-open"); panel.parentElement.focus(); }
        } else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); menu.close(); }
    }
    function open(event?: MouseEvent, keyboard = false, position?: { x: number; y: number }) {
        // 思源的全局点击处理会关闭菜单，触发菜单的这次点击必须停在按钮内。
        event?.stopPropagation();
        if (disabled) return;
        if (expanded) { close(); return; }
        onopen?.();
        const menu = new Menu(undefined, () => {
            menu.element.removeEventListener("keydown", keydown); menu.element.removeEventListener("pointerover", pointerover);
            if (active !== menu) return;
            active = undefined; expanded = false;
            queueMicrotask(() => {
                if (!active && anchor?.isConnected && (document.activeElement === document.body || menu.element.contains(document.activeElement))) {
                    anchor.focus({ preventScroll: true });
                }
            });
        });
        const pointerover = (event: PointerEvent) => {
            const opened = menu.element.querySelector("[data-sn-keyboard-open]");
            if (opened && !opened.contains(event.target as Node)) collapsePanels(menu.element);
        };
        const keydown = (event: KeyboardEvent) => menuKeydown(event, menu);
        active = menu;
        for (const item of entries(items)) menu.addItem(item);
        const rect = anchor.getBoundingClientRect();
        anchor.setAttribute("data-menu", "true");
        expanded = true; menu.open(position ?? { x: rect.right, y: rect.bottom + 4, isLeft: true });
        // 原生菜单在 open 时挂入公共弹层，监听必须绑定打开后的元素。
        menu.element.addEventListener("keydown", keydown);
        menu.element.addEventListener("pointerover", pointerover);
        if (keyboard || event?.detail === 0) {
            menu.element.querySelector<HTMLElement>("button.b3-menu__item:not([disabled]):not(.b3-menu__item--disabled)")?.focus();
        }
    }
    export function openContextMenu(event: MouseEvent) {
        event.preventDefault();
        if (disabled) return;
        close();
        // 键盘触发的上下文菜单可能没有坐标，此时沿用按钮定位。
        const atPointer = event.button === 2 || event.clientX !== 0 || event.clientY !== 0;
        open(event, true, atPointer ? { x: event.clientX, y: event.clientY } : undefined);
    }
    export function getAnchor(): HTMLButtonElement { return anchor; }
    /** 宿主布局手势不能等待下一轮组件更新才关闭容器外的原生菜单。 */
    export function close() { expanded = false; active?.close(); }
    $effect(() => { if (disabled) active?.close(); });
    onDestroy(close);
</script>
<button bind:this={anchor} type="button" class={["sn-menu-button ariaLabel", { "sn-menu-button--icon": iconOnly }]} {disabled}
    aria-label={tooltipText(label)} data-position="south" data-tooltip-encoding="none" aria-haspopup="menu" aria-expanded={expanded} onclick={open}
    onkeydown={(event) => { if (event.key === "ArrowDown" && !expanded) { event.preventDefault(); open(undefined, true); } }}>
    <svg aria-hidden="true"><use href="#{icon}"></use></svg>{#if !iconOnly}<span>{label}</span>{/if}
</button>
