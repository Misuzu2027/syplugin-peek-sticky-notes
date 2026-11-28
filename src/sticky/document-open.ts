import type { openTab } from "siyuan";
import { isMacPlatform } from "@/utils/platform";

/** A MouseEvent can be passed directly; only modifier keys cross windows. */
export interface DocumentOpenModifiers {
    ctrlKey?: boolean;
    metaKey?: boolean;
    shiftKey?: boolean;
    altKey?: boolean;
}

export function readDocumentOpenModifiers(value: unknown): DocumentOpenModifiers | undefined {
    if (!value || typeof value !== "object" || Array.isArray(value)) return;
    const keys = value as Record<string, unknown>;
    return { ctrlKey: keys.ctrlKey === true, metaKey: keys.metaKey === true, shiftKey: keys.shiftKey === true, altKey: keys.altKey === true };
}

/**
 * Follow SiYuan document-link clicks (Shift > Alt > Ctrl/Cmd):
 * https://github.com/siyuan-note/siyuan/blob/master/app/src/util/uri.ts#L39-L48
 * https://github.com/siyuan-note/siyuan/blob/master/app/src/protyle/util/compatibility.ts#L506-L519
 */
export function resolveDocumentOpenOptions(modifiers: DocumentOpenModifiers = {}, mac = isMacPlatform()):
    Pick<Parameters<typeof openTab>[0], "position" | "keepCursor"> {
    if (modifiers.shiftKey === true) return { position: "bottom" };
    if (modifiers.altKey === true) return { position: "right" };
    const onlyControl = mac ? modifiers.metaKey === true && modifiers.ctrlKey !== true
        : modifiers.ctrlKey === true && modifiers.metaKey !== true;
    return onlyControl ? { keepCursor: true } : {};
}
