import { createShortcut } from "./sticky/create-shortcut";
import { getFrontend, openTab, Plugin, saveLayout, showMessage, type Custom, type TPluginDataChangeReason } from "siyuan";
import { mount, unmount } from "svelte";
import "./index.scss";
import type { PluginContext } from "./context";
import { setI18n, t } from "./i18n";
import { DeviceSettingsStore } from "./settings";
import { StickyResources } from "./data/resources";
import { StickyTargetStore } from "./sticky/target-store";
import { stickyTargetWarning, StickyTargetUnavailableError } from "./sticky/target";
import { StickyTagIcons } from "./sticky/tag-icons";
import { StickyGroups } from "./sticky/groups";
import { StickyService } from "./sticky/service";
import { StickyWindows } from "./sticky/windows";
import { installSticky } from "./sticky/install";
import { publishHomeProvider } from "./integration/home-provider";
import StickyList from "./sticky/StickyList.svelte";
import Settings from "./Settings.svelte";
import { svelteDialog } from "./libs/dialog";
import { readThrownMessage } from "./utils/thrown-message";

const MANAGER_TAB = "sticky-manager";
const ICON = "iconStickyNotesManager";

export default class StickyNotesPlugin extends Plugin {
    private ctx!: PluginContext;
    private runtime?: ReturnType<typeof installSticky>;
    private readonly views = new Set<ReturnType<typeof mount>>();
    private readonly mounted = new WeakMap<Custom, ReturnType<typeof mount>>();
    private stopHome?: () => void;
    private stopRequests?: () => void;
    private mobilePage?: { chooser: boolean; dialog: ReturnType<typeof svelteDialog>["dialog"] };
    private closeSettings?: () => void;
    private groupsReady?: Promise<void>;
    private ready = false;
    private unloaded = false;

    async onload() {
        setI18n(this.i18n);
        const settings = new DeviceSettingsStore(this.name);
        const target = new StickyTargetStore(this);
        let windows: StickyWindows;
        const service = new StickyService(target, settings, undefined, (documents) => windows?.changed(documents), (id) => windows.flushDocumentEdits(id));
        windows = new StickyWindows(this, this.app, settings, service, () => this.openMobilePage(true));
        const tagIcons = new StickyTagIcons(this, () => { if (!this.unloaded) windows.channel?.postMessage("tag-icons-changed"); });
        const groups = new StickyGroups(this, () => { if (!this.unloaded) windows.channel?.postMessage("sticky-groups-changed"); });
        this.ctx = {
            app: this.app, settings, resources: new StickyResources(),
            sticky: { service, windows, tagIcons, groups, createShortcut: mode => createShortcut(this.name, mode), create: async (mode = windows.supported ? "floating" : "in-app") => {
                if (window.siyuan?.config?.readonly || window.siyuan?.config?.editor?.readOnly) throw new Error(t("sticky.readonly"));
                let id: string;
                try { id = await service.create(); }
                catch (error) {
                    if (!(error instanceof StickyTargetUnavailableError)) throw error;
                    showMessage(error.message, 7000);
                    this.openSetting();
                    return;
                }
                if (windows.mobile || mode === "document") await windows.openInApp(id);
                else if (mode === "in-app") await windows.openPanel(id);
                else await windows.open(id);
            } },
            openSettings: () => this.openSetting(),
            openManager: () => this.openManager(),
        };
        this.addIcons(`<symbol id="${ICON}" viewBox="0 0 32 32"><path d="M6 4h20v16l-8 8H6zM18 20h8M18 20v8M10 10h12M10 15h9" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></symbol>
            <symbol id="iconStickyAppearance" viewBox="0 0 24 24">
                <path d="m6 15 5-11 5 11m-8.2-4h6.4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
                <rect x="4" y="18" width="16" height="3" rx="1.5" fill="var(--sticky-paper, currentColor)" stroke="currentColor" stroke-width="1"/>
            </symbol>
            <symbol id="iconStickyCompanion" viewBox="0 0 24 24">
                <g fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M3.7 12.5V5.9q0-2.4 1.9-1.1L9 7q3-1 6 0l3.2-2.2q2-1.3 2 1.2v6.4q.8 7.1-8.2 7.1t-8.3-7Z"/>
                    <path d="M8.4 11.7v1m7.2-1v1M10.7 15q1.3 1.4 2.6 0"/>
                </g>
            </symbol>`);
        const plugin = this;
        this.addTab({ type: MANAGER_TAB,
            init() {
                this.element.classList.add("sn-manager-tab");
                const view = mount(StickyList, { target: this.element, props: { ctx: plugin.ctx } });
                plugin.mounted.set(this, view); plugin.views.add(view);
            },
            destroy() {
                const view = plugin.mounted.get(this);
                if (view && plugin.views.delete(view)) void unmount(view);
                plugin.mounted.delete(this);
            },
        });
        // 独立页签工厂先注册，再等待绑定位置，避免子窗口加载顺序导致不可用空壳。
        this.runtime = installSticky(this, this.ctx, this.views);
        const requested = (event: MessageEvent) => {
            if (event.data === "tag-icons-changed") this.run(() => tagIcons.load());
            if (event.data === "sticky-groups-changed") this.run(() => groups.load());
            if (getFrontend() !== "desktop") return;
            if (event.data?.type === "open-manager") this.run(() => this.openManager());
            if (event.data?.type === "open-settings") this.openSetting();
        };
        windows.channel?.addEventListener("message", requested);
        this.stopRequests = () => windows.channel?.removeEventListener("message", requested);
        this.groupsReady = groups.load().catch((error) => console.error("[syplugin-peek-sticky-notes] sticky groups load failed", error));
        await Promise.all([target.load(), this.groupsReady, tagIcons.load().catch((error) => console.error("[syplugin-peek-sticky-notes] tag icons load failed", error))]);
        // 思源可在异步 onload 完成前禁用插件，迟到的读取不能重新登记已释放的服务。
        if (this.unloaded) return;
        this.checkTarget();
        // 首页 DOM 和登记表按窗口隔离，子窗口也必须在服务就绪后发布提供方。
        this.stopHome = publishHomeProvider(this.ctx, this.name);
    }

