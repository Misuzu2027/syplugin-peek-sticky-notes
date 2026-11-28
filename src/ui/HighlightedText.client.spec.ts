import { afterEach, expect, it } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import HighlightedText from "./HighlightedText.svelte";

let instance: ReturnType<typeof mount>;
let target: HTMLDivElement;
afterEach(async () => { if (instance) await unmount(instance); target?.remove(); });

it("renders literal document text with accessible mark elements without injecting HTML", () => {
    target = document.createElement("div");
    document.body.append(target);
    const text = '<img src=x onerror="alert(1)"> Alpha 中文';
    instance = mount(HighlightedText, { target, props: { text, search: "<img alpha 中文" } });
    flushSync();
    expect(target.textContent).toBe(text);
    expect(target.querySelector("img")).toBeNull();
    expect([...target.querySelectorAll("mark")].map((item) => item.textContent)).toEqual(["<img", "Alpha", "中文"]);
});
