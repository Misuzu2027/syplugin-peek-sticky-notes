import { adaptHotkey } from "siyuan";
import { t } from "@/i18n";
import { tooltipText } from "@/ui/tooltip";
import type { StickyOpenMode } from "./model";

export const CREATE_HOTKEYS = { floating: "⌥⇧⌘G", "in-app": "⌥⇧G", document: "" } as const;

export function createShortcut(plugin: string, mode: StickyOpenMode): string {
    const command = mode === "in-app" ? "stickyCreateInApp" : "stickyCreate";
    const binding = window.siyuan?.config?.keymap?.plugin?.[plugin]?.[command];
    const keys = binding?.bindings?.version === 1 && Array.isArray(binding.bindings.keys)
        ? binding.bindings.keys : [binding?.custom ?? binding?.default ?? CREATE_HOTKEYS[mode]];
    return keys.filter((key): key is string => typeof key === "string" && key.length > 0)
        .map(key => adaptHotkey(key)).join(" / ");
}

export function createButtonHint(mode: StickyOpenMode, shortcut?: (mode: StickyOpenMode) => string) {
    return (button: HTMLButtonElement) => {
        const refresh = () => {
            const label = t(mode === "floating" ? "sticky.createFloating" : mode === "in-app" ? "sticky.createInApp" : "manager.create");
            const keys = shortcut?.(mode);
            button.setAttribute("aria-label", tooltipText(keys ? `${label} · ${keys}` : label));
        };
        refresh();
        button.addEventListener("pointerenter", refresh);
        button.addEventListener("focus", refresh);
        return () => {
            button.removeEventListener("pointerenter", refresh);
            button.removeEventListener("focus", refresh);
        };
    };
}
