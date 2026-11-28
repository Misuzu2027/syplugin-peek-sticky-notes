import { getBlock, getDefaultDocCreatePath, listNotebooks, querySql, type NotebookInfo } from "@/kernel";
import { t } from "@/i18n";
import { isBlockId, sqlStr } from "@/utils/sql-util";
import { readDocumentIcon } from "./icon-value";
import type { StickyTarget } from "./model";

export type StickyParentDocument = Pick<Block, "id" | "content" | "hpath"> & { icon?: string };

function parentDocument({ id, content, hpath, ial }: Pick<Block, "id" | "content" | "hpath" | "ial">): StickyParentDocument {
    return { id, content, hpath, icon: readDocumentIcon(ial) };
}

export function openTargetNotebook(notebooks: readonly NotebookInfo[], id: string): NotebookInfo | undefined {
    return isBlockId(id) ? notebooks.find((item) => item.id === id && !item.closed) : undefined;
}

export async function readStickyParent(notebook: string, id: string): Promise<StickyParentDocument | undefined> {
    if (!isBlockId(notebook) || !isBlockId(id)) return;
    const block = await getBlock(id);
    if (block?.type === "d" && block.box === notebook) return parentDocument(block);
}

export async function searchStickyParents(notebook: string, query: string): Promise<StickyParentDocument[]> {
    if (!isBlockId(notebook)) return [];
    const keyword = query.trim();
    const id = keyword.toLowerCase();
    if (isBlockId(id)) {
        const parent = await readStickyParent(notebook, id);
        return parent ? [parent] : [];
    }
    const needle = sqlStr(keyword.toLowerCase());
    const matches = (column: string) => `instr(lower(${column}), ${needle}) > 0`;
    const rows = await querySql<Pick<Block, "id" | "content" | "hpath" | "ial">>(`
        select d.id, d.content, d.hpath, d.ial from blocks d
        where d.type = 'd' and d.box = ${sqlStr(notebook)}
        ${keyword ? `and (${["content", "tag", "name", "alias", "memo"].map((field) => matches(`d.${field}`)).join(" or ")}
            or exists (select 1 from blocks b where b.root_id = d.id and b.box = d.box and b.type != 'd'
                and (${matches("b.content")} or ${matches("b.tag")})))` : ""}
        order by ${keyword ? `${matches("d.content")} desc, ` : ""}d.updated desc, d.id
        limit 30
    `);
    return rows.map(parentDocument);
}

export function stickyParentPath(document: StickyParentDocument): string {
    const suffix = `/${document.content}`;
    const { hpath } = document;
    if (hpath.endsWith(suffix)) return hpath.slice(0, -suffix.length) || "/";
    return hpath.substring(0, hpath.lastIndexOf("/")) || "/";
}

export async function stickyTargetWarning(target: StickyTarget): Promise<string | undefined> {
    if (!target.notebook && !target.parentId) return;
    const notebook = openTargetNotebook(await listNotebooks(), target.notebook);
    if (!notebook) return t("sticky.notebookFallback");
    if (target.parentId && !await readStickyParent(notebook.id, target.parentId)) {
        return t("sticky.parentFallback");
    }
}

export class StickyTargetUnavailableError extends Error {
    constructor() { super(t("sticky.targetRequired")); }
}

export async function resolveStickyTarget(target: StickyTarget): Promise<{ notebook: string; path: string; parentId?: string }> {
    const notebooks = await listNotebooks();
    const notebook = openTargetNotebook(notebooks, target.notebook);
    if (notebook) {
        const parent = await readStickyParent(notebook.id, target.parentId);
        return parent ? { notebook: notebook.id, path: parent.hpath, parentId: parent.id } : { notebook: notebook.id, path: "" };
    }

    const fallback = await getDefaultDocCreatePath();
    if (!openTargetNotebook(notebooks, fallback.box)) throw new StickyTargetUnavailableError();
    // 思源路径模板末段是默认文档名。以 / 结尾时，前面的各段都属于父路径。
    const directories = fallback.path.trim().split("/").slice(0, -1);
    const parents: string[] = [];
    for (const directory of directories) {
        if (directory === "..") parents.pop();
        else if (directory && directory !== ".") parents.push(directory);
    }
    return { notebook: fallback.box, path: parents.length ? `/${parents.join("/")}` : "" };
}
