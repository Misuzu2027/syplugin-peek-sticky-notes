import { t } from "@/i18n";
import { isMacPlatform } from "@/utils/platform";

export function floatingClickHint(desktopSupported: boolean): string {
    if (!desktopSupported) return t("sticky.openPanel");
    return t("manager.floatHint", {
        desktop: t("sticky.openFloating"),
        inApp: t("sticky.openPanel"),
        modifier: isMacPlatform() ? "⌘" : "CTRL",
    });
}

export function documentClickHint(): string {
    const mac = isMacPlatform();
    return t("manager.documentHint", {
        modifier: mac ? "⌘" : "CTRL",
        shift: mac ? "⇧" : "Shift",
        alt: mac ? "⌥" : "Alt",
    });
}
