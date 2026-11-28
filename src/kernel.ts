import { fetchSyncPost, type SystemConfData } from "siyuan";

import { formatQuerySql, isBlockId, sqlStr } from "@/utils/sql-util";

export class KernelError extends Error {}

async function call<T>(url: string, data: unknown): Promise<T> {
    const res = await fetchSyncPost(url, data);
    if (res.code !== 0) {
        throw new KernelError(res.msg || `${url} failed with code ${res.code}`);
    }
    return res.data as T;
}

/**
 * 本插件访问 `/api/query/sql` 的唯一出口。
 * 统一压缩空白，并在外层没有 LIMIT 时补全量上限，避免被内核默认的 64 条静默截断。
 */
export async function querySql<T = Block>(stmt: string): Promise<T[]> {
    const rows = await call<T[] | null>("/api/query/sql", { stmt: formatQuerySql(stmt) });
    return rows ?? [];
}

/** 写入事务完成不代表 SQL 索引已更新；需要立即查询刚写入的数据时等待索引落库。 */
export async function flushTransaction(): Promise<void> {
    await call("/api/sqlite/flushTransaction", {});
}

export async function updateBlockMarkdown(id: string, markdown: string): Promise<void> {
    await call("/api/block/updateBlock", { id, dataType: "markdown", data: markdown });
}

export async function renameDocByID(id: string, title: string): Promise<void> {
    await call("/api/filetree/renameDocByID", { id, title });
}

export interface NotebookInfo { id: string; name: string; closed: boolean }
export async function listNotebooks(): Promise<NotebookInfo[]> {
    return (await call<{ notebooks: NotebookInfo[] }>("/api/notebook/lsNotebooks", {})).notebooks ?? [];
}

export interface NativeTagNode {
    label: string;
    name?: string;
    count?: number;
    children?: NativeTagNode[] | null;
}

export async function listTagTree(): Promise<NativeTagNode[]> {
    // getTag 会保存排序配置。独立窗口的配置副本可能过时，直接向内核读取当前值。
    const config = await call<SystemConfData | null>("/api/system/getConf", undefined);
    const sort = config?.conf?.tag?.sort;
    if (!Number.isInteger(sort)) throw new KernelError("Missing or invalid tag sort in SiYuan configuration");
    return await call<NativeTagNode[] | null>("/api/tag/getTag", { sort, ignoreMaxListHint: true }) ?? [];
}

export async function getBlockAttrs(id: string): Promise<Record<string, string>> {
    if (!isBlockId(id)) throw new KernelError("Invalid block ID");
    return await call<Record<string, string>>("/api/attr/getBlockAttrs", { id }) ?? {};
}

export async function setBlockAttrs(id: string, attrs: Record<string, string>): Promise<void> {
    if (!isBlockId(id)) throw new KernelError("Invalid block ID");
    await call("/api/attr/setBlockAttrs", { id, attrs });
}

export async function getDefaultDocCreatePath(): Promise<{ box: string; path: string }> {
    // 未传入上下文笔记本时，内核读取全局文档树设置并渲染路径模板。
    return call("/api/filetree/getDocCreateSavePath", { notebook: "" });
}

export async function createDocWithMd(notebook: string, path: string, markdown: string, parentID?: string): Promise<string> {
    if (!isBlockId(notebook)) throw new KernelError("Invalid notebook ID");
    if (parentID !== undefined && !isBlockId(parentID)) throw new KernelError("Invalid parent document ID");
    return call<string>("/api/filetree/createDocWithMd", { notebook, path, markdown, parentID });
}

export async function createDailyNote(notebook: string, app: string): Promise<string | undefined> {
    if (!isBlockId(notebook)) throw new KernelError("Invalid notebook ID");
    const data = await call<{ id?: string } | null>("/api/filetree/createDailyNote", { notebook, app });
    return data?.id;
}

export async function setLocalStorageVal(app: string, key: string, val: string): Promise<void> {
    await call("/api/storage/setLocalStorageVal", { app, key, val });
}

export async function removeDocByID(id: string): Promise<void> {
    if (!isBlockId(id)) throw new KernelError("Invalid block ID");
    await call("/api/filetree/removeDocByID", { id });
}

export interface EmbedBlockView {
    id: string;
    rootId: string;
    type: string;
    html: string;
}

/**
 * 用和笔记里嵌入块相同的接口取回块 HTML。
 * 调用方要自己带上条数上限，避免一次拉回整库。
 */
export async function searchEmbed(stmt: string): Promise<EmbedBlockView[]> {
    const data = await call<{ blocks?: { block?: { id?: string; rootID?: string; type?: string; content?: string } }[] } | null>(
        "/api/search/searchEmbedBlock",
        {
            embedBlockID: "",
            stmt: formatQuerySql(stmt),
            excludeIDs: [],
            headingMode: 0,
            breadcrumb: false,
        },
    );
    return (data?.blocks ?? []).flatMap((item) => {
        const block = item.block;
        if (!block?.id) {
            return [];
        }
        return [{ id: block.id, rootId: block.rootID ?? "", type: block.type ?? "", html: block.content ?? "" }];
    });
}

export type RecentDocSort = "viewedAt" | "created" | "updated" | "openAt" | "closedAt";

export interface RecentDoc {
    rootID: string;
    icon?: string;
    title?: string;
    viewedAt?: number;
    closedAt?: number;
    openAt?: number;
}

/** 思源「最近文档」列表。五种排序和 Ctrl+E 右上角的下拉框一致。 */
export async function getRecentDocs(sortBy: RecentDocSort): Promise<RecentDoc[]> {
    const data = await call<RecentDoc[] | null>("/api/storage/getRecentDocs", { sortBy });
    return data ?? [];
}

export async function getBlock(id: string): Promise<Block | undefined> {
    if (!isBlockId(id)) {
        return undefined;
    }
    const rows = await querySql(`
        select * from blocks
        where id = ${sqlStr(id)}
        limit 1
    `);
    return rows[0];
}

export interface ProxyResponse {
    status: number;
    body: string;
}

/**
 * 由内核进程代发 HTTP 请求。
 * Super Productivity 的本地 API 拒绝带 Origin 头的请求，前端 fetch 一律 403，只能绕道内核。
 */
export async function forwardProxy(options: {
    url: string;
    method: string;
    headers: Record<string, string>;
    body?: unknown;
    timeout?: number;
}): Promise<ProxyResponse> {
    return call<ProxyResponse>("/api/network/forwardProxy", {
        url: options.url,
        method: options.method,
        timeout: options.timeout ?? 7000,
        contentType: "application/json",
        headers: Object.entries(options.headers).map(([key, value]) => ({ [key]: value })),
        payload: options.body ?? {},
    });
}
