import type { DocumentOpenModifiers } from "./document-open";

export type StickySurfaceKind = "desktop" | "in-app";

export function stickySurfaceForClick(desktopSupported: boolean, modifiers?: DocumentOpenModifiers): StickySurfaceKind {
    return desktopSupported && !modifiers?.ctrlKey && !modifiers?.metaKey ? "desktop" : "in-app";
}

export type StickySurfaceState = "closed" | "opening" | "visible" | "docked" | "minimized";
export interface StickySurface {
    kind: StickySurfaceKind;
    state: StickySurfaceState;
    pinned: boolean;
    display?: string;
    dockAvailable?: boolean;
}
export interface StickyPanelSessionEntry { id: string }
export interface StickyPanelOpenOptions { focus?: boolean; deferDockedEditor?: boolean }
export interface StickyPanelSurface {
    open(id: string, options?: StickyPanelOpenOptions): void;
    close(id: string): void;
    dispose(): void;
    surface?(id: string): StickySurface;
    list?(): StickyPanelSessionEntry[];
    dock?(id: string): void;
    setFullscreen?(fullscreen: boolean): void;
    locate?(id: string): void;
    subscribe?(listener: () => void): () => void;
}
