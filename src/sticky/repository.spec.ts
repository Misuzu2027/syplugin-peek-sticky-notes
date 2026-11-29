import { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createStickyNote, detachStickyNote, listStickyNotes, makeStickyNote, readDocumentTags, readFloatingNote, readStickyNote, stickyRepository, StickyCreationError, StickyNoteUnavailableError, writeDocumentTags, writeStickyAttrs } from "./repository";
import { createDocWithMd, flushTransaction, getBlock, getBlockAttrs, getDefaultDocCreatePath, listNotebooks, querySql, removeDocByID, renameDocByID, setBlockAttrs } from "@/kernel";
import { STICKY_COLOR, STICKY_FONT, STICKY_MANAGER_PIN, STICKY_MARK, STICKY_STATE } from "./model";
import { StickyTargetUnavailableError } from "./target";
import zh from "../../public/i18n/zh-CN.json";
vi.mock("@/kernel", () => ({ createDocWithMd: vi.fn(), flushTransaction: vi.fn(), getBlock: vi.fn(), getBlockAttrs: vi.fn(), listNotebooks: vi.fn(), querySql: vi.fn(),
    getDefaultDocCreatePath: vi.fn(), removeDocByID: vi.fn(), renameDocByID: vi.fn(), setBlockAttrs: vi.fn() }));
