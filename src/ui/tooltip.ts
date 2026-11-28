import { menuText } from "./menu";

/** SiYuan renders delegated labels as HTML and older handlers URL-decode them. */
export function tooltipText(label: string): string {
    return menuText(label).replace(/%/g, "&#37;");
}
