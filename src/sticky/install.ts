import { getActiveEditor, getAllTabs, getFrontend, showMessage, type Config, type Custom, type IEventBusMap, type IProtyle, type Plugin } from "siyuan";
import { mount, unmount } from "svelte";
import type { PluginContext } from "@/context";
import { t } from "@/i18n";
import { readThrownMessage } from "@/utils/thrown-message";
import { isBlockId } from "@/utils/sql-util";
import { PICKER_TAB, STICKY_TAB } from "./windows";
import { CREATE_HOTKEYS } from "./create-shortcut";
import { installDailyNoteCommand } from "./daily-note-command";
import { createTitleIcon, paintTitleIcon, stickyIcon } from "./icon-value";
import StickyNote from "./StickyNote.svelte";
import StickyPicker from "./StickyPicker.svelte";
import { StickyPanels } from "./panels";
import { readChangedDocuments } from "./service";
import { WindowChrome } from "./window-chrome";

const LIBRARY_COMMAND = "stickyManager";
const LIBRARY_HOTKEY = "⌥⇧⌘L";

// 旧版本的便签库没有默认键。更新旧的默认值，保留自定义键和升级后主动清空的键。
function upgradeLibraryHotkey(item: Config.IKey | undefined): boolean {
    if (item?.default !== "") return false;
    const { bindings } = item;
    if (bindings && (bindings.version !== 1 || !Array.isArray(bindings.keys))) return false;
    item.default = LIBRARY_HOTKEY;
    if (Array.isArray(bindings?.defaults)) bindings.defaults = [LIBRARY_HOTKEY];
    if (item.custom !== "" || (Array.isArray(bindings?.keys) && bindings.keys.length > 0)) return false;
    item.custom = LIBRARY_HOTKEY;
    if (bindings) bindings.keys = [LIBRARY_HOTKEY];
    return true;
}

