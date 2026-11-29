import { createDocWithMd, flushTransaction, getBlock, getBlockAttrs, querySql, removeDocByID, renameDocByID, setBlockAttrs } from "@/kernel";
import { t } from "@/i18n";
import { isBlockId, sqlStr } from "@/utils/sql-util";
import { STICKY_COMPANION, companionId, type Companion, STICKY_COLOR, STICKY_FONT, STICKY_MARK, STICKY_STATE, STICKY_MANAGER_PIN, stickyColor, stickyFontSize,
    type StickyNote, type StickyTarget, type StickyColor } from "./model";
import { expandStickyTitleTemplate } from "./title-template";
import { resolveStickyTarget } from "./target";
import { readDocumentIcon } from "./icon-value";

interface StickyRow {
    companion?: string;
    id: string; content: string; summary: string; updated: string; hpath: string; state: string; color: string; font: string;
    created?: string; ial?: string; tags?: string; documentTags?: string; managerPinned?: string;
}
/** spans.content 是 HTML 转义的索引文本；只解码一遍，保留标签本身输入的实体字样。 */
function indexedTag(value: string): string {
    const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
    return value.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);/gi, (entity, name: string) => {
        if (!name.startsWith("#")) return entities[name.toLowerCase()];
        const hex = name[1].toLowerCase() === "x", point = Number.parseInt(name.slice(hex ? 2 : 1), hex ? 16 : 10);
        return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : entity;
    });
}
/** 文档 tags 属性使用逗号；span 标签用独立分隔符聚合，保留正文标签中的逗号和空格。 */
function readTags(documentTags = "", spanTags = ""): string[] {
    return [...new Set([...documentTags.split(","), ...spanTags.split("\u001f").map(indexedTag)].map((tag) => tag.trim()).filter(Boolean))]
        .sort((a, b) => a.localeCompare(b));
}
export class StickyCreationError extends Error {
    constructor(readonly docId: string, readonly cause?: unknown) { super(t("sticky.createPartial")); }
}
export class StickyNoteUnavailableError extends Error {
    constructor(readonly docId: string) { super(t("sticky.notFound")); }
}
export function readStickyRow(row: StickyRow): StickyNote {
    return { id: row.id, title: row.content, summary: row.summary ?? "", updated: row.updated, hpath: row.hpath,
        created: row.created || row.id.slice(0, 14), icon: readDocumentIcon(row.ial),
        archived: row.state === "archived", color: stickyColor(row.color), companion: companionId(row.companion), fontSize: row.font ? stickyFontSize(row.font) : null,
        managerPinned: row.managerPinned === "1", isSticky: true,
        tags: readTags(row.documentTags ?? "", row.tags ?? ""), documentTags: readTags(row.documentTags ?? "") };
}
function summarySql(root: string) {
    // 容器块与子块都有索引文本，预览只拼接正文块，保留换行并避免重复。
    return `coalesce((select group_concat(c.content, char(10)) from blocks c
        where c.root_id = ${root} and c.type not in ('d', 'l', 'i', 'b', 's')), '')`;
}
export async function listStickyNotes(documents?: ReadonlySet<string>, includeBody = true): Promise<StickyNote[]> {
    const ids = documents && [...documents].filter(isBlockId);
    if (ids?.length === 0) return [];
    const affected = ids ? `and block_id in (${ids.map(sqlStr).join(", ")})` : "";
    // 思源为文档 tags 属性和正文标签统一建立 spans，root_id 不包括子文档。
    const rows = await querySql<StickyRow>(`
        select b.id, b.content, b.created, b.updated, b.hpath, b.ial,
        ${includeBody ? summarySql("b.id") : "''"} as summary,
        coalesce((select group_concat(s.content, char(31)) from spans s where s.root_id = b.id and s.type like '%tag%'), '') as tags,
        (select value from attributes where block_id = b.id and name = 'tags') as documentTags,
        (select value from attributes where block_id = b.id and name = ${sqlStr(STICKY_STATE)}) as state,
        (select value from attributes where block_id = b.id and name = ${sqlStr(STICKY_COLOR)}) as color,
        (select value from attributes where block_id = b.id and name = ${sqlStr(STICKY_COMPANION)}) as companion,
        (select value from attributes where block_id = b.id and name = ${sqlStr(STICKY_MANAGER_PIN)}) as managerPinned,
        (select value from attributes where block_id = b.id and name = ${sqlStr(STICKY_FONT)}) as font
        from (select distinct block_id from attributes
            where name = ${sqlStr(STICKY_MARK)} and value = '1' ${affected}) marked
        join blocks b on b.id = marked.block_id and b.type = 'd'
        order by b.updated desc, b.id
    `);
    return rows.map(readStickyRow);
}
async function readDocument(id: string) {
    if (!isBlockId(id)) throw new StickyNoteUnavailableError(id);
    const block = await getBlock(id);
    if (!block || block.type !== "d") throw new StickyNoteUnavailableError(id);
    const attrs = await getBlockAttrs(id);
    return { block, attrs };
}
async function readStickyDocument(id: string) {
    const document = await readDocument(id);
    if (document.attrs[STICKY_MARK] !== "1") throw new StickyNoteUnavailableError(id);
    return document;
}
/** 编辑文档标签时直接读取文档属性，不把正文 spans 中的标签当成文档标签。 */
export async function readDocumentTags(id: string): Promise<string[]> {
    const { attrs } = await readDocument(id);
    return readTags(attrs.tags ?? "");
}
export interface DocumentTagPatch { add: readonly string[]; remove?: readonly string[] }

