import { afterEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import { reactiveProps } from "@/test/props.svelte";
const { instances } = vi.hoisted(() => ({ instances: [] as any[] }));
vi.mock("siyuan", () => ({ Menu: class {
    items: any[] = []; isOpen = false; element = document.createElement("div");
    constructor(_id?: string, private closeCallback?: () => void) { instances.push(this); }
    addItem(item: any) {
        this.items.push(item);
        const render = (entry: any) => {
            const button = document.createElement("button"); button.className = entry.type === "separator" ? "b3-menu__separator" : "b3-menu__item";
            button.disabled = !!entry.disabled;
            button.textContent = entry.label;
            button.onclick = (event) => { if (entry.click && !entry.click(button, event)) this.close(); };
            if (entry.checked) {
                const mark = document.createElementNS("http://www.w3.org/2000/svg", "svg");
                mark.classList.add("b3-menu__checked"); button.append(mark);
            }
            entry.bind?.(button);
            if (entry.submenu) {
                const submenu = document.createElement("div"); submenu.className = "b3-menu__submenu";
                const group = document.createElement("div"); for (const child of entry.submenu) group.append(render(child));
                submenu.append(group); button.append(submenu);
            }
            return button;
        };
        this.element.append(render(item));
    }
    showSubMenu = vi.fn((panel: HTMLElement) => { expect(panel.style.display).toBe("block"); });
    open() { this.isOpen = true; const previous = this.element; this.element = document.createElement("div"); this.element.append(...previous.children); document.body.append(this.element); }
    close() { this.isOpen = false; this.element.remove(); this.closeCallback?.(); }
} }));
import MenuButton from "./MenuButton.svelte";
const views: ReturnType<typeof mount>[] = [];
afterEach(async () => { for (const view of views.splice(0)) await unmount(view); document.body.replaceChildren(); instances.splice(0); });
describe("control menu button", () => {
    it("opens accessible native submenus, escapes labels and closes when disabled", () => {
        const target = document.createElement("div"); document.body.append(target); const select = vi.fn();
        const props = reactiveProps({ label: "List options", disabled: false, items: [{ label: "<Sort>", children: [{ label: "Updated", checked: true, select }] }] });
        views.push(mount(MenuButton, { target, props })); flushSync();
        const button = target.querySelector("button")!;
        button.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); flushSync();
        button.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); flushSync();
        expect(instances).toHaveLength(1); expect(instances[0].isOpen).toBe(true);
        expect(document.activeElement).toBe(instances[0].element.querySelector("button"));
        expect(button.getAttribute("aria-expanded")).toBe("true"); expect(button.getAttribute("aria-label")).toBe("List options");
        expect(instances[0].items[0]).toMatchObject({ type: "submenu", label: "&lt;Sort&gt;", submenu: [{ checked: true }] });
        instances[0].items[0].submenu[0].click(); expect(select).toHaveBeenCalledOnce();
        props.disabled = true; flushSync(); expect(instances[0].isOpen).toBe(false); expect(button.getAttribute("aria-expanded")).toBe("false");
    });
    it("navigates nested menus by keyboard and returns focus on escape", async () => {
        const target = document.createElement("div"); document.body.append(target);
        const view = mount(MenuButton, { target, props: { label: "Options", items: [{ label: "Sort", children: [{ label: "First" }, { label: "Disabled", disabled: true }, { label: "Last" }] }] } });
        flushSync(); const button = target.querySelector("button")!;
        button.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); flushSync();
        const focus = vi.spyOn(button, "focus");
        const parent = document.activeElement!; parent.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        expect(instances[0].showSubMenu).toHaveBeenCalledOnce(); expect(instances[0].element.querySelector(".b3-menu__submenu").style.display).toBe("block"); expect(document.activeElement?.textContent).toBe("First");
        document.activeElement!.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
        expect(instances[0].element.querySelector(".b3-menu__submenu").style.display).toBe("block");
        document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); expect(document.activeElement?.textContent).toBe("Last");
        document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); await Promise.resolve(); flushSync();
        expect(document.activeElement).toBe(button); expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
        expect(instances[0].isOpen).toBe(false); await unmount(view);
    });
    it("toggles native submenu checkboxes repeatedly without closing or moving focus", async () => {
        const target = document.createElement("div"); document.body.append(target);
        const oncheck = vi.fn(); const select = vi.fn();
        const view = mount(MenuButton, { target, props: { label: "Options", items: [
            { label: "Visible fields", children: [{ label: "Created", checked: false, oncheck }, { label: "Updated", checked: true, oncheck }] },
            { type: "separator" }, { label: "Open document", select },
        ] } });
        views.push(view); flushSync();
        const anchor = view.getAnchor();
        anchor.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); flushSync();
        const menu = instances[0];
        expect(menu.items[1]).toEqual({ type: "separator" });
        document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
        const [created, updated] = (menu.element as HTMLElement).querySelectorAll<HTMLButtonElement>("[role=menuitemcheckbox]");
        const mark = created.querySelector<SVGElement>(".b3-menu__checked")!;
        expect(document.activeElement).toBe(created);
        expect(created.getAttribute("aria-checked")).toBe("false");
        expect(updated.getAttribute("aria-checked")).toBe("true");
        expect(mark.style.visibility).toBe("hidden");
        for (const checked of [true, false]) {
            created.click();
            expect(oncheck).toHaveBeenLastCalledWith(checked);
            expect(created.getAttribute("aria-checked")).toBe(String(checked));
            expect(mark.style.visibility).toBe(checked ? "" : "hidden");
            expect(menu.isOpen).toBe(true);
            expect(menu.element.querySelector(".b3-menu__submenu").style.display).toBe("block");
            expect(document.activeElement).toBe(created);
        }
        oncheck.mockReturnValueOnce(false);
        created.click();
        expect(oncheck).toHaveBeenLastCalledWith(true);
        expect(created.getAttribute("aria-checked")).toBe("false");
        expect(menu.isOpen).toBe(true);
        const click = new MouseEvent("click", { ctrlKey: true, bubbles: true });
        [...menu.element.querySelectorAll("button")].find((button) => button.textContent === "Open document")!.dispatchEvent(click);
        expect(select).toHaveBeenCalledWith(click);
        expect(menu.isOpen).toBe(false);
    });
    it("releases an open menu on unmount", async () => {
        const target = document.createElement("div"); document.body.append(target);
        const view = mount(MenuButton, { target, props: { label: "Options", items: [{ label: "Reload" }] } });
        const bubbled = vi.fn(); window.addEventListener("click", bubbled);
        flushSync(); target.querySelector("button")!.click(); flushSync(); expect(instances[0].isOpen).toBe(true);
        window.removeEventListener("click", bubbled); expect(bubbled).not.toHaveBeenCalled();
        await unmount(view); expect(instances[0].isOpen).toBe(false);
    });
    it("keeps a replacement context menu active when the previous close callback arrives late", async () => {
        const target = document.createElement("div"); document.body.append(target);
        const view = mount(MenuButton, { target, props: { label: "Options", items: [{ label: "Open" }] } });
        views.push(view); flushSync();
        const anchor = view.getAnchor();
        anchor.click(); flushSync();
        const first = instances[0];
        const finishClose = first.close.bind(first);
        first.close = vi.fn();
        view.openContextMenu(new MouseEvent("contextmenu", { button: 2 })); flushSync();
        const next = instances[1];
        finishClose(); await Promise.resolve(); flushSync();
        expect(anchor.getAttribute("aria-expanded")).toBe("true");
        expect(next.element.contains(document.activeElement)).toBe(true);
        view.close(); flushSync();
        expect(next.isOpen).toBe(false);
    });
});
