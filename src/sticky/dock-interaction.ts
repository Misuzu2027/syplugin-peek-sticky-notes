const POPUPS = ".sn-note__popup, .b3-menu, .b3-dialog";

/** Report temporary interactions that must finish before a docked editor folds away. */
export function listenDockInteraction(doc: Document, send: (active: boolean) => void): () => void {
    const view = doc.defaultView;
    if (!view) return () => {};

    const listeners = new AbortController();
    const options = { capture: true, signal: listeners.signal };
    const pressed = new Set<number>();
    let composing = false;
    let popups: Element[] = [];
    let popupVisible = false;
    let reported = false;

    const publish = () => {
        const active = pressed.size > 0 || composing || popupVisible;
        if (reported === active) return;
        reported = active;
        send(active);
    };
    const refreshPopups = () => {
        popups = [...doc.querySelectorAll(POPUPS)];
        popupVisible = popups.some((popup) => {
            if (popup.closest(".fn__none, [hidden], [aria-hidden=true]") || !popup.getClientRects().length) return false;
            const { display, visibility } = view.getComputedStyle(popup);
            return display !== "none" && visibility !== "hidden" && visibility !== "collapse";
        });
        publish();
    };
    const containsPopup = (node: Node) => {
        if (node.nodeType !== Node.ELEMENT_NODE) return false;
        const element = node as Element;
        return element.matches(POPUPS) || element.querySelector(POPUPS) !== null;
    };
    const observer = new MutationObserver((records) => {
        // Selection and typing mutate the editor frequently. Only rescan for affected popup elements.
        if (popups.some((popup) => !popup.isConnected) || records.some(({ target, type, addedNodes }) =>
            type === "attributes" ? (target as Element).matches(POPUPS) || popups.some((popup) => target.contains(popup))
                : [...addedNodes].some(containsPopup))) refreshPopups();
    });
    observer.observe(doc.documentElement, { subtree: true, childList: true, attributes: true,
        attributeFilter: ["class", "style", "hidden", "aria-hidden", "open"] });

    const release = (event: PointerEvent) => {
        if (pressed.delete(event.pointerId)) publish();
    };
    doc.addEventListener("pointerdown", (event) => {
        if (event.button !== 0) return;
        pressed.add(event.pointerId);
        publish();
    }, options);
    doc.addEventListener("pointerup", release, options);
    doc.addEventListener("pointercancel", release, options);
    doc.addEventListener("lostpointercapture", release, options);
    doc.addEventListener("pointermove", (event) => {
        if (event.pointerType !== "touch" && !(event.buttons & 1)) release(event);
    }, options);
    doc.addEventListener("compositionstart", () => { composing = true; publish(); }, options);
    doc.addEventListener("compositionend", () => { composing = false; publish(); }, options);
    view.addEventListener("blur", () => { pressed.clear(); composing = false; publish(); }, { signal: listeners.signal });
    refreshPopups();

    return () => {
        listeners.abort();
        observer.disconnect();
        pressed.clear();
        composing = false;
        popupVisible = false;
        publish();
    };
}
