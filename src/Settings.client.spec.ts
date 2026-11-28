import { flushSync, mount, unmount } from "svelte";
import { expect, it, vi } from "vitest";
import zh from "../public/i18n/zh-CN.json";
import type { PluginContext } from "./context";
import { setI18n } from "./i18n";
import { DeviceSettingsStore } from "./settings";
import { getBlock, listNotebooks, querySql } from "./kernel";
import Settings from "./Settings.svelte";
import { chooseOption, selectedValue, selectOptions, selectTrigger } from "./test/select";

vi.mock("./kernel", () => ({ listNotebooks: vi.fn(async () => []), getBlock: vi.fn(), querySql: vi.fn() }));

it("manages independent appearance queues and restores the fixed paper color when rotation is off", async () => {
    setI18n(zh);
    const plugin = "color-settings-test";
    localStorage.setItem(`${plugin}:device-settings`, JSON.stringify({ stickyColor: "pink" }));
    const settings = new DeviceSettingsStore(plugin);
    const ctx = { settings, sticky: { windows: { supported: false },
        service: { target: { get: () => ({ notebook: "", parentId: "" }) } } } } as unknown as PluginContext;
    const target = document.createElement("div");
    document.body.append(target);
    const view = mount(Settings, { target, props: { ctx } });
    try {
        flushSync();
        const library = [...target.querySelectorAll<HTMLButtonElement>("nav button")]
            .find((button) => button.textContent?.trim() === zh["manager.library"]);
        library!.click();
        flushSync();

        const pageSize = selectTrigger(target, zh["sticky.libraryPageSize"]);
        expect(pageSize.closest("section")?.hidden).toBe(false);
        expect(selectedValue(pageSize)).toBe("20");
        chooseOption(pageSize, "50");
        expect(new DeviceSettingsStore(plugin).get().libraryPageSize).toBe(50);
        const rotate = target.querySelector<HTMLInputElement>(`input[aria-label="${zh["sticky.rotateColors"]}"]`)!;
        expect(rotate.closest("section")?.hidden).toBe(true);
        const appearance = [...target.querySelectorAll<HTMLButtonElement>("nav button")].find(button => button.textContent?.trim() === zh["sticky.appearance"])!;
        appearance.click(); flushSync();
        expect(rotate.closest("section")?.hidden).toBe(false);
        expect(rotate.checked).toBe(false);
        rotate.click(); flushSync();
        expect(rotate.checked).toBe(true);
        expect(new DeviceSettingsStore(plugin).get().stickyRotateColors).toBe(true);
        expect(target.querySelector(`button[aria-label="${zh["sticky.defaultColor"]}"]`)).toBeNull();
        rotate.click(); flushSync();
        const color = selectTrigger(target, zh["sticky.defaultColor"]);
        expect(color.querySelector(".sn-dropdown__swatch")?.getAttribute("data-color")).toBe("pink");
        for (const option of selectOptions(color)) {
            expect(option.classList.contains("sn-sticky-color-option")).toBe(true);
            expect(option.dataset.color).toBe(option.dataset.value);
        }

        expect(rotate.checked).toBe(false);
        expect(color.disabled).toBe(false);
        expect(selectedValue(color)).toBe("pink");
        expect(new DeviceSettingsStore(plugin).get().stickyRotateColors).toBe(false);

        const auto = target.querySelector<HTMLInputElement>(`input[aria-label="${zh["sticky.rotateCompanions"]}"]`)!;
        const group = auto.closest('[role="group"]')!;
        const buttons = [...group.querySelectorAll<HTMLButtonElement>("button")];
        const choice = (name: string) => buttons.find(button => button.querySelector(".name")?.textContent === name)!;
        expect(group.querySelectorAll(".options")).toHaveLength(1);
        expect(group.querySelectorAll(".choice")).toHaveLength(10);
        expect(auto.checked).toBe(false);
        expect(auto.disabled).toBe(true);
        for (const name of ["gpt", "bear", "bunny"] as const) { choice(zh[`sticky.companion.${name}`]).click(); flushSync(); }
        auto.click(); flushSync();
        choice(zh["sticky.companion.bear"]).click(); flushSync();
        choice(zh["sticky.companion.bear"]).click(); flushSync();
        expect(target.textContent).toContain(["gpt", "bunny", "bear"].map(id => zh[`sticky.companion.${id}` as keyof typeof zh]).join(" → "));
        auto.click(); flushSync();
        expect(new DeviceSettingsStore(plugin).get()).toMatchObject({ rotateCompanions: false, companionQueue: ["gpt", "bunny", "bear"] });
        buttons.find(button => button.textContent === zh["sticky.rotationAll"])!.click(); flushSync();
        expect(settings.get().companionQueue).toHaveLength(10);
        expect(settings.get().companionQueue.slice(0, 3)).toEqual(["gpt", "bunny", "bear"]);
        auto.click(); flushSync();
        buttons.find(button => button.textContent === zh["common.clear"])!.click(); flushSync();
        expect(auto.disabled).toBe(true);
        expect(auto.checked).toBe(false);
        expect(new DeviceSettingsStore(plugin).get()).toMatchObject({ companionQueue: [], rotateCompanions: false, stickyColor: "pink" });
        expect(settings.get().colorQueue).toHaveLength(10);
    } finally {
        await unmount(view);
        target.remove();
        localStorage.removeItem(settings.key);
        setI18n({});
    }
});

