/**
 * `siyuan` 这个包只有类型，运行时由思源注入。
 * Vitest 把 `siyuan` 指到这里，纯逻辑测试可以 import 到间接依赖它的模块。
 */
export function fetchSyncPost(): Promise<never> {
    throw new Error("fetchSyncPost stub was not mocked in this test");
}

export function fetchPost(): never {
    throw new Error("fetchPost stub was not mocked in this test");
}

export function openTab(): void {}

export const openEmoji = undefined;

export function showMessage(): void {}

export class Plugin {}

export class Dialog {
    element = { querySelector: (): unknown => null };
    destroy(): void {}
}

export class Menu {
    addItem(): void {}
    open(): void {}
}

export class Protyle {
    destroy(): void {}
}

export class Constants {
    static readonly CB_GET_ALL = "cb-get-all";
    static readonly CB_GET_SCROLL = "cb-get-scroll";
    static readonly CB_GET_HL = "cb-get-hl";
}
