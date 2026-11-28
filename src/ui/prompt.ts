import { svelteDialog } from "@/libs/dialog";

import PromptDialog from "./PromptDialog.svelte";

/**
 * 单行文本输入弹窗。原来的 inputDialogSync 用 HTML 字符串拼表单，
 * 这里改成 Svelte 组件，复用 TextField / FormField / DialogActions。
 */
export function promptDialogSync(args: {
    title: string;
    label: string;
    placeholder?: string;
    defaultValue?: string;
    width?: string;
}): Promise<string | null> {
    return new Promise((resolve) => {
        let close = () => {};
        const dialog = svelteDialog({
            title: args.title,
            width: args.width ?? "460px",
            component: PromptDialog,
            // 宿主 Escape／右上角关闭也必须结束等待，避免调用方一直停在忙碌状态。
            callback: () => resolve(null),
            props: {
                label: args.label,
                placeholder: args.placeholder,
                defaultValue: args.defaultValue,
                onSave: (value: string) => {
                    resolve(value);
                    close();
                },
                onCancel: () => {
                    resolve(null);
                    close();
                },
            },
        });
        close = dialog.close;
    });
}