const notebook = "20261117000000-aaaaaaa", parentId = "20261117000000-bbbbbbb";
describe("sticky repository", () => {
    it.each(["invalid' OR 1=1", "", "20261117000000-aaaaaaa/child"])("rejects invalid attribute and rename IDs before calling kernel writes: %j", async (id) => {
        vi.mocked(setBlockAttrs).mockClear(); vi.mocked(renameDocByID).mockClear(); vi.mocked(flushTransaction).mockClear();
        await expect(writeStickyAttrs(id, { [STICKY_MARK]: "1" })).rejects.toBeInstanceOf(StickyNoteUnavailableError);
        await expect(stickyRepository.rename(id, "Renamed")).rejects.toBeInstanceOf(StickyNoteUnavailableError);
        expect(setBlockAttrs).not.toHaveBeenCalled(); expect(renameDocByID).not.toHaveBeenCalled(); expect(flushTransaction).not.toHaveBeenCalled();
    });
    it("waits for SQL indexing before completing attribute writes", async () => {
        let finish!: () => void;
        vi.mocked(flushTransaction).mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
        let completed = false;
        const write = writeStickyAttrs(parentId, { [STICKY_MARK]: "1" }).then(() => { completed = true; });
        await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
        expect(completed).toBe(false);
        expect(setBlockAttrs).toHaveBeenLastCalledWith(parentId, { [STICKY_MARK]: "1" });
        finish(); await write;
        expect(completed).toBe(true);
    });
    it("propagates indexing failure and flushes rename and removal before notifying readers", async () => {
        vi.mocked(flushTransaction).mockRejectedValueOnce(new Error("index unavailable"));
        await expect(writeStickyAttrs(parentId, {})).rejects.toThrow("index unavailable");
        await stickyRepository.rename(parentId, "Renamed");
        expect(renameDocByID).toHaveBeenLastCalledWith(parentId, "Renamed");
        expect(vi.mocked(flushTransaction).mock.invocationCallOrder.slice(-1)[0]).toBeGreaterThan(vi.mocked(renameDocByID).mock.invocationCallOrder.slice(-1)[0]);
        vi.mocked(getBlock).mockResolvedValue({ id: parentId, type: "d", box: notebook, path: `/${parentId}.sy` } as Block);
        vi.mocked(getBlockAttrs).mockResolvedValue({ [STICKY_MARK]: "1" });
        vi.mocked(querySql).mockResolvedValueOnce([{ count: 0 }]);
        await stickyRepository.remove(parentId, 0);
        expect(removeDocByID).toHaveBeenLastCalledWith(parentId);
        expect(vi.mocked(flushTransaction).mock.invocationCallOrder.slice(-1)[0]).toBeGreaterThan(vi.mocked(removeDocByID).mock.invocationCallOrder.slice(-1)[0]);
    });
    it("counts every descendant by storage path and aborts when the confirmed count has changed", async () => {
        const db = new DatabaseSync(":memory:");
        try {
            db.exec("create table blocks (type text, box text, path text)");
            const insert = db.prepare("insert into blocks values (?, ?, ?)");
            const path = `/${parentId}`;
            insert.run("d", notebook, `${path}.sy`);
            insert.run("d", notebook, `${path}/child.sy`);
            insert.run("d", notebook, `${path}/child/grandchild.sy`);
            insert.run("p", notebook, `${path}/child.sy`);
            insert.run("d", notebook, `${path}-sibling/doc.sy`);
            insert.run("d", parentId, `${path}/other-notebook.sy`);
            vi.mocked(getBlock).mockResolvedValueOnce({ id: parentId, type: "d", box: notebook, path: `${path}.sy` } as Block);
            vi.mocked(getBlockAttrs).mockResolvedValueOnce({ [STICKY_MARK]: "1" });
            vi.mocked(querySql).mockImplementationOnce(async (sql) => db.prepare(sql).all());
            await expect(stickyRepository.descendantCount(parentId)).resolves.toBe(2);
            vi.mocked(getBlock).mockResolvedValueOnce({ id: parentId, type: "d", box: notebook, path: `${path}.sy` } as Block);
            vi.mocked(getBlockAttrs).mockResolvedValueOnce({ [STICKY_MARK]: "1" });
            vi.mocked(querySql).mockResolvedValueOnce([{ count: 3 }]);
            vi.mocked(removeDocByID).mockClear();
            await expect(stickyRepository.remove(parentId, 2)).rejects.toThrow("sticky.deleteDocumentCountChanged");
            expect(removeDocByID).not.toHaveBeenCalled();
        } finally { db.close(); }
    });
    it("rejects batch deletion when a confirmed child was replaced by a different document", async () => {
        const child = "20261117000000-ccccccc", replacement = "20261117000000-ddddddd";
        vi.mocked(getBlock).mockResolvedValue({ id: parentId, type: "d", box: notebook, path: `/${parentId}.sy` } as Block);
        vi.mocked(getBlockAttrs).mockResolvedValue({ [STICKY_MARK]: "1" });
        vi.mocked(querySql).mockResolvedValueOnce([{ id: child }]).mockResolvedValueOnce([{ id: replacement }]);
        vi.mocked(removeDocByID).mockClear();
        const descendants = await stickyRepository.descendantIds(parentId);
        expect(descendants).toEqual([child]);
        await expect(stickyRepository.remove(parentId, descendants)).rejects.toThrow("sticky.deleteDocumentCountChanged");
        expect(removeDocByID).not.toHaveBeenCalled();
    });
    it("resolves a renamed or moved parent by ID for each creation", async () => {
        vi.mocked(listNotebooks).mockResolvedValue([{ id: notebook, name: "Notes", closed: false }]);
        vi.mocked(getBlock).mockResolvedValue({ id: parentId, box: notebook, type: "d", hpath: "/Moved/New name" } as Block);
        vi.mocked(createDocWithMd).mockResolvedValue("20261117000000-ccccccc");
        await createStickyNote({ notebook, parentId }, "New note", "theme");
        expect(createDocWithMd).toHaveBeenLastCalledWith(notebook, "/Moved/New name/New note", "", parentId);
        expect(setBlockAttrs).toHaveBeenLastCalledWith("20261117000000-ccccccc", expect.objectContaining({ [STICKY_MARK]: "1" }));
    });
    it("picks the first available default title in the destination and starts fresh when the date changes", async () => {
        vi.setSystemTime(new Date(2026, 10, 22, 9, 8, 7));
        try {
            vi.mocked(listNotebooks).mockResolvedValue([{ id: notebook, name: "Notes", closed: false }]);
            vi.mocked(getBlock).mockResolvedValue({ id: parentId, box: notebook, type: "d", hpath: "/Today's notes" } as Block);
            vi.mocked(createDocWithMd).mockResolvedValue("20261117000000-ccccccc");
            const target = { notebook, parentId };
            const template = zh["sticky.newTitleTemplate"];
            vi.mocked(querySql).mockResolvedValueOnce([
                { hpath: "/Today's notes/11月22日-便签01" }, { hpath: "/Today's notes/11月22日-便签03" },
            ]);
            await createStickyNote(target, template, "theme");
            expect(querySql).toHaveBeenLastCalledWith(expect.stringContaining(`box = '${notebook}'`));
            expect(querySql).toHaveBeenLastCalledWith(expect.stringContaining("instr(hpath, '/Today''s notes/11月22日-便签')"));
            expect(createDocWithMd).toHaveBeenLastCalledWith(notebook, "/Today's notes/11月22日-便签02", "", parentId);

            vi.mocked(querySql).mockResolvedValueOnce([{ hpath: "/Today's notes/11月22日-便签02" }]);
            await createStickyNote(target, template, "theme");
            expect(createDocWithMd).toHaveBeenLastCalledWith(notebook, "/Today's notes/11月22日-便签01", "", parentId);

            vi.setSystemTime(new Date(2026, 10, 23));
            vi.mocked(querySql).mockResolvedValueOnce([]);
            await createStickyNote(target, template, "theme");
            expect(createDocWithMd).toHaveBeenLastCalledWith(notebook, "/Today's notes/11月23日-便签01", "", parentId);
        } finally { vi.useRealTimers(); }
    });
    it("formats a custom date and time and skips the sequence query for titles without a sequence", async () => {
        vi.setSystemTime(new Date(2026, 2, 5, 6, 7, 8));
        try {
            vi.mocked(listNotebooks).mockResolvedValue([{ id: notebook, name: "Notes", closed: false }]);
            vi.mocked(createDocWithMd).mockResolvedValue("20261117000000-ccccccc");
            vi.mocked(querySql).mockClear();
            await createStickyNote({ notebook, parentId: "" }, '灵感-${date("YYYYMMDDHHmmss")}', "theme");
            expect(createDocWithMd).toHaveBeenLastCalledWith(notebook, "/灵感-20260305060708", "", undefined);
            expect(querySql).not.toHaveBeenCalled();
        } finally { vi.useRealTimers(); }
    });
    it.each([
        ['Note-${unknown}', "sticky.invalidTitleTemplate"],
        ['Note-${date("YYYY-MM-DD")', "sticky.invalidTitleTemplate"],
        ['Note-${date("YYYY-mm-dd")}', "sticky.invalidTitleTemplate"],
        ['Note-${date("MM/DD")}', "sticky.invalidTitle"],
    ])("rejects an invalid title template before creating a document: %s", async (template, error) => {
        vi.mocked(createDocWithMd).mockClear();
        await expect(createStickyNote({ notebook, parentId: "" }, template, "theme")).rejects.toThrow(error);
        expect(createDocWithMd).not.toHaveBeenCalled();
    });
    it("does not create a sequenced note if the existing titles cannot be read", async () => {
        vi.mocked(listNotebooks).mockResolvedValue([{ id: notebook, name: "Notes", closed: false }]);
        vi.mocked(querySql).mockRejectedValueOnce(new Error("index unavailable"));
        vi.mocked(createDocWithMd).mockClear();
        await expect(createStickyNote({ notebook, parentId: "" }, "Note-${seq}", "theme")).rejects.toThrow("index unavailable");
        expect(createDocWithMd).not.toHaveBeenCalled();
    });
    it.each([undefined, { id: parentId, box: "20261117000000-ccccccc", type: "d" } as Block])("creates at the selected notebook root when the parent is unavailable", async (parent) => {
        vi.mocked(listNotebooks).mockResolvedValue([{ id: notebook, name: "Notes", closed: false }]);
        vi.mocked(getBlock).mockResolvedValueOnce(parent);
        vi.mocked(createDocWithMd).mockResolvedValueOnce("20261117000000-ccccccc");
        vi.mocked(getDefaultDocCreatePath).mockClear();
        await createStickyNote({ notebook, parentId }, "New note", "theme");
        expect(createDocWithMd).toHaveBeenLastCalledWith(notebook, "/New note", "", undefined);
        expect(getDefaultDocCreatePath).not.toHaveBeenCalled();
    });
    it.each(["/Inbox/2026/", "/Inbox/2026/Untitled"])("uses the rendered SiYuan location %s when the selected notebook is unavailable", async (path) => {
        const fallback = "20261117000000-ccccccc";
        vi.mocked(listNotebooks).mockResolvedValueOnce([{ id: notebook, name: "Notes", closed: true }, { id: fallback, name: "Inbox", closed: false }]);
        vi.mocked(getDefaultDocCreatePath).mockResolvedValueOnce({ box: fallback, path });
        vi.mocked(createDocWithMd).mockResolvedValueOnce("20261117000000-ddddddd");
        await createStickyNote({ notebook, parentId }, "New note", "theme");
        expect(createDocWithMd).toHaveBeenLastCalledWith(fallback, "/Inbox/2026/New note", "", undefined);
    });
    it("does not create a document when neither location is available or the parent lookup fails", async () => {
        vi.mocked(createDocWithMd).mockClear();
        vi.mocked(listNotebooks).mockResolvedValueOnce([{ id: notebook, name: "Notes", closed: true }]);
        vi.mocked(getDefaultDocCreatePath).mockResolvedValueOnce({ box: "", path: "" });
        await expect(createStickyNote({ notebook, parentId }, "New note", "theme")).rejects.toBeInstanceOf(StickyTargetUnavailableError);

        vi.mocked(listNotebooks).mockResolvedValueOnce([{ id: notebook, name: "Notes", closed: false }]);
        vi.mocked(getBlock).mockRejectedValueOnce(new Error("index unavailable"));
        await expect(createStickyNote({ notebook, parentId }, "New note", "theme")).rejects.toThrow("index unavailable");
        expect(createDocWithMd).not.toHaveBeenCalled();
    });
    it("reports the created document ID when attribute writing fails", async () => {
        vi.mocked(listNotebooks).mockResolvedValue([{ id: notebook, name: "Notes", closed: false }]);
        vi.mocked(createDocWithMd).mockResolvedValue(parentId);
        vi.mocked(setBlockAttrs).mockRejectedValueOnce(new Error("offline"));
        await expect(createStickyNote({ notebook, parentId: "" }, "Note", "blue")).rejects.toMatchObject({ docId: parentId });
        expect(new StickyCreationError(parentId)).toBeInstanceOf(Error);
    });
    it("queries marked documents through the shared SQL entry and reads optional attributes", async () => {
        vi.mocked(querySql).mockResolvedValue([{ id: parentId, content: "Note", summary: "Body", created: "20251117000000", updated: "20261117", hpath: "/Note", ial: '{: icon="1f4cc"}', state: "archived", color: "blue", font: "12", managerPinned: "1" }]);
        const notes = await listStickyNotes();
        expect(notes[0]).toMatchObject({ id: parentId, created: "20251117000000", icon: "1f4cc", archived: true, color: "blue", fontSize: 12, managerPinned: true, isSticky: true, tags: [] });
        expect(querySql).toHaveBeenLastCalledWith(expect.stringContaining("from (select distinct block_id from attributes"));
        expect(querySql).toHaveBeenLastCalledWith(expect.stringContaining("join blocks b on b.id = marked.block_id and b.type = 'd'"));
        expect(querySql).toHaveBeenLastCalledWith(expect.stringContaining("'custom-home-sticky'"));
        expect(querySql).toHaveBeenLastCalledWith(expect.stringContaining("'custom-home-sticky-manager-pin'"));
    });
    it("reads native icons from the document IAL and observes icon changes and removal in scoped refreshes", async () => {
        using db = new DatabaseSync(":memory:");
        db.exec(`create table blocks (id, type, root_id, ial, content, created, updated, hpath);
            create table attributes (block_id, name, value);
            create table spans (root_id, content, type);
            insert into blocks values ('${parentId}', 'd', '${parentId}',
                '{: custom-icon="1f680" icon="api/icon/getDynamicIcon?type=8&amp;content=A%26B"}', 'Note', '', '', '/Note');
            insert into attributes values ('${parentId}', '${STICKY_MARK}', '1');`);
        const query = async <T>(stmt: string) => db.prepare(stmt).all() as T[];
        vi.mocked(querySql).mockImplementationOnce(query).mockImplementationOnce(query).mockImplementationOnce(query);
        const affected = new Set([parentId]);
        await expect(listStickyNotes()).resolves.toMatchObject([{ icon: "api/icon/getDynamicIcon?type=8&content=A%26B" }]);
        const update = db.prepare("update blocks set ial = ? where id = ?");
        update.run('{: icon="custom/便签.png"}', parentId);
        await expect(listStickyNotes(affected)).resolves.toMatchObject([{ icon: "custom/便签.png" }]);
        update.run('{: custom-icon="1f680"}', parentId);
        await expect(listStickyNotes(affected)).resolves.toMatchObject([{ icon: "" }]);
    });
    it("narrows the marked-attribute lookup using only validated document IDs", async () => {
        vi.mocked(querySql).mockResolvedValue([]);
        await expect(listStickyNotes(new Set([parentId, "invalid' OR 1=1"]))).resolves.toEqual([]);
        expect(querySql).toHaveBeenLastCalledWith(expect.stringContaining(`and block_id in ('${parentId}')`));
        expect(vi.mocked(querySql).mock.lastCall![0]).not.toContain("OR 1=1");
        vi.mocked(querySql).mockClear();
        await expect(listStickyNotes(new Set(["invalid"]))).resolves.toEqual([]);
        expect(querySql).not.toHaveBeenCalled();
    });
    it("merges document and body tags in the existing list read without parsing tag-like body text", async () => {
        vi.mocked(querySql).mockClear();
        vi.mocked(querySql).mockResolvedValue([{ id: parentId, content: "Note", summary: "Ordinary #not-a-tag# text", updated: "20261117", hpath: "/Note",
            tags: "Work\u001fResearch notes\u001fcomma,inside\u001fProjects/设计\u001fWork\u001f" }]);
        const notes = await listStickyNotes();
        expect(notes[0].tags).toHaveLength(4);
        expect(notes[0].tags).toEqual(expect.arrayContaining(["Work", "Projects/设计", "Research notes", "comma,inside"]));
        expect(notes[0].tags).not.toContain("not-a-tag");
        expect(querySql).toHaveBeenCalledTimes(1);
        expect(querySql).toHaveBeenCalledWith(expect.stringContaining("s.root_id = b.id and s.type like '%tag%'"));
    });
    it("decodes indexed tag text once before display and filtering", async () => {
        vi.mocked(querySql).mockResolvedValue([{ id: parentId, content: "Note", updated: "20261117", hpath: "/Note",
            tags: "R&amp;D\u001f&lt;idea&gt;\u001f&#34;quoted&#34;\u001femoji/&#x1f4cc;\u001fLiteral &amp;lt;" }]);
        const notes = await listStickyNotes();
        expect(notes[0].tags).toEqual(expect.arrayContaining(["R&D", "<idea>", '"quoted"', "emoji/📌", "Literal &lt;"]));
    });
});