export function installSticky(plugin: Plugin, ctx: PluginContext, views: Set<ReturnType<typeof mount>>) {
    let disposed = false;
    const instances = new WeakMap<Custom, ReturnType<typeof mount>>();
    const attached = new WeakMap<Custom, () => void>();
    let chrome: WindowChrome | undefined;
    const windows = ctx.sticky.windows;
    const panels = windows.mobile ? undefined : new StickyPanels(ctx, views, {
        read: (id) => windows.storage.readPanelBounds(id),
        write: (id, bounds) => windows.storage.writePanelBounds(id, bounds),
        readDock: (id) => windows.storage.readPanelDock(id),
        writeDock: (id, dock) => windows.storage.writePanelDock(id, dock),
    });
    if (panels) windows.setPanels(panels);
    const close = (custom: Custom) => {
        if (!windows.closeAttached(custom.data?.docId ?? "picker", custom.data?.windowToken)) custom.tab.parent.removeTab(custom.tab.id);
    };
    const addWindowChrome = (custom: Custom, floating: boolean) => {
        if (!floating || !windows.supported || !globalThis.location?.pathname.endsWith("/window.html")) return;
        (chrome ??= new WindowChrome(custom.element.ownerDocument)).add(custom.element);
    };
    const destroy = function(this: Custom) {
        attached.get(this)?.(); attached.delete(this);
        const view = instances.get(this);
        if (view && views.delete(view)) void unmount(view);
        instances.delete(this);
        chrome?.remove(this.element);
    };
    plugin.addTab({ type: STICKY_TAB,
        init() {
            const custom = this;
            if (this.data?.detached === true && getFrontend() === "desktop") { this.element.textContent = t("common.loading"); return; }
            const id = this.data?.docId;
            if (!isBlockId(id)) { this.element.textContent = t("sticky.notFound"); return; }
            const floating = this.data?.detached === true && windows.managesCurrent(id, this.data.windowToken);
            const view = mount(StickyNote, { target: this.element, props: { ctx, id, floating,
                editorActivation: floating ? windows.editorActivation(id, this.data.windowToken) : undefined,
                onTitleChange: (title, icon) => {
                    const head = custom.tab.headElement;
                    const label = head?.querySelector(".item__text");
                    if (label) {
                        let graphic = head.querySelector<HTMLSpanElement>(".sn-title-icon");
                        if (!graphic) {
                            graphic = createTitleIcon(head.ownerDocument);
                            graphic.classList.add("item__icon");
                            head.querySelector(".item__graphic")?.remove();
                            label.before(graphic);
                            custom.tab.icon = "iconFile";
                        }
                        paintTitleIcon(graphic, stickyIcon(icon));
                    }
                    if (custom.tab.title !== title) custom.tab.updateTitle(title);
                    if (floating) windows.surfaceTitle(id, title, icon);
                },
                onClose: () => close(custom) } });
            this.element.classList.add("sn-sticky-tab");
            instances.set(this, view); views.add(view);
            addWindowChrome(this, floating);
            if (getFrontend() === "desktop-window" && this.data?.detached) attached.set(this, windows.attach(id, this.data.windowToken));
        }, destroy });
    plugin.addTab({ type: PICKER_TAB,
        init() {
            const custom = this;
            if (this.data?.detached === true && getFrontend() === "desktop") { this.element.textContent = t("common.loading"); return; }
            const floating = this.data?.detached === true && windows.managesCurrent("picker", this.data.windowToken);
            const view = mount(StickyPicker, { target: this.element, props: { ctx, floating, onClose: () => close(custom) } });
            this.element.classList.add("sn-sticky-tab");
            instances.set(this, view); views.add(view);
            addWindowChrome(this, floating);
            if (getFrontend() === "desktop-window" && this.data?.detached) attached.set(this, windows.attach("picker", this.data.windowToken));
        }, destroy });

    const run = (action: () => Promise<unknown> | void) => { if (disposed) return; void Promise.resolve().then(() => { if (!disposed) return action(); })
        .catch((error) => {
            console.error("[syplugin-peek-sticky-notes] sticky command failed", error);
            showMessage(readThrownMessage(error, t("sticky.failed")), 7000, "error");
        }); };
    const documentId = (protyle?: IProtyle) => {
        const id = protyle?.block?.rootID;
        return isBlockId(id) ? id : undefined;
    };
    const documentAction = (protyle: IProtyle | undefined, action: (id: string) => Promise<unknown>) => {
        const id = documentId(protyle);
        if (!id) { showMessage(t("sticky.noActiveDocument")); return; }
        return action(id);
    };
    const floatActions: [langKey: string, action: (id: string) => Promise<unknown>, label: string, hotkey: string][] = [
        ["stickyFloatCurrentInApp", (id) => windows.openPanel(id), "sticky.openPanel", "⌥⇧H"],
        ["stickyFloatCurrentDesktop", (id) => windows.open(id), "sticky.openFloating", "⌥⇧⌘H"],
    ];
    const availableFloatActions = () => windows.mobile ? [] : floatActions.filter(([key]) => windows.supported || key !== "stickyFloatCurrentDesktop");
    // Both the document title menu and a block's plugin menu act on the document
    // root supplied by the host, never on an arbitrary selected paragraph ID.
    const documentMenu = (event: CustomEvent<IEventBusMap["click-blockicon"] | IEventBusMap["click-editortitleicon"]>) => {
        const { menu, protyle } = event.detail;
        const id = documentId(protyle);
        if (!id || disposed) return;
        menu.addItem({ label: t("sticky.documentActions"), icon: "iconStickyNotesManager", submenu: [
            { label: t("sticky.makeSticky"), click: () => run(() => ctx.sticky.service.makeSticky(id)) },
            ...availableFloatActions().map(([, action, label]) => ({ label: t(label), click: () => run(() => action(id)) })),
        ] });
    };
    plugin.eventBus.on("click-blockicon", documentMenu);
    plugin.eventBus.on("click-editortitleicon", documentMenu);
    // 原生主窗口持有系统快捷键，避免每张便签各注册一份。
    let ready = false;
    let stopDailyNote: (() => void) | undefined;
    const registerCommands = () => {
        if (ready || disposed) return;
        ready = true;
        const frontend = getFrontend();
        if (frontend === "desktop-window") {
            // 宿主可能先恢复布局、后加载插件；只重试仍未构造的我方页签。
            for (const type of [STICKY_TAB, PICKER_TAB]) {
                for (const tab of getAllTabs(plugin.name + type)) if (!tab.model) tab.parent.switchTab(tab.headElement);
            }
            return;
        }
        plugin.addTopBar({ id: "sticky-create", icon: "iconStickyNotesManager", title: t("sticky.manager"), position: "left",
            callback: () => run(() => ctx.openManager()),
            contextMenu: (menu) => {
                menu.addItem({ label: t("sticky.manager"), icon: "iconStickyNotesManager", click: () => run(() => ctx.openManager()) });
                menu.addItem({ label: t(windows.mobile ? "manager.create" : "sticky.createInApp"), icon: "iconAdd", click: () => run(() => ctx.sticky.create("in-app")) });
                if (windows.supported) menu.addItem({ label: t("sticky.createFloating"), icon: "iconOpenWindow", click: () => run(() => ctx.sticky.create("floating")) });
                menu.addItem({ label: t("stickyPicker"), icon: "iconSearch", click: () => run(() => windows.picker()) });
                menu.addSeparator();
                menu.addItem({ label: t("sticky.settings"), icon: "iconSettings", click: () => ctx.openSettings("sticky") });
            } });
        const system = frontend === "desktop" && windows.supported;
        const addCommand = (langKey: string, action: () => void | Promise<unknown>, hotkey: string, global = false) => {
            const callback = () => run(action);
            plugin.addCommand({ langKey, hotkey, callback, ...(global ? { globalCallback: callback } : {}) });
        };
        addCommand("stickyCreate", () => system ? ctx.sticky.create("floating") : ctx.sticky.create(), system ? CREATE_HOTKEYS.floating : CREATE_HOTKEYS.document, system);
        if (windows.mobile) addCommand("stickyPicker", () => windows.picker(), "");
        else addCommand("stickyCreateInApp", () => ctx.sticky.create("in-app"), CREATE_HOTKEYS["in-app"]);
        const savedHotkey = (langKey: string): Config.IKey | undefined => globalThis.window?.siyuan?.config?.keymap?.plugin?.[plugin.name]?.[langKey];
        upgradeLibraryHotkey(savedHotkey(LIBRARY_COMMAND));
        addCommand(LIBRARY_COMMAND, () => ctx.openManager(), LIBRARY_HOTKEY, system);
        if (system) stopDailyNote = installDailyNoteCommand(plugin, ctx, run);
        // Current-document commands are local only: a system shortcut must not
        // guess which document to modify while another application has focus.
        for (const [langKey, action, , hotkey] of availableFloatActions()) {
            // 重载布局后，选中的文档页签可能早于编辑区恢复焦点。
            plugin.addCommand({ langKey, hotkey,
                callback: (context) => run(() => documentAction(context?.protyle ?? getActiveEditor(false)?.protyle, action)) });
        }
        // 思源刷新键位时会把缺项的 customHotkey 写成空串，并立即重新注册系统快捷键。
        // 在思源读取命令的后备键位时区分缺项与用户清空的键位。
        for (const command of plugin.commands) {
            if (!command.hotkey) continue;
            let custom = command.customHotkey;
            Object.defineProperty(command, "customHotkey", {
                configurable: true, enumerable: true,
                get: () => savedHotkey(command.langKey) == null ? command.hotkey : custom,
                set: (value: typeof custom) => {
                    // 键位刷新也可能重新带入旧配置，需在思源重新注册全局键前补上默认值。
                    const upgraded = command.langKey === LIBRARY_COMMAND && upgradeLibraryHotkey(savedHotkey(command.langKey));
                    custom = upgraded ? command.hotkey : value;
                },
            });
        }
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    let affected: Set<string> | undefined = new Set();
    const cancelChanges = () => {
        clearTimeout(timer);
        timer = undefined;
        affected = new Set();
    };
    const changed = ({ detail }: CustomEvent<IEventBusMap["ws-main"]>) => {
        if (!["transactions", "setLocalShorthands", "rename", "moveDoc", "removeDoc", "create", "openNotebook", "closeNotebook"].includes(detail?.cmd ?? "")) return;
        const documents = detail.cmd === "transactions" ? readChangedDocuments(detail.context?.rootIDs) : undefined;
        if (!documents) affected = undefined;
        else if (affected) for (const id of documents) affected.add(id);
        clearTimeout(timer);
        timer = setTimeout(() => {
            const documents = affected;
            cancelChanges();
            ctx.sticky.service.invalidate(false, documents);
        }, 350);
    };
    ctx.sticky.service.useEvents(() => {
        plugin.eventBus.on("ws-main", changed);
        return () => { cancelChanges(); plugin.eventBus.off("ws-main", changed); };
    });
    return { ready: registerCommands, dispose: () => { disposed = true; stopDailyNote?.(); panels?.dispose(); chrome?.dispose();
        cancelChanges(); plugin.eventBus.off("ws-main", changed);
        plugin.eventBus.off("click-blockicon", documentMenu); plugin.eventBus.off("click-editortitleicon", documentMenu); } };
}
