import type { TextFieldType } from "./types";

/**
 * 清空按钮只在有内容、可清空且未禁用时出现。
 * 日期输入保留浏览器原生交互，不叠加项目按钮。
 */
export function isClearVisible(
    type: TextFieldType,
    value: string,
    clearable: boolean,
    disabled: boolean,
): boolean {
    return clearable && type !== "date" && type !== "time" && !disabled && value.length > 0;
}

/**
 * 复选组增删。返回新数组，保持勾选顺序，避免 bind:value 收不到变更。
 */
export function toggleSelection(values: readonly string[], value: string, checked: boolean): string[] {
    if (checked) {
        return values.includes(value) ? [...values] : [...values, value];
    }
    return values.filter((item) => item !== value);
}
