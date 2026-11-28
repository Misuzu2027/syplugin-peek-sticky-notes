import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import en from "../public/i18n/en.json";
import zh from "../public/i18n/zh-CN.json";

const mocks = vi.hoisted(() => ({ frontend: "desktop", load: vi.fn(), install: vi.fn(), ready: vi.fn(), disposeRuntime: vi.fn(),
    openInApp: vi.fn(), restore: vi.fn(), saveLayout: vi.fn(), publish: vi.fn(() => vi.fn()), openTab: vi.fn(), flush: vi.fn(), flushEditors: vi.fn(), disposeWindows: vi.fn(), showMessage: vi.fn(),
    target: { notebook: "", parentId: "" }, getBlock: vi.fn(), listNotebooks: vi.fn(),
    dialog: vi.fn((_options: { callback?: () => void }) => {
        const element = { dataset: { dialogClosing: "" } };
        const destroy = vi.fn(() => { element.dataset.dialogClosing = "true"; });
        return { close: destroy, dialog: { element, destroy } };
    }), current: { isDestroyed: () => false, isMinimized: () => true, restore: vi.fn(), show: vi.fn(), focus: vi.fn() } }));
vi.mock("siyuan", () => ({
    Plugin: class {
        name = "syplugin-peek-sticky-notes"; app = {}; data = {}; i18n = {};
        addTab = vi.fn(); addIcons = vi.fn(); addCommand = vi.fn();
        loadData = vi.fn(async () => undefined);
    },
    getFrontend: () => mocks.frontend, openTab: mocks.openTab, saveLayout: mocks.saveLayout, showMessage: mocks.showMessage,
    Dialog: class {}, Protyle: class {}, Constants: { CB_GET_ALL: [] },
}));
vi.mock("./sticky/install", () => ({ installSticky: mocks.install }));
vi.mock("./integration/home-provider", () => ({ publishHomeProvider: mocks.publish }));
vi.mock("./libs/dialog", () => ({ svelteDialog: mocks.dialog, confirmDialog: vi.fn() }));
vi.mock("./kernel", async (importActual) => ({ ...await importActual<typeof import("./kernel")>(),
    getBlock: mocks.getBlock, listNotebooks: mocks.listNotebooks }));
vi.mock("./sticky/target-store", () => ({ StickyTargetStore: class {
    load = mocks.load; reload = mocks.load; get = () => mocks.target; flush = mocks.flush;
} }));
vi.mock("./sticky/windows", () => ({ StickyWindows: class {
    mobile = ["mobile", "browser-mobile"].includes(mocks.frontend); supported = !this.mobile; native = { getCurrentWindow: () => mocks.current }; channel = undefined;
    openInApp = mocks.openInApp; restoreStartup = mocks.restore; dispose = mocks.disposeWindows; changed = vi.fn(); flushOpenEditors = mocks.flushEditors;
} }));
import StickyNotesPlugin from "./index";
import { StickyService } from "./sticky/service";
import type { PluginContext } from "./context";

