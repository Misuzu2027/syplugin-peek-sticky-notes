import { Menu, openEmoji } from "siyuan";
import { t } from "@/i18n";
import { stickyIcon } from "./icon-value";
import type { StickyService } from "./service";

export function pickStickyIcon(anchor: HTMLElement, write: (value: string) => Promise<void>, onError: (error: unknown) => void): void {
    const bounds = anchor.getBoundingClientRect();
    const position = { x: bounds.left, y: bounds.bottom, w: bounds.width, h: bounds.height };
    const select = (value: string) => {
        if (!anchor.isConnected) return;
        const icon = value.trim();
        if (icon && !stickyIcon(icon)) { onError(new Error(t("sticky.invalidIcon"))); return; }
        void write(icon).catch(onError);
    };
    if (typeof openEmoji === "function") {
        openEmoji({ position, hideDynamicIcon: true, selectedCB: select });
        return;
    }
    const menu = new Menu();
    for (const emoji of ["📝", "📌", "💡", "📚", "🧩", "💼", "🎯", "🍃", "📅", "☕"]) {
        const value = Array.from(emoji, (part) => part.codePointAt(0)!.toString(16)).join("-");
        menu.addItem({ label: emoji, click: () => select(value) });
    }
    menu.addItem({ label: t("common.restoreDefault"), click: () => select("") });
    menu.open(position);
}

export function editDocumentIcon(anchor: HTMLElement, service: StickyService, id: string, onError: (error: unknown) => void): void {
    pickStickyIcon(anchor, (icon) => service.setDocumentIcon(id, icon), onError);
}
