import { flushSync, mount, unmount } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PluginContext } from "@/context";
import { setI18n } from "@/i18n";
import { DeviceSettingsStore } from "@/settings";
import Settings from "@/Settings.svelte";
import { chooseOption, selectedValue, selectOptions, selectTrigger } from "@/test/select";
import zh from "../../public/i18n/zh-CN.json";
import { StickyGroups, type StickyGroupEntry } from "./groups";
import StickyGroupsDialog from "./StickyGroupsDialog.svelte";

vi.mock("@/kernel", () => ({ listNotebooks: async () => [] }));
vi.mock("siyuan", async (importOriginal) => ({
    ...await importOriginal<typeof import("siyuan")>(),
    Menu: class {
        element = document.createElement("div");
        isOpen = false;
        constructor(_id?: string, private readonly onclose?: () => void) {}
        addItem(item: { label: string; disabled?: boolean; click?: () => void }) {
            const itemButton = document.createElement("button");
            itemButton.textContent = item.label;
            itemButton.disabled = !!item.disabled;
            itemButton.onclick = () => { this.close(); item.click?.(); };
            this.element.append(itemButton);
        }
        open() { this.isOpen = true; document.body.append(this.element); }
        close() { this.isOpen = false; this.element.remove(); this.onclose?.(); }
    },
}));

const workspace: StickyGroupEntry[] = [
    { id: "20261120084000-window1", surface: "desktop" },
    { id: "20261120084000-window1", surface: "in-app" },
];
const instances: ReturnType<typeof mount>[] = [];
beforeEach(() => setI18n(zh));
afterEach(async () => {
    for (const instance of instances.splice(0)) await unmount(instance);
    document.body.replaceChildren();
    localStorage.clear();
});

function groupStore() {
    let data: unknown;
    return new StickyGroups({ name: "test-groups", data: {}, loadData: async () => data,
        saveData: async (_name, contents) => { data = structuredClone(contents); } });
}

function root() {
    const target = document.createElement("div");
    document.body.append(target);
    return target;
}

function button(scope: ParentNode, label: string) {
    return [...scope.querySelectorAll("button")].find((item) => item.textContent?.trim() === label)!;
}

function click(scope: ParentNode, label: string) {
    button(scope, label).click();
    flushSync();
}

async function settle() {
    for (let index = 0; index < 20; index++) { await Promise.resolve(); flushSync(); }
}

function groupWindows(supported = true, open: StickyGroupEntry[] = []) {
    const listeners = new Set<() => void>();
    return {
        supported,
        subscribe: (update: () => void) => { listeners.add(update); return () => { listeners.delete(update); }; },
        captureGroup: () => [...open],
        openGroup: vi.fn(async (_entries: readonly StickyGroupEntry[]) => ({ opened: 1, skipped: 0, failed: 0 })),
        publish(entries: StickyGroupEntry[]) { open = entries; for (const update of listeners) update(); flushSync(); },
    };
}

