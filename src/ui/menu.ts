export type ControlMenuItem = { type: "separator" } | {
    type?: never;
    label: string;
    icon?: string;
    swatch?: string;
    warning?: boolean;
    disabled?: boolean;
    checked?: boolean;
    children?: ControlMenuItem[];
    oncheck?: (checked: boolean) => boolean | void;
    select?: (event: MouseEvent) => void;
};
/** 思源菜单标签接受 HTML；通用控件只允许纯文本，不能把提供方标签当成模板。 */
export function menuText(label: string): string {
    return label.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}
