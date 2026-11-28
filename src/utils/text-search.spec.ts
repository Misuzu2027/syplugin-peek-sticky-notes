import { describe, expect, it } from "vitest";
import { highlightText, searchExcerpt, searchWords } from "./text-search";

const hits = (text: string, search: string) => highlightText(text, search).filter((part) => part.match).map((part) => part.text);

describe("literal search text", () => {
    it("shares case-insensitive whitespace tokenization and removes duplicate terms", () => {
        expect(searchWords("  Alpha\n中文\tALPHA  ")).toEqual(["alpha", "中文"]);
        expect(searchWords(" \n ")).toEqual([]);
    });
    it("finds every literal term without treating punctuation or HTML as code", () => {
        const text = "Alpha <img src=x> a+b [x] #中文# ALPHA";
        const parts = highlightText(text, "alpha a+b [x] 中文");
        expect(parts.map((part) => part.text).join("")).toBe(text);
        expect(parts.filter((part) => part.match).map((part) => part.text)).toEqual(["Alpha", "a+b", "[x]", "中文", "ALPHA"]);
        expect(hits("(a+b).*", ".*")).toEqual([".*"]);
    });
    it("merges overlapping matches and keeps untouched text intact", () => {
        expect(highlightText("x banana!", "ana nan")).toEqual([
            { text: "x b", match: false }, { text: "anana", match: true }, { text: "!", match: false },
        ]);
        expect(highlightText("body", "")).toEqual([{ text: "body", match: false }]);
        expect(highlightText("", "body")).toEqual([{ text: "", match: false }]);
    });
    it("maps case-expanded Unicode back to the original text", () => {
        expect(highlightText("İstanbul matches I", "stan i")).toEqual([
            { text: "İstan", match: true }, { text: "bul matches ", match: false }, { text: "I", match: true },
        ]);
        expect(hits("ΟΣ abc", "ος")).toEqual(["ΟΣ"]);
    });
    it("does not split graphemes while highlighting Chinese or emoji", () => {
        expect(hits("设计 👩🏽‍💻 开发", "设计 👩")).toEqual(["设计", "👩🏽‍💻"]);
        expect(hits("a\u0301bc", "a")).toEqual(["a\u0301"]);
    });
});

describe("search preview context", () => {
    it("retains original newlines and complete emoji in the default preview", () => {
        const text = "第一行\n👩🏽‍💻".repeat(80);
        const preview = searchExcerpt(text, "", 32);
        expect(preview).toBe("第一行\n👩🏽‍💻第一行\n👩🏽‍💻第一行\n👩🏽‍💻第一行\n👩🏽‍💻第一行\n👩🏽‍💻第一行\n👩🏽‍💻第…");
        expect(searchExcerpt("短文本\n😀", "短")).toBe("短文本\n😀");
    });
    it("brings late matches into view instead of returning an unrelated prefix", () => {
        const text = `${"开头".repeat(300)}\n关键字出现在正文后半部分\n${"结尾".repeat(100)}`;
        const preview = searchExcerpt(text, "关键字", 100);
        expect(preview.startsWith("…")).toBe(true);
        expect(preview).toContain("\n关键字出现在正文后半部分\n");
        expect(hits(preview, "关键字")).toEqual(["关键字"]);
        expect(Array.from(preview).length).toBeLessThanOrEqual(100);
    });
    it("shows short contexts for distant search terms", () => {
        const text = `${"前".repeat(250)}ALPHA\n${"中".repeat(400)}BETA\n${"后".repeat(250)}`;
        const preview = searchExcerpt(text, "alpha beta", 100);
        expect(hits(preview, "alpha beta")).toEqual(["ALPHA", "BETA"]);
        expect(preview).toContain(" … ");
        expect(Array.from(preview).length).toBeLessThanOrEqual(100);
    });
    it.each([180, 80])("keeps an end-of-document match within the first preview line at budget %s", (length) => {
        const text = "这张便签收集了很长的一段阅读记录。".repeat(22)
            + "\n藏在后面的关键字：项目复盘。搜索它时会显示附近上下文，而不是只有开头几行。";
        const preview = searchExcerpt(text, "项目复盘", length);
        expect(preview.startsWith("…")).toBe(true);
        expect(preview).toContain("\n藏在后面的关键字：项目复盘。");
        expect(Array.from(preview.slice(0, preview.indexOf("项目复盘"))).length).toBeLessThanOrEqual(13);
        expect(hits(preview, "项目复盘")).toEqual(["项目复盘"]);
        expect(Array.from(preview).length).toBeLessThan(length);
    });
    it("keeps an entire long search match even when it exceeds the context budget", () => {
        const term = "测试".repeat(50);
        expect(searchExcerpt(`前缀${term}${"后缀".repeat(50)}`, term, 24)).toContain(term);
    });
});
