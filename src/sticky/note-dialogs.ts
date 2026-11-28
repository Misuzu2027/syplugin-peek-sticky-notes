import { t } from "@/i18n";
import { confirmDialog, svelteDialog } from "@/libs/dialog";
import { promptDialogSync } from "@/ui/prompt";
import type { StickyContext } from "./context";
import { deleteConfirmation } from "./delete-confirmation";
import DocumentTags from "./DocumentTags.svelte";
import type { StickyNote } from "./model";

export async function promptNoteTitle(note: StickyNote, save: (value: string) => void) {
    const value = await promptDialogSync({ title: t("sticky.rename"), label: t("sticky.rename"), defaultValue: note.title });
    if (value !== null && value.trim() !== note.title) save(value);
}

export function openNoteTags(sticky: StickyContext, id: string, closed: () => void) {
    const dialog = svelteDialog({ title: t("sticky.documentTags"), component: DocumentTags, width: "460px",
        props: { id, service: sticky.service, tagIcons: sticky.tagIcons, onclose: () => dialog.close() }, callback: closed });
    return dialog.close;
}

export function confirmNoteRemoval(sticky: StickyContext, note: StickyNote, descendants: number | undefined,
    run: (operation: () => Promise<void>) => void, removed?: () => void) {
    confirmDialog({ title: t(descendants === undefined ? "sticky.detach" : "sticky.deleteDocument"),
        content: deleteConfirmation(note.title, descendants),
        confirm: () => run(async () => {
            if (descendants === undefined) await sticky.service.detach(note.id);
            else { await sticky.service.remove(note.id, descendants); sticky.windows.close(note.id); }
            removed?.();
        }),
    });
}