const pendingTagWrites = new Map<string, Promise<unknown>>();

export async function writeDocumentTags(id: string, { add, remove = [] }: DocumentTagPatch, { stickyOnly = false } = {}) {
    if (!isBlockId(id)) throw new StickyNoteUnavailableError(id);
    if (add.some((tag) => /[,\u0000-\u001f\u007f]/.test(tag))) throw new Error(t("sticky.documentTagsInvalid"));
    const apply = async () => {
        const { attrs } = await (stickyOnly ? readStickyDocument(id) : readDocument(id));
        const current = readTags(attrs.tags ?? "");
        const next = new Set(current);
        for (const tag of remove) next.delete(tag);
        for (const value of add) {
            const tag = value.trim();
            if (tag) next.add(tag);
        }
        const tags = [...next].sort((a, b) => a.localeCompare(b));
        const changed = tags.length !== current.length || tags.some((tag, index) => tag !== current[index]);
        if (changed) await writeStickyAttrs(id, { tags: tags.join(",") });
        return { tags, changed };
    };
    const locks = globalThis.navigator?.locks;
    if (locks) return locks.request(`syplugin-peek-sticky-notes:document-tags:${id}`, apply);
    const write = (pendingTagWrites.get(id) ?? Promise.resolve()).catch(() => {}).then(apply);
    pendingTagWrites.set(id, write);
    try { return await write; }
    finally { if (pendingTagWrites.get(id) === write) pendingTagWrites.delete(id); }
}

