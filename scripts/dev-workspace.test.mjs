import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { normalizeWorkspacePath, resolveWorkspace } from "./dev-workspace.mjs";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));
const fixtureParent = path.join(projectRoot, "local", "qa");
const fixturePrefix = "dev-workspace-tests-";

async function fixture(t) {
    await mkdir(fixtureParent, { recursive: true });
    const root = await mkdtemp(path.join(fixtureParent, fixturePrefix));
    t.after(async () => {
        // Remove only the verified directory created by this test.
        const relative = path.relative(fixtureParent, path.resolve(root));
        assert.equal(path.dirname(relative), ".");
        assert.equal(relative.startsWith(fixturePrefix), true);
        await rm(root, { recursive: true, force: true });
    });
    const project = path.join(root, "project");
    await mkdir(path.join(project, "scripts"), { recursive: true });
    const workspace = path.join(root, "workspace");
    const second = path.join(root, "second-workspace");
    return {
        root, project, workspace, second,
        config: path.join(project, "scripts", "link-config.json"),
        options: { projectRoot: project, homeDir: root, env: {}, interactive: false, log() {}, discover: async () => [] },
    };
}

function unexpectedCall() {
    assert.fail("Lower-priority discovery or prompts must not run");
}

describe("workspace path normalization", () => {
    it("accepts root, data and data/plugins paths, including quoted input", () => {
        const workspace = path.join(projectRoot, "local", "qa", "example-workspace");
        for (const input of [workspace, path.join(workspace, "data"), path.join(workspace, "data", "plugins")]) {
            assert.equal(normalizeWorkspacePath(input), workspace);
            assert.equal(normalizeWorkspacePath(`  "${input}"  `), workspace);
        }
    });

    it("normalizes Windows drive and UNC paths independently of the host", () => {
        for (const input of ["D:/Notes", "D:/Notes/data", "D:/Notes/DATA/Plugins/"]) {
            assert.equal(normalizeWorkspacePath(input, path.win32), "D:\\Notes");
        }
        assert.equal(normalizeWorkspacePath("\\\\server\\share\\Notes\\data\\plugins", path.win32), "\\\\server\\share\\Notes");
        assert.equal(normalizeWorkspacePath("'//server/share/Notes/data/'", path.win32), "\\\\server\\share\\Notes");
    });

    it("rejects empty, relative, drive-relative and incomplete UNC input", () => {
        for (const input of [undefined, null, 42, "", "  ", '""', "Notes", "../Notes", "D:Notes", "\\Notes", "/Notes", "\\\\server"]) {
            assert.throws(() => normalizeWorkspacePath(input, path.win32), /完整绝对路径/);
        }
    });
});

describe("workspace resolution priority", () => {
    it("uses an explicit workspace before the environment and saved configuration", async (t) => {
        const f = await fixture(t);
        await writeFile(f.config, "invalid JSON is never read");
        const selected = await resolveWorkspace({ ...f.options, workspace: path.join(f.workspace, "data"),
            env: { SIYUAN_PLUGIN_DIR: f.second }, discover: unexpectedCall, ask: unexpectedCall });
        assert.equal(selected, f.workspace);
    });

    it("uses SIYUAN_PLUGIN_DIR before saved configuration and discovery", async (t) => {
        const f = await fixture(t);
        await writeFile(f.config, "invalid JSON is never read");
        const selected = await resolveWorkspace({ ...f.options, env: { SIYUAN_PLUGIN_DIR: path.join(f.workspace, "data", "plugins") },
            discover: unexpectedCall, ask: unexpectedCall });
        assert.equal(selected, f.workspace);
    });

    it("reads the workspace saved under workspaceDir", async (t) => {
        const f = await fixture(t);
        await writeFile(f.config, JSON.stringify({ workspaceDir: f.workspace }));
        assert.equal(await resolveWorkspace({ ...f.options, discover: unexpectedCall, ask: unexpectedCall }), f.workspace);
    });

    it("reports malformed saved JSON instead of silently choosing another workspace", async (t) => {
        const f = await fixture(t);
        await writeFile(f.config, '{"workspaceDir":');
        await assert.rejects(resolveWorkspace({ ...f.options, discover: unexpectedCall, ask: unexpectedCall }), /配置 JSON 无效/);
    });
});

describe("workspace discovery interaction", () => {
    it("automatically uses a single discovered workspace without prompting", async (t) => {
        const f = await fixture(t);
        assert.equal(await resolveWorkspace({ ...f.options, ask: unexpectedCall,
            discover: async (env, homeDir) => {
                assert.deepEqual(env, {});
                assert.equal(homeDir, f.root);
                return [{ path: f.workspace, closed: false }];
            } }), f.workspace);
    });

    it("lists multiple workspaces and retries invalid choices before selecting", async (t) => {
        const f = await fixture(t);
        const answers = ["x", "2", "1"];
        const messages = [];
        const selected = await resolveWorkspace({ ...f.options, interactive: true, log: (message) => messages.push(message),
            discover: async () => [{ path: f.workspace, closed: false }, { path: f.second, closed: true }],
            ask: async (question) => {
                assert.match(question, /\[0-1\]/);
                return answers.shift();
            } });
        assert.equal(selected, f.second);
        assert.deepEqual(answers, []);
        assert.equal(messages.some((message) => message.includes(`[0] ${f.workspace}（打开）`)), true);
        assert.equal(messages.some((message) => message.includes(`[1] ${f.second}（关闭）`)), true);
        assert.equal(messages.filter((message) => message.startsWith("无效选择")).length, 2);
    });

    it("cancels selection on an empty answer", async (t) => {
        const f = await fixture(t);
        await assert.rejects(resolveWorkspace({ ...f.options, interactive: true, ask: async () => "  ",
            discover: async () => [{ path: f.workspace }, { path: f.second }] }), /未选择工作空间/);
    });

    it("requires --workspace for multiple results in a non-interactive terminal", async (t) => {
        const f = await fixture(t);
        await assert.rejects(resolveWorkspace({ ...f.options, ask: unexpectedCall,
            discover: async () => [{ path: f.workspace }, { path: f.second }] }), /多个工作空间.*--workspace/);
    });

    it("accepts a manual absolute path when discovery has no results", async (t) => {
        const f = await fixture(t);
        const selected = await resolveWorkspace({ ...f.options, interactive: true,
            ask: async (question) => {
                assert.match(question, /输入工作空间绝对路径/);
                return path.join(f.workspace, "data", "plugins");
            } });
        assert.equal(selected, f.workspace);
    });

    it("requires --workspace when no results are found in a non-interactive terminal", async (t) => {
        const f = await fixture(t);
        await assert.rejects(resolveWorkspace({ ...f.options, ask: unexpectedCall }), /未发现.*--workspace/);
    });
});
