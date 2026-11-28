import type { Companion } from "./model";

const assets = import.meta.glob<string>("./companion-art/*", {
    eager: true, query: "?inline", import: "default",
});
export function companionArt(id: Companion, pose: "peek" | "low" | "tail" = "peek"): string {
    const path = `./companion-art/${id}-${pose}`;
    return assets[path + ".svg"] ?? assets[path + ".webp"];
}
export function randomLowPose() { return Math.random() < .5; }

export function dockArt(id: Companion | undefined, low: boolean) {
    return id ? { upright: id === "whalePot", head: companionArt(id, low ? "low" : "peek"), tail: companionArt(id, "tail") } : undefined;
}
// Even the shortest free edge segment must fit a title row and its continuation.
export function companionInset(height: number) {
    return Math.max(4, Math.min(27, Math.floor((height - 34) / 2)));
}

/** Self-contained for use in the isolated native tab renderer. */
export function paintCompanion(button: HTMLElement, art: ReturnType<typeof dockArt>, inset: number) {
    button.style.setProperty("--sn-companion-inset", inset + "px");
    button.toggleAttribute("data-companion-art", !!art);
    button.toggleAttribute("data-upright", !!art?.upright);
    const face = button.querySelector(".sn-companion-paper");
    if (art && !face) {
        const paper = button.ownerDocument.createElement("span");
        paper.className = "sn-companion-paper";
        paper.setAttribute("aria-hidden", "true");
        button.prepend(paper);
    } else if (!art) face?.remove();
    for (const name of ["head", "tail"] as const) {
        if (art) button.style.setProperty("--sn-" + name, "url(" + JSON.stringify(art[name]) + ")");
        else button.style.removeProperty("--sn-" + name);
    }
}
