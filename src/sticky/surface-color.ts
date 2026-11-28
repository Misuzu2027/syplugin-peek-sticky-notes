/** 主题样式加载后再读取实际底色，避免原生边框与网页短暂使用不同的主题色。 */
export function watchSurfaceColor(element: HTMLElement, changed: (cssColor: string) => void): () => void {
    let frame: number | undefined;
    let previous: string | undefined;
    let active = true;
    const sync = () => {
        if (frame !== undefined) return;
        frame = requestAnimationFrame(() => {
            frame = undefined;
            if (!active) return;
            const color = getComputedStyle(element).backgroundColor;
            if (color === previous) return;
            previous = color;
            changed(color);
        });
    };
    const observer = new MutationObserver(sync);
    observer.observe(element, { attributes: true, attributeFilter: ["data-color"] });
    const themeAttributes = ["class", "style", "data-theme-mode", "data-theme-light", "data-theme-dark"];
    observer.observe(document.documentElement, { attributes: true, attributeFilter: themeAttributes });
    observer.observe(document.body, { attributes: true, attributeFilter: themeAttributes });
    document.head.addEventListener("load", sync, true);
    sync();
    return () => {
        active = false; observer.disconnect(); document.head.removeEventListener("load", sync, true);
        if (frame !== undefined) cancelAnimationFrame(frame);
    };
}