async function descendantFilter(id: string) {
    if (!isBlockId(id)) throw new StickyNoteUnavailableError(id);
    await flushTransaction();
    const { block } = await readStickyDocument(id);
    if (!block.path?.endsWith(`/${block.id}.sy`) || !isBlockId(block.box)) throw new Error(t("sticky.deleteDocumentCountFailed"));
    const prefix = `${block.path.slice(0, -3)}/`;
    return `from blocks where type = 'd' and box = ${sqlStr(block.box)} and instr(path, ${sqlStr(prefix)}) = 1`;
}
async function countStickyDescendants(id: string): Promise<number> {
    const [row] = await querySql<{ count: number }>(`select count(*) as count ${await descendantFilter(id)}`);
    if (!row || !Number.isSafeInteger(row.count) || row.count < 0) throw new Error(t("sticky.deleteDocumentCountFailed"));
    return row.count;
}
async function descendantIds(id: string): Promise<string[]> {
    const rows = await querySql<{ id: string }>(`select id ${await descendantFilter(id)} order by id`);
    const ids = rows.map((row) => row.id);
    if (!ids.every(isBlockId)) throw new Error(t("sticky.deleteDocumentCountFailed"));
    return ids;
}
export async function readStickyNote(id: string): Promise<StickyNote> {
    const { block, attrs } = await readStickyDocument(id);
    return readDocumentNote(id, block, attrs);
}
/** 原生编辑器可悬浮任意文档，但普通正文块不能被当成文档。 */
export async function readFloatingNote(id: string): Promise<StickyNote> {
    const { block, attrs } = await readDocument(id);
    return readDocumentNote(id, block, attrs);
}
async function readDocumentNote(id: string, block: Block, attrs: Record<string, string>): Promise<StickyNote> {
    const rows = await querySql<{ tags: string; summary: string }>(`
        select coalesce((select group_concat(s.content, char(31)) from spans s where s.root_id = ${sqlStr(id)} and s.type like '%tag%'), '') as tags,
        ${summarySql(sqlStr(id))} as summary
    `);
    // SiYuan loads the notebook list before plugins in both its main and detached windows.
    const notebooks: Notebook[] | undefined = globalThis.window?.siyuan?.notebooks;
    const notebookName = notebooks?.find((notebook) => notebook.id === block.box)?.name;
    return { id, title: block.content, updated: block.updated, hpath: block.hpath, summary: rows[0]?.summary ?? "",
        notebookName, created: block.created || id.slice(0, 14), icon: attrs.icon ?? "",
        archived: attrs[STICKY_STATE] === "archived", color: stickyColor(attrs[STICKY_COLOR]), companion: companionId(attrs[STICKY_COMPANION]),
        managerPinned: attrs[STICKY_MANAGER_PIN] === "1", isSticky: attrs[STICKY_MARK] === "1",
        fontSize: attrs[STICKY_FONT] ? stickyFontSize(attrs[STICKY_FONT]) : null,
        tags: readTags(attrs.tags ?? "", rows[0]?.tags ?? ""), documentTags: readTags(attrs.tags ?? "") };
}
/** 只补足便签标记及缺省状态，不改写文档、标签或已有的便签外观。 */
export async function makeStickyNote(id: string, color: StickyColor): Promise<void> {
    const { attrs } = await readDocument(id);
    const patch: Record<string, string> = { [STICKY_MARK]: "1" };
    if (!attrs[STICKY_STATE]) patch[STICKY_STATE] = "active";
    if (!attrs[STICKY_COLOR]) patch[STICKY_COLOR] = color;
    await writeStickyAttrs(id, patch);
}
/** 取消便签身份，不移除文档或其文档标签。 */
export async function detachStickyNote(id: string): Promise<void> {
    const { attrs } = await readStickyDocument(id);
    const patch: Record<string, string> = {};
    for (const name of Object.keys(attrs)) {
        if (name === STICKY_MARK || name.startsWith(`${STICKY_MARK}-`)) patch[name] = "";
    }
    // 官方 API 将空字符串与 null 等同为移除属性（siyuan-note/siyuan#5577）。
    await writeStickyAttrs(id, patch);
}
export function initialStickyAttrs(color: StickyColor, companion?: Companion): Record<string, string> {
    return { [STICKY_MARK]: "1", [STICKY_STATE]: "active", [STICKY_COLOR]: color, ...(companion ? { [STICKY_COMPANION]: companion } : {}) };
}
async function setStickyArchived(id: string, archived: boolean): Promise<boolean> {
    const { attrs } = await readStickyDocument(id);
    if ((attrs[STICKY_STATE] === "archived") === archived) return false;
    await writeStickyAttrs(id, { [STICKY_STATE]: archived ? "archived" : "active" });
    return true;
}
export async function writeStickyAttrs(id: string, attrs: Record<string, string>): Promise<void> {
    if (!isBlockId(id)) throw new StickyNoteUnavailableError(id);
    await setBlockAttrs(id, attrs);
    await flushTransaction();
}
export async function createStickyNote(target: StickyTarget, titleTemplate: string, color: StickyColor, companion?: Companion): Promise<string> {
    const [first, ...rest] = expandStickyTitleTemplate(titleTemplate);
    const resolved = await resolveStickyTarget(target);
    const prefix = `${resolved.path}/${first}`;
    let path = prefix;
    if (rest.length) {
        const rows = await querySql<{ hpath: string }>(`
            select hpath from blocks where type = 'd' and box = ${sqlStr(resolved.notebook)}
                and instr(hpath, ${sqlStr(prefix)}) = 1
        `);
        const occupied = new Set(rows.map((row) => row.hpath));
        const pathParts = [prefix, ...rest];
        for (let sequence = 1; ; sequence++) {
            path = pathParts.join(String(sequence).padStart(2, "0"));
            if (!occupied.has(path)) break;
        }
    }
    const id = await createDocWithMd(resolved.notebook, path, "", resolved.parentId);
    try { await writeStickyAttrs(id, initialStickyAttrs(color, companion)); }
    catch (cause) { throw new StickyCreationError(id, cause); }
    return id;
}
export const stickyRepository = { list: listStickyNotes, read: readStickyNote, create: createStickyNote,
    readFloating: readFloatingNote, makeSticky: makeStickyNote, detach: detachStickyNote,
    attrs: writeStickyAttrs, setArchived: setStickyArchived, documentTags: readDocumentTags, updateDocumentTags: writeDocumentTags,
    async rename(id: string, title: string) {
        if (!isBlockId(id)) throw new StickyNoteUnavailableError(id);
        await renameDocByID(id, title); await flushTransaction();
    },
    descendantCount: countStickyDescendants, descendantIds,
    async remove(id: string, expectedDescendants: number | readonly string[]) {
        const unchanged = typeof expectedDescendants === "number"
            ? await countStickyDescendants(id) === expectedDescendants
            : (await descendantIds(id)).join(",") === expectedDescendants.join(",");
        if (!unchanged) throw new Error(t("sticky.deleteDocumentCountChanged"));
        await removeDocByID(id);
        await flushTransaction();
    } };
