import type { Companion } from "./model";

const portraits = import.meta.glob<string>("./companion-portraits/*", {
    eager: true, query: "?inline", import: "default",
});

export function companionPortrait(id: Companion): string {
    const path = "./companion-portraits/" + id;
    return portraits[path + ".svg"] ?? portraits[path + ".webp"];
}
