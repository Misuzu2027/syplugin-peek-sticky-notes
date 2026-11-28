import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getBlock, querySql } from "@/kernel";
import { searchStickyParents } from "./target";

vi.mock("@/kernel", () => ({ getBlock: vi.fn(), querySql: vi.fn() }));

const notebook = "20261117110000-aaaaaaa";
const document = { id: "20261117110000-bbbbbbb", content: "Planning", hpath: "/Projects/Planning" };
const expected = { ...document, icon: "1f4cc" };

describe("parent document search", () => {
    let database: DatabaseSync;

    beforeEach(() => {
        vi.resetAllMocks();
        database = new DatabaseSync(":memory:");
        database.exec(`
            create table blocks (id text, root_id text, box text, type text, content text, hpath text,
                tag text, name text, alias text, memo text, updated text, ial text);
            insert into blocks values
                ('${document.id}', '${document.id}', '${notebook}', 'd', 'Planning', '/Projects/Planning',
                    '#roadmap#', 'Project plan', 'Work log', 'O''Brien 100%_', '20261122', '{: icon="1f4cc"}'),
                ('20261117110000-ccccccc', '${document.id}', '${notebook}', 'p', 'Design brief', '/Projects/Planning',
                    '#inline tag#', '', '', '', '20261122', ''),
                ('20261117110000-ddddddd', '20261117110000-ddddddd', '20261117110000-eeeeeee', 'd', 'Design brief', '/Design brief',
                    '', '', '', '', '20261122', '');
        `);
        vi.mocked(querySql).mockImplementation(async <T>(stmt: string) => database.prepare(stmt).all() as T[]);
    });

    afterEach(() => database.close());

    it.each(["planning", "design brief", "roadmap", "inline tag", "Project plan", "Work log", "O'Brien 100%_"])("finds the owning document by %s", async (query) => {
        await expect(searchStickyParents(notebook, query)).resolves.toEqual([expected]);
    });

    it("treats punctuation literally and excludes other notebooks and non-documents", async () => {
        await expect(searchStickyParents(notebook, "100%__")).resolves.toEqual([]);
        await expect(searchStickyParents(notebook, "")).resolves.toEqual([expected]);
    });

    it("looks up a pasted document ID in the selected notebook", async () => {
        vi.mocked(getBlock).mockResolvedValueOnce({ ...document, type: "d", box: notebook, ial: '{: icon="1f4cc"}' } as Block);
        await expect(searchStickyParents(notebook, ` ${document.id.toUpperCase()} `)).resolves.toEqual([expected]);
        expect(getBlock).toHaveBeenCalledWith(document.id);
        expect(querySql).not.toHaveBeenCalled();

        vi.mocked(getBlock).mockResolvedValueOnce({ ...document, type: "p", box: notebook } as Block);
        await expect(searchStickyParents(notebook, document.id)).resolves.toEqual([]);
    });
});