describe("sticky note availability", () => {
    beforeEach(() => {
        vi.mocked(getBlock).mockReset(); vi.mocked(getBlockAttrs).mockReset();
        vi.mocked(querySql).mockReset(); vi.mocked(querySql).mockResolvedValue([]);
        vi.mocked(getBlock).mockResolvedValue({ id: parentId, type: "d", content: "Note", updated: "20261117", hpath: "/Note" } as Block);
    });

    it("rejects invalid IDs before reading blocks, attributes or tags", async () => {
        await expect(readStickyNote("invalid' OR 1=1")).rejects.toBeInstanceOf(StickyNoteUnavailableError);
        expect(getBlock).not.toHaveBeenCalled(); expect(getBlockAttrs).not.toHaveBeenCalled(); expect(querySql).not.toHaveBeenCalled();
    });

    it("identifies a removed document separately from query failures", async () => {
        vi.mocked(getBlock).mockResolvedValue(undefined);
        await expect(readStickyNote(parentId)).rejects.toBeInstanceOf(StickyNoteUnavailableError);
        await expect(readStickyNote(parentId)).rejects.toMatchObject({ docId: parentId });
        expect(getBlockAttrs).not.toHaveBeenCalled();
    });

    it("rejects a block that is no longer a document", async () => {
        vi.mocked(getBlock).mockResolvedValue({ id: parentId, type: "p" } as Block);
        await expect(readStickyNote(parentId)).rejects.toBeInstanceOf(StickyNoteUnavailableError);
        expect(getBlockAttrs).not.toHaveBeenCalled();
    });

    it.each([{}, { [STICKY_MARK]: "0" }])("identifies a document without the sticky marker: %j", async (attrs) => {
        vi.mocked(getBlockAttrs).mockResolvedValue(attrs);
        await expect(readStickyNote(parentId)).rejects.toMatchObject({ docId: parentId });
        await expect(readStickyNote(parentId)).rejects.toBeInstanceOf(StickyNoteUnavailableError);
    });

    it("preserves a SQL or transport failure without marking the note unavailable", async () => {
        const failure = new Error("SQL unavailable");
        vi.mocked(getBlock).mockRejectedValue(failure);
        await expect(readStickyNote(parentId)).rejects.toBe(failure);
    });

    it("preserves an attribute request failure without marking the note unavailable", async () => {
        const failure = new Error("Network interrupted");
        vi.mocked(getBlockAttrs).mockRejectedValue(failure);
        await expect(readStickyNote(parentId)).rejects.toBe(failure);
    });

    it("reads existing home sticky documents and preserves their appearance and archive state", async () => {
        vi.mocked(getBlockAttrs).mockResolvedValue({ "custom-home-sticky": "1", "custom-home-sticky-state": "archived", "custom-home-sticky-color": "blue", "custom-home-sticky-font": "13" });
        await expect(readStickyNote(parentId)).resolves.toMatchObject({ id: parentId, title: "Note", archived: true, color: "blue", fontSize: 13 });
    });
    it("changes only a sticky document's archive attribute and skips redundant writes", async () => {
        vi.mocked(setBlockAttrs).mockClear();
        const attrs = { "custom-home-sticky": "1", "custom-home-sticky-state": "archived", "custom-home-sticky-color": "blue" };
        vi.mocked(getBlockAttrs).mockResolvedValue(attrs);
        await expect(stickyRepository.setArchived(parentId, true)).resolves.toBe(false);
        expect(setBlockAttrs).not.toHaveBeenCalled();
        await expect(stickyRepository.setArchived(parentId, false)).resolves.toBe(true);
        expect(setBlockAttrs).toHaveBeenCalledExactlyOnceWith(parentId, { [STICKY_STATE]: "active" });
        expect(querySql).not.toHaveBeenCalled();
        vi.mocked(getBlockAttrs).mockResolvedValue({ [STICKY_COLOR]: "blue" });
        await expect(stickyRepository.setArchived(parentId, true)).rejects.toBeInstanceOf(StickyNoteUnavailableError);
        expect(setBlockAttrs).toHaveBeenCalledTimes(1);
    });
    it("reads all indexed tags in the document while preserving nested tag names", async () => {
        vi.mocked(getBlockAttrs).mockResolvedValue({ [STICKY_MARK]: "1", tags: "Work,Projects/设计,R&D,Literal &lt;" });
        vi.mocked(querySql).mockResolvedValue([{ tags: "Work\u001fInternal\u001fProjects/设计\u001fR&amp;D\u001fLiteral &amp;lt;" }]);
        const note = await readStickyNote(parentId);
        expect(note.tags).toHaveLength(5);
        expect(note.tags).toEqual(expect.arrayContaining(["Work", "Projects/设计", "Internal", "R&D", "Literal &lt;"]));
        expect(note.documentTags).toEqual(expect.arrayContaining(["Work", "Projects/设计", "R&D", "Literal &lt;"]));
        expect(note.documentTags).not.toContain("Internal");
        expect(querySql).toHaveBeenCalledWith(expect.stringContaining(`s.root_id = '${parentId}'`));
    });
});