describe("note groups", () => {
    it("saves only the selected surface and opens the group at the chosen destination", async () => {
        const target = root();
        const groups = groupStore();
        const windows = groupWindows();
        const onclose = vi.fn();
        instances.push(mount(StickyGroupsDialog, { target, props: { groups, windows, onclose } }));
        flushSync();
        const save = button(target, "将当前窗口保存为组");
        expect(save.disabled).toBe(true);
        windows.publish(workspace);
        expect(save.disabled).toBe(false);
        expect(target.textContent).toContain("桌面 1 · 思源内 1");
        click(target, "将当前窗口保存为组");
        const scope = selectTrigger(target, "保存范围");
        chooseOption(scope, "in-app");
        const name = target.querySelector<HTMLInputElement>('input[aria-label="组名称"]')!;
        name.value = "工作台";
        name.dispatchEvent(new InputEvent("input", { bubbles: true }));
        flushSync();
        windows.publish([]);
        click(target, "保存");
        await groups.flush();
        await settle();
        expect(groups.get()[0].entries).toEqual([workspace[1]]);
        expect(target.querySelector(".group-card")?.textContent).toContain("工作台");
        expect(target.querySelector(".group-card")?.textContent).toContain("桌面 0 · 思源内 1");
        expect(button(target, "将当前窗口保存为组").disabled).toBe(true);

        windows.openGroup.mockResolvedValueOnce({ opened: 1, skipped: 0, failed: 1 });
        click(target, "打开");
        const location = selectTrigger(target, "打开位置");
        expect(selectedValue(location)).toBe("in-app");
        chooseOption(location, "desktop");
        click(target, "打开");
        await settle();
        expect(windows.openGroup).toHaveBeenCalledWith([workspace[0]]);
        expect(onclose).not.toHaveBeenCalled();
        expect(target.querySelector('[role="alert"]')?.textContent).toContain("失败 1 个");
        click(target, "打开");
        await settle();
        expect(onclose).toHaveBeenCalledOnce();
    });

    it("defaults to the saved location and leaves an incomplete open available to retry", async () => {
        const target = root(), groups = groupStore(), windows = groupWindows(), onclose = vi.fn();
        await groups.create("桌面组", [workspace[0]]);
        windows.openGroup.mockResolvedValueOnce({ opened: 1, skipped: 1, failed: 0 });
        instances.push(mount(StickyGroupsDialog, { target, props: { groups, windows, onclose } }));
        flushSync();
        click(target, "打开");
        const location = selectTrigger(target, "打开位置");
        expect(selectOptions(location).map((option) => option.dataset.value)).toEqual(["desktop", "in-app"]);
        expect(selectedValue(location)).toBe("desktop");
        click(target, "打开");
        await settle();
        expect(windows.openGroup).toHaveBeenLastCalledWith([workspace[0]]);
        expect(target.querySelector('[role="status"]')?.textContent).toContain("跳过 1 个");
        chooseOption(location, "in-app");
        click(target, "打开");
        await settle();
        expect(windows.openGroup).toHaveBeenLastCalledWith([workspace[1]]);
        expect(onclose).toHaveBeenCalledOnce();
        expect(groups.get()[0].entries).toEqual([workspace[0]]);
    });

    it("chooses a source surface when replacing a saved group's members", async () => {
        const target = root(), groups = groupStore(), windows = groupWindows(true, workspace);
        const group = await groups.create("工作台", [workspace[1]]);
        instances.push(mount(StickyGroupsDialog, { target, props: { groups, windows, onclose: vi.fn() } }));
        flushSync();
        target.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!.click();
        flushSync();
        click(document, "更新组成员");
        const scope = selectTrigger(target, "保存范围");
        expect(selectedValue(scope)).toBe("in-app");
        chooseOption(scope, "desktop");
        click(target, "保存");
        await settle();
        expect(groups.get()).toEqual([{ ...group, entries: [workspace[0]] }]);
    });

    it("limits the browser to in-app saving and opens existing desktop groups there", async () => {
        const target = root(), groups = groupStore(), windows = groupWindows(false, workspace), onclose = vi.fn();
        await groups.create("桌面组", [workspace[0]]);
        instances.push(mount(StickyGroupsDialog, { target, props: { groups, windows, onclose } }));
        flushSync();
        click(target, "将当前窗口保存为组");
        const scope = selectTrigger(target, "保存范围");
        expect(selectOptions(scope).map((option) => option.dataset.value)).toEqual(["in-app"]);
        click(target, "取消");
        click(target, "打开");
        const location = selectTrigger(target, "打开位置");
        expect(selectOptions(location).map((option) => option.dataset.value)).toEqual(["in-app"]);
        click(target, "打开");
        await settle();
        expect(windows.openGroup).toHaveBeenCalledWith([workspace[1]]);
        expect(onclose).toHaveBeenCalledOnce();
    });

    it("keeps a deleted startup group selected until the user chooses a new group", async () => {
        const target = root();
        const groups = groupStore();
        const settings = new DeviceSettingsStore("group-settings-test");
        const first = await groups.create("工作台", [workspace[0]]);
        const other = await groups.create("阅读", [workspace[1]]);
        const ctx = { settings, sticky: { groups, windows: { supported: true },
            service: { target: { get: () => ({ notebook: "", parentId: "" }) } } } } as unknown as PluginContext;
        instances.push(mount(Settings, { target, props: { ctx } }));
        flushSync();
        click(target, zh["manager.windows"]);
        const policy = selectTrigger(target, zh["sticky.defaultRestore"]);
        chooseOption(policy, "group");
        const picker = selectTrigger(target, zh["sticky.startupGroup"]);
        expect(selectedValue(picker)).toBe("");
        chooseOption(picker, first.id);
        expect(settings.get().stickyRestoreGroup).toBe(first.id);
        await groups.remove(first.id);
        await settle();
        expect(selectedValue(policy)).toBe("group");
        expect(settings.get().stickyRestoreGroup).toBe(first.id);
        expect(selectedValue(picker)).toBe(first.id);
        const missing = selectOptions(picker).find((option) => option.dataset.value === first.id);
        expect(missing?.textContent?.trim()).toBe("所选便签组暂不可用");
        expect(missing?.disabled).toBe(true);
        chooseOption(picker, other.id);
        expect(settings.get().stickyRestoreGroup).toBe(other.id);
    });
});
