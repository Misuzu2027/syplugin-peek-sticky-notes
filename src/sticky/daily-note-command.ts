import type { Plugin } from "siyuan";
import type { PluginContext } from "@/context";
import { t } from "@/i18n";
import type { NotebookInfo } from "@/kernel";
import { svelteDialog } from "@/libs/dialog";
import SelectField from "@/ui/SelectField.svelte";
import type { SelectFieldProps } from "@/ui/types";
import { createDailyNoteAction } from "./daily-note";

function chooseNotebook(notebooks: NotebookInfo[], signal: AbortSignal): Promise<string | undefined> {
    return new Promise((resolve) => {
        const view = svelteDialog<SelectFieldProps<string>>({
            title: t("sticky.dailyChooseNotebook"),
            component: SelectField,
            width: "460px",
            contentClass: "b3-dialog__content",
            props: {
                ariaLabel: t("common.selectOption"),
                options: notebooks.map(({ id, name }) => ({ value: id, label: name })),
                onchange: (id) => { resolve(id); view.close(); },
            },
            callback: () => {
                signal.removeEventListener("abort", cancel);
                resolve(undefined);
            },
        });
        function cancel() { view.close(); }
        signal.addEventListener("abort", cancel, { once: true });
        view.dialog.element.querySelector<HTMLButtonElement>(".sn-dropdown__trigger")?.focus();
    });
}

export function installDailyNoteCommand(plugin: Plugin, ctx: PluginContext, run: (action: () => Promise<void>) => void): () => void {
    const { windows } = ctx.sticky;
    const controller = new AbortController();
    const { signal } = controller;
    const openDailyNote = createDailyNoteAction({
        appId: ctx.app.appId,
        signal,
        selectNotebook: (notebooks) => {
            if (signal.aborted) return Promise.resolve(undefined);
            windows.focusCurrentWindow();
            return chooseNotebook(notebooks, signal);
        },
        open: (id) => windows.open(id),
    });
    const callback = () => run(async () => {
        try {
            await openDailyNote();
        } catch (error) {
            if (signal.aborted) return;
            windows.focusCurrentWindow();
            throw error;
        }
    });
    plugin.addCommand({ langKey: "stickyOpenTodayDailyNote", hotkey: "⌥⇧⌘5", callback, globalCallback: callback });
    return () => controller.abort();
}
