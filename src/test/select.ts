import { flushSync } from "svelte";

export function selectTrigger(scope: ParentNode, label: string): HTMLButtonElement {
    const trigger = [...scope.querySelectorAll<HTMLButtonElement>('button[aria-haspopup="menu"]')]
        .find((button) => button.getAttribute("aria-label") === label);
    if (!trigger) throw new Error(`Missing select trigger: ${label}`);
    return trigger;
}

export function selectOptions(trigger: HTMLButtonElement): HTMLButtonElement[] {
    const id = trigger.getAttribute("aria-controls");
    const menu = id && trigger.ownerDocument.getElementById(id);
    if (!menu) throw new Error(`Missing select menu: ${trigger.getAttribute("aria-label")}`);
    return [...menu.querySelectorAll<HTMLButtonElement>('button[role="menuitemradio"][data-value]')];
}

export function selectedValue(trigger: HTMLButtonElement): string | undefined {
    return selectOptions(trigger).find((option) => option.getAttribute("aria-checked") === "true")?.dataset.value;
}

export function chooseOption(trigger: HTMLButtonElement, value: string) {
    if (trigger.getAttribute("aria-expanded") !== "true") {
        trigger.click();
        flushSync();
    }
    if (trigger.getAttribute("aria-expanded") !== "true") throw new Error(`Select did not open: ${trigger.getAttribute("aria-label")}`);
    const option = selectOptions(trigger).find((button) => button.dataset.value === value);
    if (!option) throw new Error(`Missing select option: ${value}`);
    option.click();
    flushSync();
}
