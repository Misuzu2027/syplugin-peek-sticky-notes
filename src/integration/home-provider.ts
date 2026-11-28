import { mount, unmount } from "svelte";
import type { PluginContext } from "@/context";
import { t } from "@/i18n";
import { StickyHomeCardModel } from "./home-card-model";
import HomeCard from "./HomeCard.svelte";
import type { HomeWidgetBridge, HomeWidgetProvider, HomeWidgetInstance } from "./home-api";

const READY_EVENT = "siyuan-home-ready";

/** 每个思源窗口独立登记公共提供方；首页先后加载均不依赖相邻插件源码或内部实例。 */
export function publishHomeProvider(ctx: PluginContext, pluginName: string): () => void {
    const sessions = new Set<HomeWidgetInstance>();
    let bridge: HomeWidgetBridge | undefined;
    let unregister = () => {};
    const provider: HomeWidgetProvider = {
        plugin: pluginName, id: "sticky", label: t("sticky.label"),
        mount(container, context, config) {
            if (context.signal.aborted) throw new DOMException("", "AbortError");
            const model = new StickyHomeCardModel(ctx, config);
            let view: { closeMenus(): void } | undefined;
            let disposed = false;
            const dispose = () => {
                if (disposed) return;
                disposed = true; model.dispose(); context.signal.removeEventListener("abort", dispose); sessions.delete(session);
                if (view) { view.closeMenus(); void unmount(view); }
            };
            const session: HomeWidgetInstance = {
                refresh: (reason) => model.refresh(reason),
                setInteractionBlocked(blocked) {
                    model.setInteractionBlocked(blocked);
                    // 原生菜单挂在卡片之外，必须随宿主布局手势同步关闭，不能依赖组件下一轮更新。
                    if (blocked) view?.closeMenus();
                },
                exportConfig: () => model.exportConfig(), dispose,
            };
            try {
                view = mount(HomeCard, { target: container, props: { model, tagIcons: ctx.sticky.tagIcons, createShortcut: ctx.sticky.createShortcut } }) as { closeMenus(): void };
                context.setTitle(t("sticky.label"));
                sessions.add(session); context.signal.addEventListener("abort", dispose, { once: true });
                if (context.signal.aborted) dispose();
                return session;
            } catch (error) { dispose(); throw error; }
        },
    };
    const publish = () => {
        const current = (globalThis as typeof globalThis & { siyuanHome?: HomeWidgetBridge }).siyuanHome;
        if (!current || current === bridge) return;
        unregister(); bridge = current; unregister = current.registerWidgetProvider(provider);
    };
    globalThis.addEventListener(READY_EVENT, publish); publish();
    return () => { globalThis.removeEventListener(READY_EVENT, publish); unregister(); for (const session of [...sessions]) session.dispose(); };
}
