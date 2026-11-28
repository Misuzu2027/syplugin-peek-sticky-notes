import type { App } from "siyuan";
import type { DeviceSettingsStore } from "./settings";
import type { StickyResources } from "./data/resources";
import type { StickyContext } from "./sticky/context";

export interface PluginContext {
    app: App;
    settings: DeviceSettingsStore;
    resources: StickyResources;
    sticky: StickyContext;
    openSettings(section?: string): void;
    openManager(): void | Promise<void>;
}
