/**
 * 把抛出值收成一行提示。
 *
 * 思源 `Plugin.saveData` 等接口拒绝时给的是 `{code, msg, data}`，不是 `Error`；
 * `String(对象)` 和 `new Error(对象)` 都会变成 `[object Object]`，可读原因在 `msg` 上。
 * 移植自 `syplugin-combined-search` 的 `utils/thrown-message.ts`。
 */
export function readThrownMessage(error: unknown, fallback: string): string {
    if (typeof error === "string") {
        const text = error.trim();
        if (text) return text;
    } else if (error instanceof Error) {
        const text = error.message.trim();
        if (text) return text;
    } else if (error && typeof error === "object" && "msg" in error) {
        const msg = (error as { msg?: unknown }).msg;
        if (typeof msg === "string" && msg.trim()) return msg.trim();
    }
    return fallback;
}
