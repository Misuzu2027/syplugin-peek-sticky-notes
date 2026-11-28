import type { NativeWindow } from "./native";

export interface WindowRequest { id: string; token: string }
/** 只认本次拆窗请求，不接管其它文档窗口或宿主恢复的旧页签。 */
export function matchesWindowRequest(win: Pick<NativeWindow, "webContents">, origin: string, plugin: string, request: WindowRequest): boolean {
    try {
        if (!request.token) return false;
        const url = new URL(win.webContents?.getURL() ?? "");
        if (url.origin !== origin || url.pathname !== "/stage/build/app/window.html") return false;
        const tabs = JSON.parse(url.searchParams.get("json") ?? "null");
        if (!Array.isArray(tabs) || tabs.length !== 1) return false;
        const model = tabs[0]?.children;
        return model?.instance === "Custom" && model.customModelType === plugin + (request.id === "picker" ? "sticky-picker" : "sticky-note")
            && model.customModelData?.windowToken === request.token
            && (request.id === "picker" || model.customModelData?.docId === request.id);
    } catch { return false; }
}
