import type { StickyService } from "./service";
import type { StickyWindows } from "./windows";
import type { StickyOpenMode } from "./model";
import type { StickyTagIcons } from "./tag-icons";
import type { StickyGroups } from "./groups";
export interface StickyContext {
    service: StickyService;
    windows: StickyWindows;
    tagIcons?: StickyTagIcons;
    groups?: StickyGroups;
    createShortcut(mode: StickyOpenMode): string;
    create(mode?: StickyOpenMode): Promise<void>;
}
