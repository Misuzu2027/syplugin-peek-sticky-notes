/**
 * 插件文案。`onload` 时用 `plugin.i18n` 初始化，之后任何模块都能直接 `t()`，
 * 不必把 i18n 对象一路传进组件。
 *
 * 文案放在 `public/i18n/zh-CN.json` / `en.json`，键名扁平、按模块加前缀（`home.`、`sp.`）。
 * 占位符写成 `${name}`，与思源自带文案一致。缺键时返回键名本身，界面上一眼能看出漏了哪条。
 */
let messages: Record<string, string> = {};

export function setI18n(source: unknown): void {
    messages = source && typeof source === "object" ? (source as Record<string, string>) : {};
}

export function t(key: string, vars?: Record<string, string | number>): string {
    let text = messages[key];
    if (typeof text !== "string") {
        return key;
    }
    if (vars) {
        for (const [name, value] of Object.entries(vars)) {
            text = text.split(`\${${name}}`).join(String(value));
        }
    }
    return text;
}