beforeEach(() => {
    vi.clearAllMocks(); mocks.frontend = "desktop"; mocks.load.mockResolvedValue(undefined); mocks.restore.mockResolvedValue(undefined);
    mocks.target = { notebook: "", parentId: "" };
    mocks.install.mockReturnValue({ ready: mocks.ready, dispose: mocks.disposeRuntime });
    vi.stubGlobal("localStorage", { getItem: () => null });
    vi.stubGlobal("window", { siyuan: { config: { system: { workspaceDir: "Test" } } } });
});
afterEach(() => vi.unstubAllGlobals());
describe("independent sticky plugin startup", () => {
    it("registers both manager and note factories before asynchronous target loading finishes", async () => {
        let finish!: () => void;
        mocks.load.mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve; }));
        const plugin = new StickyNotesPlugin({} as never);
        const loading = plugin.onload();
        expect(plugin.addTab).toHaveBeenCalledWith(expect.objectContaining({ type: "sticky-manager" }));
        expect(mocks.install).toHaveBeenCalledTimes(1);
        expect(mocks.publish).not.toHaveBeenCalled();
        finish(); await loading;
        expect(mocks.publish).toHaveBeenCalledTimes(1);
    });
    it("does not publish destroyed services when target loading completes after unload", async () => {
        let finish!: () => void;
        mocks.load.mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve; }));
        const plugin = new StickyNotesPlugin({} as never), loading = plugin.onload();
        await plugin.onunload(); finish(); await loading; plugin.onLayoutReady();
        expect(mocks.publish).not.toHaveBeenCalled(); expect(mocks.restore).not.toHaveBeenCalled();
        expect(mocks.ready).not.toHaveBeenCalled(); expect(plugin.addCommand).not.toHaveBeenCalled();
    });
    it("publishes the local provider in native child windows without restoring main-window notes", async () => {
        mocks.frontend = "desktop-window";
        const plugin = new StickyNotesPlugin({} as never); await plugin.onload(); plugin.onLayoutReady();
        expect(mocks.ready).toHaveBeenCalledTimes(1);
        expect(mocks.openTab).not.toHaveBeenCalled(); expect(mocks.restore).not.toHaveBeenCalled();
        expect(mocks.publish).toHaveBeenCalledTimes(1); expect(plugin.addCommand).not.toHaveBeenCalled();
    });
    it.each(["mobile", "browser-mobile"])("reuses and reopens the library on %s", async (frontend) => {
        mocks.frontend = frontend;
        const plugin = new StickyNotesPlugin({} as never);
        await plugin.onload(); plugin.onLayoutReady();
        await plugin.openManager(); await plugin.openManager();
        expect(mocks.dialog).toHaveBeenCalledTimes(1);
        expect(mocks.restore).not.toHaveBeenCalled();
        expect(mocks.openTab).not.toHaveBeenCalled();
        const first = mocks.dialog.mock.results[0].value;
        first.close();
        await plugin.openManager();
        mocks.dialog.mock.calls[0][0].callback?.();
        await plugin.openManager();
        expect(mocks.dialog).toHaveBeenCalledTimes(2);
        await plugin.onunload();
        expect(mocks.dialog.mock.results[1].value.close).toHaveBeenCalledOnce();
    });
    it("opens a newly created mobile document only after creation succeeds", async () => {
        mocks.frontend = "mobile";
        const plugin = new StickyNotesPlugin({} as never);
        await plugin.onload(); await plugin.openManager();
        const [ctx] = mocks.publish.mock.calls[0] as unknown as [PluginContext];
        const create = vi.spyOn(StickyService.prototype, "create")
            .mockRejectedValueOnce(new Error("create failed")).mockResolvedValue("20261117000000-aaaaaaa");
        try {
            await expect(ctx.sticky.create()).rejects.toThrow("create failed");
            expect(mocks.dialog.mock.results[0].value.close).not.toHaveBeenCalled();
            expect(mocks.openInApp).not.toHaveBeenCalled();
            await ctx.sticky.create();
            expect(mocks.openInApp).toHaveBeenCalledExactlyOnceWith("20261117000000-aaaaaaa");
        } finally { create.mockRestore(); await plugin.onunload(); }
    });
    it("publishes and restores only once when main layout readiness is repeated", async () => {
        const plugin = new StickyNotesPlugin({} as never); await plugin.onload(); plugin.onLayoutReady(); plugin.onLayoutReady();
        expect(mocks.publish).toHaveBeenCalledTimes(1); expect(mocks.restore).toHaveBeenCalledTimes(1);
        expect(mocks.openTab).not.toHaveBeenCalled();
    });
    it("warns once per reload for a missing parent and stops warning when it returns", async () => {
        const notebook = "20261118000000-aaaaaaa";
        const parentId = "20261118000000-bbbbbbb";
        mocks.target = { notebook, parentId };
        mocks.listNotebooks.mockResolvedValue([{ id: notebook, name: "Notes", closed: false }]);
        mocks.getBlock.mockResolvedValue(undefined);
        const plugin = new StickyNotesPlugin({} as never);
        plugin.i18n = zh;
        await plugin.onload();
        await vi.waitFor(() => expect(mocks.showMessage).toHaveBeenCalledExactlyOnceWith(zh["sticky.parentFallback"], 7000));

        await plugin.onDataChanged();
        await vi.waitFor(() => expect(mocks.showMessage).toHaveBeenCalledTimes(2));

        mocks.getBlock.mockResolvedValue({ id: parentId, type: "d", box: notebook });
        await plugin.onDataChanged();
        await vi.waitFor(() => expect(mocks.getBlock).toHaveBeenCalledTimes(3));
        expect(mocks.showMessage).toHaveBeenCalledTimes(2);
    });
    it.each([
        ["zh-CN", zh, "贴贴便签"],
        ["en", en, "Peek Sticky Notes"],
    ] as const)("opens the library with the %s command label and tab title", async (_locale, messages, title) => {
        const plugin = new StickyNotesPlugin({} as never);
        plugin.i18n = messages;
        await plugin.onload();
        await plugin.openManager();
        expect(plugin.i18n.stickyManager).toBe(title);
        expect(mocks.openTab).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
            custom: expect.objectContaining({ id: "syplugin-peek-sticky-notessticky-manager", title }),
        }));
        expect(mocks.current.restore).toHaveBeenCalledOnce();
        expect(mocks.current.focus).toHaveBeenCalledOnce();
    });
    it("restores the main window when settings are requested while it is minimized", async () => {
        const plugin = new StickyNotesPlugin({} as never); await plugin.onload(); plugin.openSetting();
        expect(mocks.dialog).toHaveBeenCalledTimes(1);
        expect(mocks.current.restore).toHaveBeenCalledTimes(1); expect(mocks.current.show).toHaveBeenCalledTimes(1); expect(mocks.current.focus).toHaveBeenCalledTimes(1);
    });
    it("flushes pending target writes even when the host cannot save its layout", async () => {
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});
        mocks.saveLayout.mockImplementationOnce(() => { throw new Error("layout unavailable"); });
        const plugin = new StickyNotesPlugin({} as never); await plugin.onload(); await plugin.onunload();
        expect(mocks.saveLayout).toHaveBeenCalledTimes(1); expect(mocks.flush).toHaveBeenCalledTimes(1);
        logged.mockRestore();
    });
    it("keeps windows and views alive until pending editor transactions are saved on unload", async () => {
        let finish!: () => void;
        mocks.flushEditors.mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve; }));
        const plugin = new StickyNotesPlugin({} as never); await plugin.onload();
        const unloading = plugin.onunload();
        expect(mocks.flushEditors).toHaveBeenCalledOnce();
        expect(mocks.disposeWindows).not.toHaveBeenCalled(); expect(mocks.disposeRuntime).not.toHaveBeenCalled();
        finish(); await unloading;
        expect(mocks.disposeWindows).toHaveBeenCalledOnce(); expect(mocks.disposeRuntime).toHaveBeenCalledOnce();
    });
});
