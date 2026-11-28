import { flushSync, mount, unmount } from "svelte";
import { expect, it, vi } from "vitest";
import { selectOptions, selectTrigger } from "@/test/select";
import SelectField from "./SelectField.svelte";

it("supports keyboard navigation, typeahead, and focus restoration in a single-select menu", async () => {
    const target = document.createElement("div");
    document.body.append(target);
    const onchange = vi.fn();
    const view = mount(SelectField, { target, props: { ariaLabel: "Color", value: "green", onchange, options: [
        { value: "green", label: "Green" },
        { value: "pink", label: "Pink", disabled: true },
        { value: "blue", label: "Blue" },
    ] } });

    function press(key: string) {
        document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
        flushSync();
    }

    try {
        flushSync();
        const trigger = selectTrigger(target, "Color");
        const [green, , blue] = selectOptions(trigger);
        trigger.focus();
        press("ArrowDown");
        expect(trigger.getAttribute("aria-expanded")).toBe("true");
        expect(document.activeElement).toBe(green);
        press("ArrowDown");
        expect(document.activeElement).toBe(blue);
        press("g");
        expect(document.activeElement).toBe(green);
        press("End");
        expect(document.activeElement).toBe(blue);
        press("Escape");
        expect(trigger.getAttribute("aria-expanded")).toBe("false");
        expect(document.activeElement).toBe(trigger);
        press("ArrowUp");
        expect(document.activeElement).toBe(blue);
        blue.click(); flushSync();
        expect(onchange).toHaveBeenCalledExactlyOnceWith("blue", expect.any(MouseEvent));
        expect(trigger.getAttribute("aria-expanded")).toBe("false");
        expect(document.activeElement).toBe(trigger);
    } finally {
        await unmount(view);
        target.remove();
    }
});