describe("sticky document tags", () => {
    beforeEach(() => {
        vi.mocked(getBlock).mockReset(); vi.mocked(getBlockAttrs).mockReset(); vi.mocked(setBlockAttrs).mockReset();
        vi.mocked(querySql).mockReset(); vi.mocked(flushTransaction).mockReset();
        vi.mocked(getBlock).mockResolvedValue({ id: parentId, type: "d", content: "Note", updated: "20261117", hpath: "/Note" } as Block);
        vi.mocked(getBlockAttrs).mockResolvedValue({ [STICKY_MARK]: "1", "custom-home-sticky-color": "blue", tags: "Work, Projects/设计,Work" });
    });
    it("reads only the document's own tags without fetching body spans", async () => {
        await expect(readDocumentTags(parentId)).resolves.toEqual(expect.arrayContaining(["Work", "Projects/设计"]));
        expect(querySql).not.toHaveBeenCalled();
    });
    it("rejects invalid IDs before reading or writing document attributes", async () => {
        await expect(readDocumentTags("invalid' OR 1=1")).rejects.toBeInstanceOf(StickyNoteUnavailableError);
        await expect(writeDocumentTags("invalid' OR 1=1", { add: ["Work"] })).rejects.toBeInstanceOf(StickyNoteUnavailableError);
        expect(getBlock).not.toHaveBeenCalled(); expect(getBlockAttrs).not.toHaveBeenCalled(); expect(setBlockAttrs).not.toHaveBeenCalled();
    });
    it("reads and adds tags on an ordinary document without marking it sticky", async () => {
        vi.mocked(getBlockAttrs).mockResolvedValue({ tags: "Existing" });
        await expect(readDocumentTags(parentId)).resolves.toEqual(["Existing"]);
        await expect(writeDocumentTags(parentId, { add: ["New"] })).resolves.toEqual({ tags: ["Existing", "New"], changed: true });
        expect(setBlockAttrs).toHaveBeenCalledExactlyOnceWith(parentId, { tags: "Existing,New" });
    });
    it.each([{}, { [STICKY_MARK]: "0" }])("a sticky-only batch does not write document tags when the stable sticky marker is missing: %j", async (attrs) => {
        vi.mocked(getBlockAttrs).mockResolvedValue(attrs);
        await expect(writeDocumentTags(parentId, { add: ["New"] }, { stickyOnly: true })).rejects.toBeInstanceOf(StickyNoteUnavailableError);
        expect(setBlockAttrs).not.toHaveBeenCalled();
    });
    it("updates only the tags attribute and leaves body tags and other document attributes untouched", async () => {
        const attrs = { [STICKY_MARK]: "1", "custom-home-sticky-color": "blue", "custom-unrelated": "keep", tags: "Work" };
        vi.mocked(getBlockAttrs).mockImplementation(async () => ({ ...attrs }));
        vi.mocked(setBlockAttrs).mockImplementation(async (_id, patch) => { Object.assign(attrs, patch); });
        vi.mocked(querySql).mockResolvedValue([{ tags: "From body\u001fWork" }]);
        const patch = { add: [" New ", "New", "", "Projects/设计", "R&D"], remove: ["Work"] };
        await expect(writeDocumentTags(parentId, patch)).resolves.toEqual({ tags: ["New", "Projects/设计", "R&D"], changed: true });
        await expect(writeDocumentTags(parentId, patch)).resolves.toEqual({ tags: ["New", "Projects/设计", "R&D"], changed: false });
        expect(setBlockAttrs).toHaveBeenCalledExactlyOnceWith(parentId, { tags: "New,Projects/设计,R&D" });
        expect(attrs).toMatchObject({ [STICKY_MARK]: "1", "custom-home-sticky-color": "blue", "custom-unrelated": "keep" });
        const note = await readStickyNote(parentId);
        expect(note.documentTags).toEqual(["New", "Projects/设计", "R&D"]);
        expect(note.tags).toEqual(expect.arrayContaining(["From body", "Work", "New", "Projects/设计", "R&D"]));
        await writeDocumentTags(parentId, { add: [], remove: ["New", "Projects/设计", "R&D"] });
        expect(setBlockAttrs).toHaveBeenLastCalledWith(parentId, { tags: "" });
        expect((await readStickyNote(parentId)).tags).toEqual(["From body", "Work"]);
    });
    it("preserves new external tags and serializes overlapping patches in one renderer", async () => {
        const attrs = { [STICKY_MARK]: "1", tags: "Original,Added elsewhere" };
        vi.mocked(getBlockAttrs).mockImplementation(async () => ({ ...attrs }));
        vi.mocked(setBlockAttrs).mockImplementation(async (_id, patch) => { Object.assign(attrs, patch); });
        await Promise.all([
            writeDocumentTags(parentId, { add: ["One"], remove: ["Original"] }),
            writeDocumentTags(parentId, { add: ["Two"] }),
        ]);
        expect(attrs.tags).toBe("Added elsewhere,One,Two");
    });
    it.each(["comma,inside", "line\nbreak", "tab\ttag"])("rejects an unrepresentable tag before writing: %j", async (tag) => {
        await expect(writeDocumentTags(parentId, { add: [tag] })).rejects.toThrow();
        expect(setBlockAttrs).not.toHaveBeenCalled();
    });
    it("propagates write and indexing failures without pretending tags were saved", async () => {
        vi.mocked(setBlockAttrs).mockRejectedValueOnce(new Error("offline"));
        await expect(writeDocumentTags(parentId, { add: ["New"] })).rejects.toThrow("offline");
        expect(flushTransaction).not.toHaveBeenCalled();
        vi.mocked(flushTransaction).mockRejectedValueOnce(new Error("index unavailable"));
        await expect(writeDocumentTags(parentId, { add: ["New"] })).rejects.toThrow("index unavailable");
    });
    it("keeps document tags separate when listing and uses a single list query", async () => {
        vi.mocked(querySql).mockResolvedValue([{ id: parentId, content: "Note", documentTags: "Work,R&D", tags: "Work\u001fBody only\u001fR&amp;D" }]);
        const [note] = await listStickyNotes();
        expect(note.documentTags).toEqual(["R&D", "Work"]);
        expect(note.tags).toEqual(["Body only", "R&D", "Work"]);
        expect(querySql).toHaveBeenCalledTimes(1);
    });
});