    onLayoutReady() {
        if (this.unloaded) return;
        this.runtime?.ready();
        if (this.ctx.sticky.windows.mobile || getFrontend() === "desktop-window" || this.ready) return;
        this.ready = true;
        const { sticky, settings } = this.ctx;
        if (settings.get().stickyRestore === "group") {
            this.run(async () => {
                await this.groupsReady;
                if (this.unloaded) return;
                const group = sticky.groups?.get().find(({ id }) => id === settings.get().stickyRestoreGroup);
                await sticky.windows.restoreStartup(group);
            });
        } else void sticky.windows.restoreStartup().catch((error) => console.error("[syplugin-peek-sticky-notes] restore session failed", error));
    }

    async openManager() {
        const windows = this.ctx.sticky.windows;
        if (windows.mobile) { this.openMobilePage(false); return; }
        if (windows.supported && getFrontend() === "desktop-window") { windows.channel?.postMessage({ type: "open-manager" }); return; }
        const options = { app: this.app, custom: { id: this.name + MANAGER_TAB, icon: ICON, title: t("sticky.manager"), data: {} }, forceCurrentWindow: true };
        await openTab(options);
        const current = windows.native?.getCurrentWindow();
        if (current && !current.isDestroyed()) { if (current.isMinimized()) current.restore(); current.show(); current.focus(); }
    }

    private openMobilePage(chooser: boolean) {
        const current = this.mobilePage;
        if (current && !current.dialog.element.dataset.dialogClosing) {
            if (current.chooser === chooser) return;
            current.dialog.destroy();
        }
        const { dialog } = svelteDialog({
            title: t(chooser ? "stickyPicker" : "sticky.manager"), component: StickyList,
            props: { ctx: this.ctx, chooser, onClose: () => dialog.destroy() },
            width: "100%", height: "100%", contentClass: "sn-mobile-page", restoreFocus: false,
            callback: () => { if (this.mobilePage?.dialog === dialog) this.mobilePage = undefined; },
        });
        this.mobilePage = { chooser, dialog };
    }

    openSetting() {
        if (this.ctx.sticky.windows.supported && getFrontend() === "desktop-window") {
            this.ctx.sticky.windows.channel?.postMessage({ type: "open-settings" }); return;
        }
        this.closeSettings?.();
        const view = svelteDialog({ title: t("sticky.settings"), component: Settings, props: { ctx: this.ctx },
            width: this.ctx.sticky.windows.mobile ? "100%" : "820px", height: this.ctx.sticky.windows.mobile ? "100%" : "min(540px, 80dvh)",
            callback: () => { this.closeSettings = undefined; } });
        this.closeSettings = view.close;
        const current = this.ctx.sticky.windows.native?.getCurrentWindow();
        if (current && !current.isDestroyed()) { if (current.isMinimized()) current.restore(); current.show(); current.focus(); }
    }

    private run(action: () => void | Promise<unknown>) {
        void Promise.resolve().then(action).catch((error) => {
            console.error("[syplugin-peek-sticky-notes] command failed", error);
            showMessage(readThrownMessage(error, t("sticky.failed")), 7000, "error");
        });
    }

    private checkTarget() {
        if (this.unloaded || getFrontend() === "desktop-window") return;
        const store = this.ctx.sticky.service.target;
        const target = store.get();
        void stickyTargetWarning(target).then((warning) => {
            if (warning && !this.unloaded && store.get() === target) showMessage(warning, 7000);
        }).catch((error) => console.error("[syplugin-peek-sticky-notes] target check failed", error));
    }

    async onDataChanged(reason?: TPluginDataChangeReason) {
        const { sticky } = this.ctx;
        await Promise.all([sticky.service.target.reload(), sticky.tagIcons?.load(), sticky.groups?.load()
            .catch((error) => console.error("[syplugin-peek-sticky-notes] reload sticky groups failed", error))]);
        this.checkTarget();
        if (reason !== "overwrite") sticky.service.invalidate(false);
    }

    async onunload() {
        this.unloaded = true;
        try { await this.ctx.sticky.windows.flushOpenEditors(); }
        catch (error) {
            console.error("[syplugin-peek-sticky-notes] flush note editors failed", error);
            showMessage(t("sticky.flushEditsFailed"), 7000, "error");
        }
        this.mobilePage?.dialog.destroy();
        this.stopHome?.(); this.stopRequests?.(); this.closeSettings?.();
        this.ctx.sticky.windows.dispose(); this.runtime?.dispose(); this.ctx.resources.dispose(); this.ctx.sticky.service.dispose();
        try { if (!this.ctx.sticky.windows.mobile) saveLayout(() => {}); }
        catch (error) { console.error("[syplugin-peek-sticky-notes] save layout failed", error); }
        const views = [...this.views]; this.views.clear();
        await Promise.all([this.ctx.sticky.service.target.flush(), this.ctx.sticky.tagIcons?.flush()
            .catch((error) => console.error("[syplugin-peek-sticky-notes] flush tag icons failed", error)), this.ctx.sticky.groups?.flush()
            .catch((error) => console.error("[syplugin-peek-sticky-notes] flush sticky groups failed", error)), ...views.map((view) => unmount(view))]);
    }
}
