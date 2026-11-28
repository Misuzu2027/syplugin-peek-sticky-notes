import { writable, type Readable } from "svelte/store";
import type { StickySurfaceKind } from "./sticky/management";
import { COMPANIONS, PAPER_COLORS, type Companion, DEFAULT_STICKY_FONT_SIZE, stickyColor, stickyFontSize, type StickyColor, type RestorePolicy } from "./sticky/model";

export type StickyToolbarItem = "star" | "appearance" | "companion" | "pin" | "reset" | "open";
export type StickyInfoItem = "created" | "updated";

export const LIBRARY_PAGE_SIZES = [10, 20, 50, 100] as const;
export const DEFAULT_LIBRARY_PAGE_SIZE = 20;

export interface DeviceSettings {
    libraryPageSize: number;
    stickyTitleTemplate: string;
    stickyFontSize: number;
    stickyColor: StickyColor;
    stickyRotateColors: boolean;
    colorQueue: StickyColor[];
    companionQueue: Companion[];
    rotateCompanions: boolean;
    stickyAlwaysOnTop: boolean;
    stickyRestore: RestorePolicy;
    stickyRestoreGroup: string;
    managerSurfaceFirst: StickySurfaceKind;
    stickyToolbarDisplay: Record<StickyToolbarItem, boolean>;
    stickyInfoDisplay: Record<StickyInfoItem, boolean>;
}
type DeviceSettingsPatch = Partial<Omit<DeviceSettings, "stickyToolbarDisplay" | "stickyInfoDisplay">> & {
    stickyToolbarDisplay?: Partial<DeviceSettings["stickyToolbarDisplay"]>;
    stickyInfoDisplay?: Partial<DeviceSettings["stickyInfoDisplay"]>;
};
export const DEFAULT_DEVICE_SETTINGS: DeviceSettings = {
    libraryPageSize: DEFAULT_LIBRARY_PAGE_SIZE,
    stickyTitleTemplate: "", colorQueue: [...PAPER_COLORS], companionQueue: [], rotateCompanions: false,
    stickyFontSize: DEFAULT_STICKY_FONT_SIZE, stickyColor: "theme", stickyRotateColors: false, stickyAlwaysOnTop: false,
    stickyRestore: "all", stickyRestoreGroup: "", managerSurfaceFirst: "desktop",
    stickyToolbarDisplay: { star: true, appearance: true, companion: true, pin: true, reset: true, open: true },
    stickyInfoDisplay: { created: false, updated: false },
};
function orderedChoices<T extends string>(values: unknown, allowed: readonly T[]): T[] {
    if (!Array.isArray(values)) return [];
    return [...new Set(values.filter((id): id is T => allowed.includes(id)))];
}
export function normalizeDeviceSettings(raw: unknown): DeviceSettings {
    const value = (raw && typeof raw === "object" ? raw : {}) as DeviceSettingsPatch;
    const colorQueue = orderedChoices<StickyColor>(value.colorQueue ?? PAPER_COLORS, PAPER_COLORS);
    const companionQueue = orderedChoices(value.companionQueue, COMPANIONS);
    const toolbar = value.stickyToolbarDisplay;
    const info = value.stickyInfoDisplay;
    return {
        libraryPageSize: LIBRARY_PAGE_SIZES.find((size) => size === value.libraryPageSize) ?? DEFAULT_LIBRARY_PAGE_SIZE,
        stickyTitleTemplate: typeof value.stickyTitleTemplate === "string" ? value.stickyTitleTemplate.trim() : "",
        stickyFontSize: stickyFontSize(value.stickyFontSize),
        stickyColor: stickyColor(value.stickyColor),
        colorQueue, companionQueue, rotateCompanions: value.rotateCompanions === true && companionQueue.length > 0,
        stickyRotateColors: value.stickyRotateColors === true && colorQueue.length > 0,
        stickyAlwaysOnTop: value.stickyAlwaysOnTop === true,
        stickyRestore: value.stickyRestore === "pinned" || value.stickyRestore === "none" || value.stickyRestore === "group" ? value.stickyRestore : "all",
        stickyRestoreGroup: typeof value.stickyRestoreGroup === "string" ? value.stickyRestoreGroup.trim() : "",
        managerSurfaceFirst: value.managerSurfaceFirst === "in-app" ? "in-app" : "desktop",
        stickyToolbarDisplay: {
            star: toolbar?.star !== false,
            appearance: toolbar?.appearance !== false,
            companion: toolbar?.companion !== false,
            pin: toolbar?.pin !== false,
            reset: toolbar?.reset !== false,
            open: toolbar?.open !== false,
        },
        stickyInfoDisplay: { created: info?.created === true, updated: info?.updated === true },
    };
}
export class DeviceSettingsStore implements Readable<DeviceSettings> {
    readonly key: string;
    private readonly state;
    constructor(pluginName: string) {
        this.key = `${pluginName}:device-settings`;
        this.state = writable(this.read());
    }
    get subscribe() { return this.state.subscribe; }
    get(): DeviceSettings {
        let value = DEFAULT_DEVICE_SETTINGS;
        this.state.subscribe((next) => { value = next; })();
        return value;
    }
    update(patch: DeviceSettingsPatch): DeviceSettings {
        // Other window renderers can write before this window receives their storage event.
        const current = this.read();
        const next = normalizeDeviceSettings({
            ...current, ...patch,
            stickyToolbarDisplay: { ...current.stickyToolbarDisplay, ...patch.stickyToolbarDisplay },
            stickyInfoDisplay: { ...current.stickyInfoDisplay, ...patch.stickyInfoDisplay },
        });
        localStorage.setItem(this.key, JSON.stringify(next)); this.state.set(next); return next;
    }
    reload() { this.state.set(this.read()); }
    private read(): DeviceSettings {
        try {
            return normalizeDeviceSettings(JSON.parse(localStorage.getItem(this.key) ?? "null"));
        }
        catch { return normalizeDeviceSettings(null); }
    }
}
