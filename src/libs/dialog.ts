/*
 * Copyright (c) 2024 by frostime. All Rights Reserved.
 * @Author       : frostime
 * @Date         : 2024-03-23 21:37:33
 * @FilePath     : /src/libs/dialog.ts
 * @LastEditTime : 2025-08-16 15:39:48
 * @Description  : Kits about dialogs
 */
import { Dialog } from "siyuan";
import { type Component, mount, unmount } from "svelte";

interface IConfirmDialogArgs {
    title: string;
    content: string | HTMLElement;
    confirm?: (ele?: HTMLElement) => void;
    cancel?: (ele?: HTMLElement) => void;
    width?: string;
    height?: string;
}

export const confirmDialog = (args: IConfirmDialogArgs) => {
    const { title, content, confirm, cancel, width, height } = args;

    const dialog = new Dialog({
        title,
        content: `<div class="b3-dialog__content">
    <div class="ft__breakword">
    </div>
</div>
<div class="b3-dialog__action">
    <button class="b3-button b3-button--cancel">${window.siyuan.languages.cancel}</button><div class="fn__space"></div>
    <button class="b3-button b3-button--text" id="confirmDialogConfirmBtn">${window.siyuan.languages.confirm}</button>
</div>`,
        width: width,
        height: height
    });

    const target: HTMLElement = dialog.element.querySelector(".b3-dialog__content>div.ft__breakword");
    if (typeof content === "string") {
        target.innerHTML = content;
    } else {
        target.appendChild(content);
    }

    const btnsElement = dialog.element.querySelectorAll(".b3-button");
    btnsElement[0].addEventListener("click", () => {
        if (cancel) {
            cancel(target);
        }
        dialog.destroy();
    });
    btnsElement[1].addEventListener("click", () => {
        if (confirm) {
            confirm(target);
        }
        dialog.destroy();
    });
};


export const svelteDialog = <Props extends object>(args: {
    title: string,
    component: Component<Props>,
    props: Props,
    width?: string,
    height?: string,
    contentClass?: string,
    restoreFocus?: boolean,
    callback?: () => void;
}) => {
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    let componentInstance: ReturnType<typeof mount> | undefined;
    // 内容区和按钮区作为对话框正文的直接子节点，按钮才能停在底部，长表单在内容区里滚。
    const dialog = new Dialog({
        title: args.title,
        content: `<div class="sn-dialog${args.contentClass ? ` ${args.contentClass}` : ""}"></div>`,
        width: args.width,
        height: args.height,
        destroyCallback: () => {
            if (componentInstance) {
                void unmount(componentInstance);
            }
            args.callback?.();
            if (args.restoreFocus !== false) queueMicrotask(() => { if (trigger?.isConnected) trigger.focus({ preventScroll: true }); });
        },
    });
    const host = dialog.element.querySelector(".sn-dialog");
    if (host) {
        componentInstance = mount(args.component, {
            target: host as HTMLElement,
            props: args.props,
        });
    }
    return {
        component: componentInstance,
        dialog,
        close: dialog.destroy.bind(dialog),
    };
}
