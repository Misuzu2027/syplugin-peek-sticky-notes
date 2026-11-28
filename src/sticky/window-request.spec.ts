import { describe, expect, it } from "vitest";
import { matchesWindowRequest, type WindowRequest } from "./window-request";

const origin = "http://127.0.0.1:36820";
const plugin = "syplugin-peek-sticky-notes";
const docId = "20261117000000-aaaaaaa";
const request: WindowRequest = { id: docId, token: "current-window-request" };

function customModel(id = docId, token = request.token, type = plugin + "sticky-note") {
    return { children: { instance: "Custom", customModelType: type, customModelData: { docId: id, windowToken: token } } };
}

function windowUrl(tabs: unknown = [customModel()], base = origin + "/stage/build/app/window.html") {
    const url = new URL(base); url.searchParams.set("json", JSON.stringify(tabs));
    return url.href;
}

function matches(url: string, candidate = request) {
    return matchesWindowRequest({ webContents: { getURL: () => url } }, origin, plugin, candidate);
}

describe("sticky window request ownership", () => {
    it("matches a single current note window with the exact plugin, document and token", () => {
        const url = new URL(windowUrl()); url.searchParams.set("unrelated", "value");
        expect(matches(url.href)).toBe(true);
    });

    it("matches a picker only through its own custom type and current request token", () => {
        const picker: WindowRequest = { id: "picker", token: "picker-request" };
        const url = windowUrl([customModel("", picker.token, plugin + "sticky-picker")]);
        expect(matches(url, picker)).toBe(true);
        expect(matches(url)).toBe(false);
        expect(matches(windowUrl([customModel(docId, picker.token)]), picker)).toBe(false);
    });

    it.each([
        "http://127.0.0.1:36806/stage/build/app/window.html",
        "http://localhost:36820/stage/build/app/window.html",
        "https://127.0.0.1:36820/stage/build/app/window.html",
        "https://example.com/stage/build/app/window.html",
        origin + "/stage/build/desktop/",
        origin + "/stage/build/app/window.html/",
        origin + "/other/window.html",
    ])("does not claim another origin or route: %s", (base) => {
        expect(matches(windowUrl([customModel()], base))).toBe(false);
    });

    it("does not claim an ordinary document window even with matching sticky metadata", () => {
        const tab = customModel();
        expect(matches(windowUrl([{ children: { ...tab.children, instance: "Protyle", blockId: docId } }]))).toBe(false);
    });

    it.each([
        "other-pluginsticky-note", plugin + "sticky-picker", plugin + "sticky-note-extra", "sticky-note",
    ])("requires the exact note custom type: %s", (type) => {
        expect(matches(windowUrl([customModel(docId, request.token, type)]))).toBe(false);
    });

    it("does not claim a different document sharing the same request token", () => {
        expect(matches(windowUrl([customModel("20261117000000-bbbbbbb")]))).toBe(false);
    });

    it("does not claim an old restored note with a stale or missing token", () => {
        expect(matches(windowUrl([customModel(docId, "old-window-request")]))).toBe(false);
        expect(matches(windowUrl([{ children: { instance: "Custom", customModelType: plugin + "sticky-note", customModelData: { docId } } }]))).toBe(false);
        expect(matches(windowUrl([customModel(docId, "")]), { id: docId, token: "" })).toBe(false);
    });

    it("does not claim a multi-tab window that also contains a matching note", () => {
        expect(matches(windowUrl([customModel(), customModel("20261117000000-bbbbbbb")]))).toBe(false);
    });

    it.each([null, {}, [], [null], [{}], [{ children: null }], [{ children: "Custom" }], "not a layout"])(
        "ignores malformed or empty layouts: %j", (tabs) => {
            expect(matches(windowUrl(tabs))).toBe(false);
        },
    );

    it.each(["", "{", "undefined", "[invalid]", origin + "/stage/build/app/window.html?json=%7B"])(
        "ignores missing or damaged URLs and JSON: %s", (url) => {
            expect(matches(url)).toBe(false);
        },
    );

    it("ignores missing webContents and a remote window destroyed during lookup", () => {
        expect(matchesWindowRequest({}, origin, plugin, request)).toBe(false);
        expect(matchesWindowRequest({ webContents: { getURL: () => { throw new Error("Object has been destroyed"); } } }, origin, plugin, request)).toBe(false);
    });
});
