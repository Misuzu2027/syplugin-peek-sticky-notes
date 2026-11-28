import chromeCss from "./window-chrome.scss?inline";

const FRAME = "data-sn-sticky-window-frame";
const TAB = "data-sn-sticky-window-tab";
const ACTIVE = "data-sn-sticky-window-active";
const COLORS = "data-sn-sticky-window-colors";
const CONTROLS = "data-sn-sticky-window-controls";

function updateMarkers(previous: Set<Element>, next: Set<Element>, attribute: string) {
    for (const element of previous) if (!next.has(element)) element.removeAttribute(attribute);
    for (const element of next) if (!previous.has(element)) element.setAttribute(attribute, "");
}

/** Limit host chrome changes to the layout paths of visible, managed sticky tabs. */
export class WindowChrome {
    private readonly tabs = new Set<Element>();
    private readonly observer: MutationObserver;
    private style?: HTMLStyleElement;
    private frames = new Set<Element>();
    private visibleTabs = new Set<Element>();

    constructor(private readonly doc: Document) {
        const Observer = doc.defaultView?.MutationObserver ?? MutationObserver;
        this.observer = new Observer(() => this.sync());
    }

    add(tab: Element) {
        this.tabs.add(tab);
        if (!this.style) {
            this.style = this.doc.createElement("style");
            this.style.dataset.snStickyWindowChrome = "";
            this.style.textContent = chromeCss;
            this.doc.head.append(this.style);
        }
        this.sync();
    }

    remove(tab: Element) {
        if (!this.tabs.delete(tab)) return;
        if (this.tabs.size) this.sync();
        else this.dispose();
    }

    dispose() {
        this.tabs.clear();
        this.observer.disconnect();
        this.apply(new Set(), new Set(), new Set(), false);
        this.style?.remove();
        this.style = undefined;
    }

    private sync() {
        this.observer.disconnect();
        const { body } = this.doc;
        const layouts = this.doc.getElementById("layouts");
        const toolbar = body.querySelector(":scope > .toolbar__window");
        const close = toolbar?.querySelector(":scope > #closeWindow");

        // Tab movement changes its ancestry. Observe those direct edges and the immediate
        // sticky surface metadata, so mutations inside the document editor do not reach here.
        this.observer.observe(body, { childList: true, attributes: true, attributeFilter: ["class"] });
        if (toolbar) this.observer.observe(toolbar, { childList: true, attributes: true, attributeFilter: ["class"] });
        if (close) this.observer.observe(close, { attributes: true, attributeFilter: ["id"] });
        const frames = new Set<Element>();
        const visibleTabs = new Set<Element>();
        const colors = new Set<string>();
        for (const tab of this.tabs) {
            this.observer.observe(tab, { childList: true, attributes: true, attributeFilter: ["class"] });
            const path: Element[] = [];
            for (let parent = tab.parentElement; parent && parent !== body; parent = parent.parentElement) {
                path.push(parent);
                this.observer.observe(parent, { childList: true });
            }
            const surfaces = Array.from(tab.children);
            for (const child of surfaces) this.observer.observe(child, { attributes: true, attributeFilter: ["class", "data-color", "data-window-chrome"] });
            if (!body.classList.contains("body--window") || !layouts?.contains(tab) || !tab.matches(".sn-sticky-tab:not(.fn__none)")) continue;
            const surfacesWithChrome = surfaces.filter((child) => child.getAttribute("data-window-chrome") === "true");
            if (!surfacesWithChrome.length) continue;
            visibleTabs.add(tab);
            for (const frame of path) frames.add(frame);
            for (const surface of surfacesWithChrome) {
                const color = surface.classList.contains("sn-sticky") && surface.getAttribute("data-color");
                if (color) colors.add(color);
            }
        }
        this.apply(frames, visibleTabs, colors, Boolean(close));
    }

    private apply(frames: Set<Element>, tabs: Set<Element>, colors: Set<string>, controls: boolean) {
        const { documentElement, body } = this.doc;
        updateMarkers(this.frames, frames, FRAME);
        updateMarkers(this.visibleTabs, tabs, TAB);
        this.frames = frames;
        this.visibleTabs = tabs;
        documentElement.toggleAttribute(ACTIVE, tabs.size > 0);
        body.toggleAttribute(CONTROLS, tabs.size > 0 && controls);
        const palette = [...colors].sort().join(" ");
        if (palette && documentElement.getAttribute(COLORS) !== palette) documentElement.setAttribute(COLORS, palette);
        if (!palette) documentElement.removeAttribute(COLORS);
    }
}