describe("document and sticky identities", () => {
    beforeEach(() => {
        vi.mocked(createDocWithMd).mockReset();
        vi.mocked(getBlock).mockReset(); vi.mocked(getBlockAttrs).mockReset(); vi.mocked(setBlockAttrs).mockReset();
        vi.mocked(querySql).mockReset(); vi.mocked(flushTransaction).mockReset(); vi.mocked(removeDocByID).mockReset();
        vi.mocked(getBlock).mockResolvedValue({ id: parentId, type: "d", content: "Original document", updated: "20261117", hpath: "/Original document" } as Block);
        vi.mocked(getBlockAttrs).mockResolvedValue({ tags: "Document tag", "custom-unrelated": "keep" });
        vi.mocked(querySql).mockResolvedValue([{ tags: "Body tag\u001fDocument tag" }]);
    });
    it("allows an ordinary document to float without adding the sticky marker", async () => {
        await expect(readFloatingNote(parentId)).resolves.toMatchObject({ id: parentId, isSticky: false,
            managerPinned: false, title: "Original document", tags: ["Body tag", "Document tag"], documentTags: ["Document tag"] });
        expect(setBlockAttrs).not.toHaveBeenCalled();
        await expect(readStickyNote(parentId)).rejects.toBeInstanceOf(StickyNoteUnavailableError);
    });
    it("reuses the host notebook list to name the floating document's notebook", async () => {
        vi.mocked(listNotebooks).mockClear();
        vi.mocked(getBlock).mockResolvedValue({ id: parentId, box: notebook, type: "d", content: "Note", hpath: "/Projects/Note" } as Block);
        vi.stubGlobal("window", { siyuan: { notebooks: [{ id: notebook, name: "Work" }] } });
        try {
            await expect(readFloatingNote(parentId)).resolves.toMatchObject({ notebookName: "Work", hpath: "/Projects/Note" });
            expect(listNotebooks).not.toHaveBeenCalled();
            expect(querySql).toHaveBeenCalledTimes(1);
        } finally { vi.unstubAllGlobals(); }
    });
    it("reads manager pin separately from floating window state", async () => {
        vi.mocked(getBlockAttrs).mockResolvedValue({ [STICKY_MARK]: "1", [STICKY_MANAGER_PIN]: "1" });
        await expect(readFloatingNote(parentId)).resolves.toMatchObject({ isSticky: true, managerPinned: true });
        await expect(readStickyNote(parentId)).resolves.toMatchObject({ isSticky: true, managerPinned: true });
    });
    it.each(["invalid' OR 1=1", ""]) ("rejects invalid floating IDs without calling the kernel: %j", async (id) => {
        await expect(readFloatingNote(id)).rejects.toBeInstanceOf(StickyNoteUnavailableError);
        await expect(makeStickyNote(id, "blue")).rejects.toBeInstanceOf(StickyNoteUnavailableError);
        await expect(detachStickyNote(id)).rejects.toBeInstanceOf(StickyNoteUnavailableError);
        await expect(stickyRepository.remove(id, 0)).rejects.toBeInstanceOf(StickyNoteUnavailableError);
        expect(getBlock).not.toHaveBeenCalled(); expect(getBlockAttrs).not.toHaveBeenCalled();
        expect(querySql).not.toHaveBeenCalled(); expect(setBlockAttrs).not.toHaveBeenCalled(); expect(removeDocByID).not.toHaveBeenCalled();
    });
    it.each([undefined, { id: parentId, type: "p" } as Block])("rejects unavailable or non-document blocks for all identity operations", async (block) => {
        vi.mocked(getBlock).mockResolvedValue(block);
        await expect(readFloatingNote(parentId)).rejects.toBeInstanceOf(StickyNoteUnavailableError);
        await expect(makeStickyNote(parentId, "blue")).rejects.toBeInstanceOf(StickyNoteUnavailableError);
        await expect(detachStickyNote(parentId)).rejects.toBeInstanceOf(StickyNoteUnavailableError);
        await expect(stickyRepository.remove(parentId, 0)).rejects.toBeInstanceOf(StickyNoteUnavailableError);
        expect(getBlockAttrs).not.toHaveBeenCalled(); expect(setBlockAttrs).not.toHaveBeenCalled(); expect(removeDocByID).not.toHaveBeenCalled();
    });
    it("marks an existing document with only initial plugin attributes and keeps its tags and other attributes", async () => {
        await makeStickyNote(parentId, "blue");
        expect(setBlockAttrs).toHaveBeenCalledExactlyOnceWith(parentId, { [STICKY_MARK]: "1", [STICKY_STATE]: "active", [STICKY_COLOR]: "blue" });
        expect(flushTransaction).toHaveBeenCalledOnce(); expect(createDocWithMd).not.toHaveBeenCalled();
    });
    it("preserves existing sticky appearance, pin, archive state and other document metadata when marking again", async () => {
        vi.mocked(getBlockAttrs).mockResolvedValue({ [STICKY_MARK]: "1", [STICKY_STATE]: "archived", [STICKY_COLOR]: "pink",
            [STICKY_FONT]: "18", [STICKY_MANAGER_PIN]: "1", tags: "Own tag", "custom-unrelated": "keep" });
        await makeStickyNote(parentId, "blue");
        expect(setBlockAttrs).toHaveBeenCalledExactlyOnceWith(parentId, { [STICKY_MARK]: "1" });
    });
    it("removes only this plugin's complete attribute family when detaching, preserving document and tags", async () => {
        vi.mocked(getBlockAttrs).mockResolvedValue({ [STICKY_MARK]: "1", [STICKY_STATE]: "archived", [STICKY_COLOR]: "pink",
            [STICKY_FONT]: "18", [STICKY_MANAGER_PIN]: "1", "custom-home-sticky-future": "value",
            tags: "Own tag", "custom-home-stickyish": "keep", "custom-unrelated": "keep" });
        await detachStickyNote(parentId);
        expect(setBlockAttrs).toHaveBeenCalledExactlyOnceWith(parentId, { [STICKY_MARK]: "", [STICKY_STATE]: "", [STICKY_COLOR]: "",
            [STICKY_FONT]: "", [STICKY_MANAGER_PIN]: "", "custom-home-sticky-future": "" });
        expect(flushTransaction).toHaveBeenCalledOnce(); expect(removeDocByID).not.toHaveBeenCalled();
    });
    it("does not detach or remove ordinary documents through the sticky-only actions", async () => {
        await expect(detachStickyNote(parentId)).rejects.toBeInstanceOf(StickyNoteUnavailableError);
        await expect(stickyRepository.remove(parentId, 0)).rejects.toBeInstanceOf(StickyNoteUnavailableError);
        expect(setBlockAttrs).not.toHaveBeenCalled(); expect(removeDocByID).not.toHaveBeenCalled();
    });
    it("preserves a failed conversion or detach write and indexing failure", async () => {
        vi.mocked(setBlockAttrs).mockRejectedValueOnce(new Error("read only"));
        await expect(makeStickyNote(parentId, "blue")).rejects.toThrow("read only");
        expect(flushTransaction).not.toHaveBeenCalled();
        vi.mocked(getBlockAttrs).mockResolvedValue({ [STICKY_MARK]: "1" });
        vi.mocked(flushTransaction).mockRejectedValueOnce(new Error("index unavailable"));
        await expect(detachStickyNote(parentId)).rejects.toThrow("index unavailable");
    });
});
