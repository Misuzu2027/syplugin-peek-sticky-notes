import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { copyFile, lstat, mkdir, mkdtemp, readFile, readlink, realpath, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { makeDevLink } from "./make_dev_link.js";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixtureParent = path.join(projectRoot, "local", "qa");
const fixturePrefix = "make-link-tests-";
const pluginName = "syplugin-peek-sticky-notes";

async function fixture(t) {
    await mkdir(fixtureParent, { recursive: true });
    const root = await mkdtemp(path.join(fixtureParent, fixturePrefix));
    t.after(async () => {
        // Only remove this test's own verified directory; rm does not follow directory symlinks.
        const relative = path.relative(fixtureParent, path.resolve(root));
        assert.equal(path.dirname(relative), ".");
        assert.equal(relative.startsWith(fixturePrefix), true);
        await rm(root, { recursive: true, force: true });
    });
    const project = path.join(root, "project");
    const workspace = path.join(root, "workspace");
    const source = path.join(project, "dev");
    const plugins = path.join(workspace, "data", "plugins");
    const target = path.join(plugins, pluginName);
    await mkdir(project);
    await mkdir(plugins, { recursive: true });
    const manifest = { name: pluginName, version: "0.1.0", icon: "icon.png" };
    await writeFile(path.join(project, "plugin.json"), JSON.stringify(manifest));
    await writeFile(path.join(project, "package.json"), JSON.stringify({ name: pluginName, version: "0.1.0", type: "module" }));
    await copyFile(path.join(projectRoot, manifest.icon), path.join(project, manifest.icon));
    return { root, project, workspace, source, plugins, target };
}

async function directoryLink(source, target) {
    try {
        await symlink(source, target, "dir");
    } catch (error) {
        if (process.platform === "win32" && ["EPERM", "EACCES"].includes(error.code)) {
            throw new Error("Filesystem link tests require Windows Developer Mode or an elevated terminal to create directory symbolic links.", { cause: error });
        }
        throw error;
    }
}

describe("development workspace link", () => {
    it("links dev and immediately exposes subsequent build changes in the workspace", async (t) => {
        const f = await fixture(t);
        const result = await makeDevLink(f.workspace, f.project);
        assert.deepEqual(result, { source: f.source, target: f.target, created: true });
        assert.equal((await lstat(f.target)).isSymbolicLink(), true);
        assert.equal(await realpath(f.target), await realpath(f.source));

        await writeFile(path.join(f.source, "index.js"), "first build");
        assert.equal(await readFile(path.join(f.target, "index.js"), "utf8"), "first build");
        await writeFile(path.join(f.source, "index.js"), "watch rebuild");
        assert.equal(await readFile(path.join(f.target, "index.js"), "utf8"), "watch rebuild");
    });

    it("accepts workspace, data and plugins paths and preserves an existing correct link", async (t) => {
        const f = await fixture(t);
        await mkdir(f.source);
        await writeFile(path.join(f.source, "preserved.txt"), "keep");
        await directoryLink(f.source, f.target);
        const originalLink = await readlink(f.target);

        for (const selectedPath of [f.workspace, path.join(f.workspace, "data"), f.plugins]) {
            assert.deepEqual(await makeDevLink(selectedPath, f.project), { source: f.source, target: f.target, created: false });
            assert.equal(await readlink(f.target), originalLink);
            assert.equal(await readFile(path.join(f.target, "preserved.txt"), "utf8"), "keep");
        }
    });

    it("refuses an installed plugin directory and preserves its user configuration", async (t) => {
        const f = await fixture(t);
        await mkdir(f.target);
        const config = path.join(f.target, "user-settings.json");
        await writeFile(config, '{"custom":"must survive"}');

        await assert.rejects(makeDevLink(f.workspace, f.project));
        assert.equal((await lstat(f.target)).isDirectory(), true);
        assert.equal((await lstat(f.target)).isSymbolicLink(), false);
        assert.equal(await readFile(config, "utf8"), '{"custom":"must survive"}');
    });

    it("refuses an existing file at the plugin target without changing it", async (t) => {
        const f = await fixture(t);
        await writeFile(f.target, "existing file");

        await assert.rejects(makeDevLink(f.workspace, f.project));
        assert.equal((await lstat(f.target)).isFile(), true);
        assert.equal(await readFile(f.target, "utf8"), "existing file");
    });

    it("refuses links to other directories and broken links without replacing either", async (t) => {
        for (const broken of [false, true]) {
            await t.test(broken ? "broken link" : "other directory", async (t) => {
                const f = await fixture(t);
                const destination = path.join(f.root, "other-plugin");
                if (!broken) {
                    await mkdir(destination);
                    await writeFile(path.join(destination, "settings.json"), "preserve");
                }
                await directoryLink(destination, f.target);
                const originalLink = await readlink(f.target);

                await assert.rejects(makeDevLink(f.workspace, f.project));
                assert.equal((await lstat(f.target)).isSymbolicLink(), true);
                assert.equal(await readlink(f.target), originalLink);
                if (!broken) assert.equal(await readFile(path.join(destination, "settings.json"), "utf8"), "preserve");
            });
        }
    });

    it("rejects invalid workspaces before creating dev or changing the selected location", async (t) => {
        const f = await fixture(t);
        const noData = path.join(f.root, "no-data");
        const missing = path.join(f.root, "missing");
        const file = path.join(f.root, "workspace-file");
        await mkdir(noData);
        await writeFile(file, "not a workspace");

        for (const workspace of [noData, missing, file, "relative-workspace"]) {
            await assert.rejects(makeDevLink(workspace, f.project));
            assert.equal(existsSync(f.source), false);
            assert.equal(existsSync(f.target), false);
        }
        assert.equal(existsSync(path.join(noData, "data")), false);
        assert.equal(existsSync(missing), false);
        assert.equal(await readFile(file, "utf8"), "not a workspace");
    });

    it("refuses data or plugins links escaping the selected workspace before creating dev", async (t) => {
        for (const escapedSegment of ["data", "plugins"]) {
            await t.test(escapedSegment, async (t) => {
                const f = await fixture(t);
                const escaped = path.join(f.root, "outside-workspace");
                const selected = path.join(f.root, "selected-workspace");
                await mkdir(escaped);
                await mkdir(selected);
                if (escapedSegment === "data") {
                    await mkdir(path.join(escaped, "plugins"));
                    await directoryLink(escaped, path.join(selected, "data"));
                } else {
                    await mkdir(path.join(selected, "data"));
                    await directoryLink(escaped, path.join(selected, "data", "plugins"));
                }

                await assert.rejects(makeDevLink(selected, f.project));
                assert.equal(existsSync(f.source), false);
                assert.equal(existsSync(path.join(selected, "data", "plugins", pluginName)), false);
                assert.equal((await lstat(path.join(selected, "data", ...(escapedSegment === "plugins" ? ["plugins"] : [])))).isSymbolicLink(), true);
            });
        }
    });

    it("refuses a redirected dev directory and preserves its destination", async (t) => {
        const f = await fixture(t);
        const destination = path.join(f.root, "redirected-output");
        await mkdir(destination);
        await writeFile(path.join(destination, "index.js"), "preserve");
        await directoryLink(destination, f.source);

        await assert.rejects(makeDevLink(f.workspace, f.project));
        assert.equal(existsSync(f.target), false);
        assert.equal((await lstat(f.source)).isSymbolicLink(), true);
        assert.equal(await readFile(path.join(destination, "index.js"), "utf8"), "preserve");
    });

    it("rejects a different plugin identity before creating build or workspace entries", async (t) => {
        const f = await fixture(t);
        await writeFile(path.join(f.project, "plugin.json"), JSON.stringify({ name: "another-plugin", version: "0.1.0", icon: "icon.png" }));

        await assert.rejects(makeDevLink(f.workspace, f.project));
        assert.equal(existsSync(f.source), false);
        assert.equal(existsSync(f.target), false);
    });
});
