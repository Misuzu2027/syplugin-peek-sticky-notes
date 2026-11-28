import { t } from "@/i18n";
import type { ControlMenuItem } from "@/ui/menu";
import type { StickySurfaceKind } from "./management";
import { STICKY_COLORS, type StickyColor, type StickyNote } from "./model";

export function noteColorItems(note: StickyNote, pending: boolean, change: (color: StickyColor) => void): ControlMenuItem[] {
    return STICKY_COLORS.map((color) => ({
        label: t(`sticky.color.${color}`), swatch: color, checked: note.color === color, disabled: pending,
        select: () => { if (note.color !== color) change(color); },
    }));
}

type CardActions = {
    desktop: boolean; mobile: boolean; opening: boolean; updating: boolean;
    colors: ControlMenuItem[]; windowItems?: ControlMenuItem[];
    document(event: MouseEvent): void;
    locate(kind: StickySurfaceKind): void;
    star(): void; rename(): void; icon(): void; tags(): void;
    archive(): void; detach(): void; remove(): void;
};

export function noteMenuItems(note: StickyNote, actions: CardActions): ControlMenuItem[] {
    const items: ControlMenuItem[] = [
        { label: t("sticky.noteMenu.open"), icon: "iconFile", select: actions.document },
    ];
    if (!note.archived && !actions.mobile) {
        if (actions.desktop) items.push({ label: t("sticky.openFloating"), icon: "iconOpenWindow", disabled: actions.opening, select: () => actions.locate("desktop") });
        items.push({ label: t("sticky.openPanel"), icon: "iconOpen", disabled: actions.opening, select: () => actions.locate("in-app") });
        if (actions.windowItems?.length) items.push({ type: "separator" }, ...actions.windowItems);
    }
    return [...items,
        { type: "separator" },
        { label: t(note.managerPinned ? "manager.unstar" : "manager.star"), icon: "iconStar", disabled: actions.updating, select: actions.star },
        { label: t("sticky.color"), icon: "iconTheme", disabled: actions.updating, children: actions.colors },
        { type: "separator" },
        { label: t("sticky.rename"), icon: "iconEdit", select: actions.rename },
        { label: t("sticky.documentIcon"), icon: "iconEmoji", select: actions.icon },
        { label: t("sticky.documentTags"), icon: "iconTags", select: actions.tags },
        { type: "separator" },
        { label: t(note.archived ? "sticky.unarchive" : "sticky.archive"), icon: note.archived ? "iconUndo" : "iconInbox", select: actions.archive },
        { label: t("sticky.detach"), icon: "iconMove", select: actions.detach },
        { label: t("sticky.deleteDocument"), icon: "iconTrashcan", warning: true, select: actions.remove },
    ];
}
