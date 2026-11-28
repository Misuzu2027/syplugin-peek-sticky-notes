import { t } from "@/i18n";
import { createDailyNote, flushTransaction, listNotebooks, querySql, setLocalStorageVal, type NotebookInfo } from "@/kernel";
import { isBlockId, sqlStr } from "@/utils/sql-util";

const DAILY_NOTEBOOK_KEY = "local-dailynoteid";

interface DailyNoteActionOptions {
    appId: string;
    selectNotebook: (notebooks: NotebookInfo[]) => Promise<string | undefined>;
    open: (id: string) => Promise<void>;
    signal: AbortSignal;
}

function isReadonly(): boolean {
    const config = window.siyuan.config;
    return Boolean(config?.readonly || config?.editor?.readOnly);
}

async function resolveNotebook({ appId, selectNotebook, signal }: DailyNoteActionOptions): Promise<string | undefined> {
    const notebooks = (await listNotebooks()).filter((notebook) => !notebook.closed && isBlockId(notebook.id));
    if (signal.aborted) return;
    if (notebooks.length === 0) throw new Error(t("sticky.dailyNoNotebook"));
    if (notebooks.length === 1) return notebooks[0].id;

    const lastId = window.siyuan.storage[DAILY_NOTEBOOK_KEY];
    const lastNotebook = notebooks.find((notebook) => notebook.id === lastId);
    if (lastNotebook) return lastNotebook.id;

    const chosen = await selectNotebook(notebooks);
    if (signal.aborted || !chosen || !notebooks.some((notebook) => notebook.id === chosen)) return;
    if (!isReadonly()) await setLocalStorageVal(appId, DAILY_NOTEBOOK_KEY, chosen);
    if (signal.aborted) return;
    window.siyuan.storage[DAILY_NOTEBOOK_KEY] = chosen;
    return chosen;
}

async function findTodayDailyNote(notebook: string): Promise<{ id: string } | undefined> {
    const today = new Date();
    const month = String(today.getMonth() + 1).padStart(2, "0");
    const day = String(today.getDate()).padStart(2, "0");
    const date = `${today.getFullYear()}${month}${day}`;
    const [note] = await querySql<{ id: string }>(`
        select b.id
        from attributes a join blocks b on b.id = a.block_id and b.box = a.box
        where a.box = ${sqlStr(notebook)} and a.block_id = a.root_id and b.id = b.root_id and b.type = 'd'
          and a.name = ${sqlStr(`custom-dailynote-${date}`)} and a.value = ${sqlStr(date)}
        order by b.id
        limit 1
    `);
    return note;
}

export function createDailyNoteAction(options: DailyNoteActionOptions): () => Promise<void> {
    const { appId, open, signal } = options;
    let pending = false;
    const run = async () => {
        const notebook = await resolveNotebook(options);
        if (signal.aborted || !notebook) return;

        const note = await findTodayDailyNote(notebook);
        if (signal.aborted) return;
        if (note) {
            if (!isBlockId(note.id)) throw new Error(t("sticky.dailyInvalidDocument"));
            await open(note.id);
            return;
        }

        if (isReadonly()) throw new Error(t("sticky.dailyReadonly"));
        const id = await createDailyNote(notebook, appId);
        if (signal.aborted) return;
        if (!isBlockId(id)) throw new Error(t("sticky.dailyInvalidDocument"));
        await flushTransaction();
        if (!signal.aborted) await open(id);
    };

    return async () => {
        if (pending || signal.aborted) return;
        pending = true;
        try {
            await run();
        } catch (error) {
            if (!signal.aborted) throw error;
        } finally {
            pending = false;
        }
    };
}
