import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_DEVICE_SETTINGS, DeviceSettingsStore, normalizeDeviceSettings } from "./settings";

afterEach(() => vi.unstubAllGlobals());
describe("sticky device settings", () => {
    it("normalizes untrusted values and keeps restoration policies explicit", () => {
        expect(normalizeDeviceSettings(null)).toEqual(DEFAULT_DEVICE_SETTINGS);
        expect(normalizeDeviceSettings({ stickyFontSize: 100, stickyColor: "invalid", stickyAlwaysOnTop: "true", stickyRestore: "never", managerSurfaceFirst: "panel" }))
            .toEqual({ ...DEFAULT_DEVICE_SETTINGS, stickyFontSize: 32 });
        expect(normalizeDeviceSettings({ stickyFontSize: 9, stickyColor: "blue", stickyRotateColors: false, stickyAlwaysOnTop: true,
            stickyRestore: "pinned", managerSurfaceFirst: "in-app" }))
            .toEqual({ ...DEFAULT_DEVICE_SETTINGS, stickyFontSize: 10, stickyColor: "blue", stickyRotateColors: false, stickyAlwaysOnTop: true,
                stickyRestore: "pinned", managerSurfaceFirst: "in-app" });
        expect(normalizeDeviceSettings({ stickyRestore: "group", stickyRestoreGroup: " plan " }))
            .toMatchObject({ stickyRestore: "group", stickyRestoreGroup: "plan" });
    });
    it("isolates preferences by plugin identity and publishes saved normalized values", () => {
        const data = new Map<string, string>();
        vi.stubGlobal("localStorage", { getItem: (key: string) => data.get(key), setItem: (key: string, value: string) => data.set(key, value) });
        const store = new DeviceSettingsStore("syplugin-peek-sticky-notes");
        const listener = vi.fn(); const stop = store.subscribe(listener);
        store.update({ stickyFontSize: 18, stickyColor: "pink", stickyRotateColors: false, managerSurfaceFirst: "in-app" });
        expect(store.get().stickyFontSize).toBe(18);
        expect(JSON.parse(data.get("syplugin-peek-sticky-notes:device-settings"))).toEqual(store.get());
        expect(new DeviceSettingsStore("syplugin-peek-sticky-notes").get()).toMatchObject({ stickyRotateColors: false, managerSurfaceFirst: "in-app" });
        expect(data.has("siyuan-home:device-settings")).toBe(false);
        expect(listener).toHaveBeenCalledTimes(2);
        expect(listener).toHaveBeenLastCalledWith(expect.objectContaining({ managerSurfaceFirst: "in-app" }));
        stop();
    });
    it("keeps display choices across separate window stores and fills omitted or invalid values", () => {
        const data = new Map([["notes:device-settings", JSON.stringify({ stickyFontSize: 20,
            stickyToolbarDisplay: { appearance: false, star: "false" }, stickyInfoDisplay: { updated: "true" } })]]);
        vi.stubGlobal("localStorage", { getItem: (key: string) => data.get(key), setItem: (key: string, value: string) => data.set(key, value) });
        const first = new DeviceSettingsStore("notes"), second = new DeviceSettingsStore("notes");
        expect(first.get()).toMatchObject({
            stickyToolbarDisplay: { star: true, companion: true, appearance: false, pin: true, reset: true, open: true },
            stickyInfoDisplay: { created: false, updated: false },
        });
        first.update({ stickyToolbarDisplay: { star: false }, stickyInfoDisplay: { created: true } });
        second.update({ stickyToolbarDisplay: { companion: false }, stickyInfoDisplay: { updated: true } });
        first.reload();
        expect(first.get()).toEqual(second.get());
        expect(first.get()).toMatchObject({
            stickyFontSize: 20,
            stickyToolbarDisplay: { star: false, companion: false, appearance: false, pin: true, reset: true, open: true },
            stickyInfoDisplay: { created: true, updated: true },
        });
    });
    it("falls back safely when local storage contains invalid JSON", () => {
        vi.stubGlobal("localStorage", { getItem: () => "{" });
        expect(new DeviceSettingsStore("notes").get()).toEqual(DEFAULT_DEVICE_SETTINGS);
    });
});