it.each([false, true])("shows the available settings sections and shortcut hint on mobile=%s", async (mobile) => {
    setI18n(zh);
    const ctx = { settings: new DeviceSettingsStore("section-test"), sticky: { windows: { supported: !mobile, mobile },
        service: { target: { get: () => ({ notebook: "", parentId: "" }) } } } } as unknown as PluginContext;
    const target = document.createElement("div");
    const view = mount(Settings, { target, props: { ctx } });
    try {
        flushSync();
        const tabs = [...target.querySelectorAll<HTMLButtonElement>("nav button")];
        const labels = [zh["sticky.create"], zh["sticky.appearance"], zh["manager.library"], ...(mobile ? [] : [zh["manager.windows"]])];
        expect(tabs.map(button => button.textContent?.trim())).toEqual(labels);
        for (const tab of tabs) {
            tab.click(); flushSync();
            const visible = target.querySelectorAll("section.sn-settings-page__section:not([hidden])");
            expect(visible).toHaveLength(1);
            expect(visible[0].id).toBe(tab.getAttribute("aria-controls"));
        }
        expect(Boolean(target.querySelector("footer"))).toBe(!mobile);
        if (!mobile) expect(target.querySelector("footer")?.textContent).toBe(zh["sticky.shortcutsHint"]);
    } finally { await unmount(view); setI18n({}); }
});

it("saves a valid title template, retains it on invalid input and restores the default when cleared", async () => {
    setI18n(zh);
    const plugin = "title-settings-test";
    localStorage.setItem(`${plugin}:device-settings`, JSON.stringify({ stickyColor: "pink" }));
    const settings = new DeviceSettingsStore(plugin);
    const ctx = { settings, sticky: { windows: { supported: false },
        service: { target: { get: () => ({ notebook: "", parentId: "" }) } } } } as unknown as PluginContext;
    const target = document.createElement("div");
    document.body.append(target);
    const view = mount(Settings, { target, props: { ctx } });
    try {
        flushSync();
        expect(target.querySelector('nav [aria-current="true"]')?.textContent?.trim()).toBe(zh["sticky.create"]);
        const input = target.querySelector<HTMLInputElement>(`input[aria-label="${zh["sticky.titleTemplate"]}"]`)!;
        expect(input.closest("section")?.hidden).toBe(false);
        expect(input.value).toBe("");
        expect(input.placeholder).toBe(zh["sticky.newTitleTemplate"]);

        const changeTitle = (value: string) => {
            input.value = value;
            input.dispatchEvent(new Event("input", { bubbles: true }));
            input.dispatchEvent(new Event("change", { bubbles: true }));
            flushSync();
        };
        const template = '灵感-${date("YYYY-MM-DD")}-${seq}';
        changeTitle(template);
        expect(new DeviceSettingsStore(plugin).get().stickyTitleTemplate).toBe(template);
        changeTitle('灵感-${date("YYYY/MM/DD")}');
        expect(input.getAttribute("aria-invalid")).toBe("true");
        expect(target.querySelector('[role="alert"]')?.textContent).toBe(zh["sticky.invalidTitle"]);
        expect(new DeviceSettingsStore(plugin).get().stickyTitleTemplate).toBe(template);

        changeTitle("");
        expect(input.getAttribute("aria-invalid")).toBe("false");
        expect(new DeviceSettingsStore(plugin).get().stickyTitleTemplate).toBe("");
    } finally {
        await unmount(view);
        target.remove();
        localStorage.removeItem(settings.key);
        setI18n({});
    }
});

it("shows the saved parent by name and path and saves the document chosen from search", async () => {
    setI18n(zh);
    const notebook = "20261122110000-aaaaaaa";
    const parentId = "20261122110000-bbbbbbb";
    const replacement = { id: "20261122110000-ccccccc", content: "周报", hpath: "/团队/周报" };
    vi.mocked(listNotebooks).mockResolvedValue([{ id: notebook, name: "工作", closed: false }]);
    vi.mocked(getBlock).mockImplementation(async (id) => id === parentId
        ? { id, box: notebook, type: "d", content: "收件箱", hpath: "/个人/收件箱" } as Block
        : { ...replacement, box: notebook, type: "d" } as Block);
    vi.mocked(querySql).mockResolvedValue([replacement]);
    const update = vi.fn(async () => {});
    const ctx = { settings: new DeviceSettingsStore("parent-settings-test"), sticky: { windows: { supported: false },
        service: { target: { get: () => ({ notebook, parentId }), update } } } } as unknown as PluginContext;
    const target = document.createElement("div");
    document.body.append(target);
    const view = mount(Settings, { target, props: { ctx } });

    try {
        const parent = () => target.querySelector<HTMLInputElement>('input[role="combobox"]')!;
        const selection = () => document.getElementById(parent().getAttribute("aria-describedby")!);
        await vi.waitFor(() => expect(selection()?.textContent).toContain("工作/个人/收件箱"));
        expect(selection()?.textContent).not.toContain(parentId);

        parent().focus();
        parent().value = "正文关键字";
        parent().dispatchEvent(new Event("input", { bubbles: true }));
        const result = () => target.querySelector<HTMLButtonElement>('button[role="option"]');
        await vi.waitFor(() => expect(result()?.textContent).toContain("工作/团队"));
        expect(result()?.textContent).toContain("周报");
        expect(result()?.textContent).not.toContain("工作/团队/周报");
        parent().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
        parent().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        flushSync();
        expect(parent().getAttribute("aria-expanded")).toBe("false");
        expect(selection()?.textContent).toContain("工作/团队/周报");

        [...target.querySelectorAll("button")].find((button) => button.textContent?.trim() === zh["sticky.saveTarget"])!.click();
        await vi.waitFor(() => expect(update).toHaveBeenCalledExactlyOnceWith({ notebook, parentId: replacement.id }));
    } finally {
        await unmount(view);
        target.remove();
        vi.mocked(listNotebooks).mockReset();
        vi.mocked(getBlock).mockReset();
        vi.mocked(querySql).mockReset();
        setI18n({});
    }
});
