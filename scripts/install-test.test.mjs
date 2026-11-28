import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { artifactPath, installationPaths, isWithin, parseArguments, validateManifest } from "./install-test.mjs";

describe("installer arguments", () => {
    it("requires one explicit workspace and supports pnpm's separator", () => {
        assert.deepEqual(parseArguments(["--", "--workspace", "D:/spaces/Test"]), { workspace: "D:/spaces/Test", help: false });
        assert.deepEqual(parseArguments(["D:/spaces/Test"]), { workspace: "D:/spaces/Test", help: false });
        assert.deepEqual(parseArguments(["--help"]), { help: true });
        for (const args of [[], ["--workspace"], ["--workspace", "--help"], ["--all"], ["one", "two"], ["-w", "one", "-w", "two"]]) {
            assert.throws(() => parseArguments(args));
        }
    });
});

describe("installer path boundaries", () => {
    it("places only the fixed plugin directory under the selected workspace", () => {
        const result = installationPaths("D:/spaces/Test", "D:/code/sticky", path.win32);
        assert.equal(result.target, "D:\\spaces\\Test\\data\\plugins\\syplugin-peek-sticky-notes");
        assert.equal(result.source, "D:\\code\\sticky\\dist");
        assert.equal(isWithin(result.plugins, result.target, path.win32), true);
        assert.equal(isWithin(result.plugins, "D:/spaces/Test/data/plugins-extra/file", path.win32), false);
        assert.equal(isWithin(result.plugins, "D:/spaces/Test/data/plugins/../../docs", path.win32), false);
        assert.equal(isWithin(result.plugins, "E:/elsewhere", path.win32), false);
    });

    it("rejects relative, drive-relative, volume-root and overlapping targets", () => {
        for (const workspace of ["Test", "../Test", "D:Test", "\\Test", "D:/"]) {
            assert.throws(() => installationPaths(workspace, "D:/code/sticky", path.win32));
        }
        assert.throws(() => installationPaths("D:/spaces/Test", "D:/spaces/Test/data/plugins/syplugin-peek-sticky-notes", path.win32));
    });

    it("supports absolute POSIX and UNC workspaces without private defaults", () => {
        assert.equal(installationPaths("/workspaces/Test", "/code/sticky", path.posix).target, "/workspaces/Test/data/plugins/syplugin-peek-sticky-notes");
        assert.equal(installationPaths("\\\\server\\share\\Test", "D:/code/sticky", path.win32).target, "\\\\server\\share\\Test\\data\\plugins\\syplugin-peek-sticky-notes");
    });

    it("rejects escaping and platform-ambiguous artifact paths", () => {
        for (const relative of ["", "../plugin.json", "a/../../plugin.json", "/plugin.json", "D:/plugin.json", "a\\plugin.json", "./index.js", "a//index.js"]) {
            assert.throws(() => artifactPath(relative, path.win32));
        }
        assert.equal(artifactPath("i18n/en.json", path.win32), "i18n\\en.json");
    });
});

describe("installer manifests", () => {
    it("keeps package, plugin manifest and installation directory identities aligned", () => {
        const manifest = JSON.parse(readFileSync(new URL("../plugin.json", import.meta.url), "utf8"));
        const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
        assert.equal(manifest.name, pkg.name);
        assert.equal(validateManifest(manifest).name, pkg.name);
        const plan = installationPaths("/workspaces/Test", "/code/sticky", path.posix);
        assert.equal(path.posix.basename(plan.target), pkg.name);
    });

    it("requires the fixed plugin identity and a matching built version", () => {
        const manifest = { name: "syplugin-peek-sticky-notes", version: "0.1.0", icon: "icon.png" };
        assert.equal(validateManifest(manifest, "0.1.0"), manifest);
        for (const value of [null, [], { ...manifest, name: "siyuan-sticky-notes" }, { ...manifest, name: "siyuan-home" }, { ...manifest, version: "" }, { ...manifest, icon: "../icon.png" }]) {
            assert.throws(() => validateManifest(value));
        }
        assert.throws(() => validateManifest(manifest, "0.2.0"));
    });
});
