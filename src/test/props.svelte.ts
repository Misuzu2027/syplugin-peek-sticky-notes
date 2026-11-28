/** 用真实 Svelte 响应式属性驱动组件生命周期测试。 */
export function reactiveProps<T extends object>(initial: T): T {
    const props = $state(initial);
    return props;
}
