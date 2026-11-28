// 此文件由 siyuan-home/scripts/sync-home-api.mjs 生成，请修改源 public/siyuan-home-api.d.ts。
/** 外部插件卡片的唯一公共契约。仅作类型导入；实现和样式均由提供方打包。 */
export type HomeJson = null | boolean | number | string | HomeJson[] | { [key: string]: HomeJson };
export type HomeConfig = { [key: string]: HomeJson };
export type HomeConfigResult = { ok: true; config: HomeConfig } | { ok: false; message: string };
export type HomeRefreshReason = "initial" | "retry" | "visible" | "day";

/** 每次挂载拥有独立上下文；配置弹窗是草稿，不得修改正在展示的卡片。 */
export interface HomeMountContext {
    instanceId: string;
    mode: "view" | "configure";
    /** 卸载时先终止信号；异步结果必须检查它，避免写回已释放的视图。 */
    signal: AbortSignal;
    setTitle(title: string): void;
}

/** 提供方负责容器内全部交互，首页只管理卡片外壳、持久化与挂载生命周期。 */
export interface HomeWidgetInstance {
    refresh?(reason: HomeRefreshReason): void | Promise<void>;
    /** 处理挂在容器外的菜单或编辑器焦点；容器自身另由宿主 inert 阻止交互。 */
    setInteractionBlocked?(blocked: boolean): void;
    exportConfig(): HomeConfigResult;
    /** 必须同步停止订阅、计时器和编辑器；重复调用应无副作用。 */
    dispose(): void;
}

export interface HomeWidgetProvider {
    plugin: string;
    id: string;
    label: string;
    /** 仅修改传入容器；Vue、Svelte 或原生 DOM 的挂载与卸载均由提供方完成。 */
    mount(container: HTMLElement, context: HomeMountContext, config: HomeConfig): HomeWidgetInstance;
}

/** 每个思源前端窗口独立发布；不得跨窗口保存 DOM、函数或实例引用。 */
export interface HomeWidgetBridge {
    registerWidgetProvider(provider: HomeWidgetProvider): () => void;
    listWidgetProviders(): HomeWidgetProvider[];
    subscribe(listener: () => void): () => void;
}
