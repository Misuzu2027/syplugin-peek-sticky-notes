import { describe, expect, it } from "vitest";
import { inlineTagToken, matchesTags, suggestTags } from "./tag-search-model";

describe("tag search", () => {
    it("recognizes boundary hashes and caret-local queries without stealing full selections or literal hashes", () => {
        expect(inlineTagToken("复盘 #项目 其他", 6)).toEqual({ start: 3, end: 6, query: "项目" });
        expect(inlineTagToken("＃工作")).toEqual({ start: 0, end: 3, query: "工作" });
        expect(inlineTagToken("C#code")).toBeNull();
        expect(inlineTagToken("#工作#")).toBeNull();
        expect(inlineTagToken("#工作", 0, 3)).toBeNull();
        expect(inlineTagToken("#工作 普通")).toBeNull();
    });
    it("ranks label names ahead of namespace matches and excludes already chosen tags", () => {
        const tags = ["项目/工作", "工作/笔记", "我的工作", "工作", "工作"];
        expect(suggestTags(tags, "工作", ["工作"])).toEqual(["项目/工作", "工作/笔记", "我的工作"]);
        expect(suggestTags(tags, "不存在")).toEqual([]);
    });
    it("uses OR by default and permits all-tag matching without changing note tags", () => {
        const tags = ["工作", "设计"];
        expect(matchesTags(tags, ["工作", "生活"])).toBe(true);
        expect(matchesTags(tags, ["工作", "生活"], "and")).toBe(false);
        expect(matchesTags(tags, ["工作", "设计"], "and")).toBe(true);
        expect(matchesTags([], [])).toBe(true);
        expect(matchesTags([], ["工作"])).toBe(false);
    });
});
