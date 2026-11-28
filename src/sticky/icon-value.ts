type StickyIcon = { text: string; src?: never } | { src: string; text?: never };
const attrEntities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", "#34": '"', "#39": "'" };

/** 思源将原生图标写入文档的 blocks.ial，attributes 表不索引 icon。 */
export function readDocumentIcon(ial?: string | null): string {
    if (!ial?.startsWith("{:")) return "";
    // 按属性配对读取，避免把其他属性值里的 icon= 当成属性名。
    let value = "";
    for (const [, name, content] of ial.matchAll(/\s+([^\s="{}]+)="([^"]*)"/g)) {
        if (name === "icon") value = content;
    }
    return value.replace(/&(amp|lt|gt|quot|apos|#34|#39);/g, (_, key: string) => attrEntities[key]);
}

/** Render document icon attributes as text or image URLs, never as markup. */
export function stickyIcon(value: string | undefined): StickyIcon | undefined {
    const icon = value?.trim();
    if (!icon || icon.length > 4096) return;
    if (/^[\da-f]{1,6}(?:-[\da-f]{1,6}){0,23}$/i.test(icon)) {
        const points = icon.split("-").map((point) => Number.parseInt(point, 16));
        if (points.every((point) => point >= 0x20 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff))) {
            return { text: String.fromCodePoint(...points) };
        }
        return;
    }
    if (/^(?:[#*\d]\ufe0f?\u20e3|[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}\u200d\ufe0f\u{e0020}-\u{e007f}]+)$/u.test(icon)) return { text: icon };
    if (/^\/?api\/icon\/getDynamicIcon\?[^\s#]+$/.test(icon)) return { src: `/${icon.replace(/^\//, "")}` };
    if (/^https?:\/\//i.test(icon)) {
        try {
            const url = new URL(icon);
            return !url.username && !url.password ? { src: url.href } : undefined;
        } catch { return; }
    }
    if (!/\.(?:avif|bmp|gif|ico|jpe?g|png|svg|webp)$/i.test(icon)) return;
    const path = icon.replace(/^\//, "");
    const parts = path.split("/");
    if (parts.some((part) => !part || part === "." || part === ".." || /[\\:\u0000-\u001f\u007f]/.test(part))) return;
    const local = parts.map(encodeURIComponent).join("/");
    return { src: /^(assets|emojis)\//.test(path) ? `/${local}` : `/emojis/${local}` };
}

export function createTitleIcon(document: Document): HTMLSpanElement {
    const element = document.createElement("span");
    element.className = "sn-title-icon";
    element.setAttribute("aria-hidden", "true");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const use = document.createElementNS(svg.namespaceURI, "use");
    use.setAttribute("href", "#iconFile");
    svg.append(use);
    element.append(svg);
    return element;
}

/** 也在独立的桌面吸附页执行，必须只使用参数和 DOM。 */
export function paintTitleIcon(element: HTMLElement, icon: StickyIcon | undefined): void {
    const fallback = element.firstElementChild as SVGElement;
    const previous = fallback.nextElementSibling;
    if (icon?.src && previous?.getAttribute("src") === icon.src) return;
    previous?.remove();
    fallback.style.display = "";
    if (icon?.text) {
        const emoji = element.ownerDocument.createElement("span");
        emoji.textContent = icon.text;
        element.append(emoji);
        fallback.style.display = "none";
    } else if (icon?.src) {
        const img = element.ownerDocument.createElement("img");
        img.alt = "";
        img.hidden = true;
        img.referrerPolicy = "no-referrer";
        img.onload = () => {
            if (img.parentElement !== element) return;
            fallback.style.display = "none";
            img.hidden = false;
        };
        img.onerror = () => img.remove();
        img.src = icon.src;
        element.append(img);
    }
}
