import { constants } from "node:fs";
import { copyFile, lstat, mkdir, readFile, readdir, realpath, rename, unlink } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const PLUGIN_NAME = "syplugin-peek-sticky-notes";
const PROJECT_ROOT = fileURLToPath(new URL("../", import.meta.url));
const REQUIRED_FILES = ["plugin.json", "index.js", "index.css", "i18n/zh-CN.json", "i18n/en.json"];

export function parseArguments(args) {
    let workspace;
    for (let index = 0; index < args.length; index++) {
        const argument = args[index];
        if (argument === "--") continue;
        if (argument === "--help" || argument === "-h") return { help: true };
        if (argument === "--workspace" || argument === "-w") {
            const value = args[++index];
            if (!value || value.startsWith("-")) throw new Error("--workspace 需要工作空间绝对路径");
            if (workspace !== undefined) throw new Error("每次只能指定一个工作空间");
            workspace = value;
        } else if (argument.startsWith("-")) throw new Error(`未知选项：${argument}`);
        else if (workspace !== undefined) throw new Error("每次只能指定一个工作空间");
        else workspace = argument;
    }
    if (!workspace) throw new Error("请指定工作空间绝对路径，或使用 --help 查看用法");
    return { workspace, help: false };
}

export function isWithin(root, candidate, paths = path) {
    const relative = paths.relative(root, candidate);
    return relative === "" || !paths.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${paths.sep}`);
}

export function installationPaths(workspace, projectRoot = PROJECT_ROOT, paths = path) {
    if (!paths.isAbsolute(workspace) || paths === path.win32 && !/^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/]+[\\/][^\\/]+)/.test(workspace)) {
        throw new Error("工作空间必须是完整绝对路径");
    }
    const root = paths.resolve(workspace), source = paths.resolve(projectRoot, "dist");
    if (root === paths.parse(root).root) throw new Error("不能把文件系统根目录当作工作空间");
    const data = paths.join(root, "data"), plugins = paths.join(data, "plugins"), target = paths.join(plugins, PLUGIN_NAME);
    if (!isWithin(plugins, target, paths) || target === plugins || isWithin(source, target, paths) || isWithin(target, source, paths)) {
        throw new Error("构建目录与安装目标边界无效");
    }
    return { workspace: root, data, plugins, source, target };
}

export function validateManifest(manifest, expectedVersion) {
    if (!manifest || typeof manifest !== "object" || Array.isArray(manifest) || manifest.name !== PLUGIN_NAME
        || typeof manifest.version !== "string" || !manifest.version.trim()) throw new Error("构建清单不是有效的便签插件");
    if (expectedVersion !== undefined && manifest.version !== expectedVersion) throw new Error("dist 版本与源码清单不一致，请重新 pnpm build");
    if (typeof manifest.icon !== "string" || !manifest.icon.trim()) throw new Error("构建清单缺少图标路径");
    artifactPath(manifest.icon);
    return manifest;
}

export function artifactPath(relative, paths = path) {
    if (typeof relative !== "string" || !relative || relative.includes("\\") || paths.isAbsolute(relative)
        || /^[A-Za-z]:/.test(relative) || relative.split("/").some((part) => !part || part === "." || part === "..")) {
        throw new Error("构建产物路径必须是目录内的普通相对路径");
    }
    return relative.split("/").join(paths.sep);
}

async function statMaybe(file) {
    try { return await lstat(file); } catch (error) { if (error.code === "ENOENT") return undefined; throw error; }
}

async function checkNode(file, kind, boundary, required = true) {
    const info = await statMaybe(file);
    if (!info) { if (required) throw new Error(`路径不存在：${file}`); return; }
    if (info.isSymbolicLink()) throw new Error(`拒绝符号链接或目录联接：${file}`);
    if (kind === "directory" ? !info.isDirectory() : !info.isFile()) throw new Error(`路径类型不符：${file}`);
    if (boundary && !isWithin(boundary, await realpath(file))) throw new Error(`路径超出允许目录：${file}`);
    return info;
}

async function collectArtifacts(source) {
    const files = [], directories = [];
    async function visit(directory, prefix = "") {
        const entries = await readdir(directory, { withFileTypes: true });
        entries.sort((a, b) => a.name.localeCompare(b.name));
        for (const entry of entries) {
            const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
            artifactPath(relative);
            const absolute = path.join(directory, entry.name);
            const info = await lstat(absolute);
            if (info.isSymbolicLink()) throw new Error(`构建目录包含符号链接：${relative}`);
            if (!isWithin(source, await realpath(absolute))) throw new Error(`构建产物越界：${relative}`);
            if (info.isDirectory()) { directories.push(relative); await visit(absolute, relative); }
            else if (info.isFile()) files.push(relative);
            else throw new Error(`构建产物不是普通文件：${relative}`);
        }
    }
    await visit(source);
    return { files, directories };
}

/** 先完成全量只读校验，再复制；不清空插件目录，以免误删本机保留文件。 */
export async function install(workspace, projectRoot = PROJECT_ROOT) {
    const plan = installationPaths(workspace, projectRoot);
    await checkNode(plan.workspace, "directory");
    const workspaceRoot = await realpath(plan.workspace);
    await checkNode(plan.data, "directory", workspaceRoot);
    await checkNode(plan.plugins, "directory", workspaceRoot, false);
    await checkNode(plan.target, "directory", workspaceRoot, false);
    await checkNode(plan.source, "directory");
    const sourceRoot = await realpath(plan.source);
    const sourceManifest = validateManifest(JSON.parse(await readFile(path.join(projectRoot, "plugin.json"), "utf8")));
    const manifest = validateManifest(JSON.parse(await readFile(path.join(plan.source, "plugin.json"), "utf8")), sourceManifest.version);
    const artifacts = await collectArtifacts(sourceRoot);
    for (const relative of [...REQUIRED_FILES, manifest.icon]) {
        if (!artifacts.files.includes(relative)) throw new Error(`构建产物缺少 ${relative}，请先运行 pnpm build`);
        const info = await checkNode(path.join(sourceRoot, artifactPath(relative)), "file", sourceRoot);
        if (info.size === 0) throw new Error(`构建产物为空：${relative}`);
    }
    for (const relative of ["i18n/zh-CN.json", "i18n/en.json"]) JSON.parse(await readFile(path.join(sourceRoot, artifactPath(relative)), "utf8"));
    for (const relative of artifacts.directories) await checkNode(path.join(plan.target, artifactPath(relative)), "directory", workspaceRoot, false);
    for (const relative of artifacts.files) await checkNode(path.join(plan.target, artifactPath(relative)), "file", workspaceRoot, false);

    for (const directory of [plan.plugins, plan.target, ...artifacts.directories.map((relative) => path.join(plan.target, artifactPath(relative)))]) {
        await checkNode(path.dirname(directory), "directory", workspaceRoot);
        await checkNode(directory, "directory", workspaceRoot, false);
        await mkdir(directory, { recursive: false }).catch((error) => { if (error.code !== "EEXIST") throw error; });
        await checkNode(directory, "directory", workspaceRoot);
    }
    for (const relative of artifacts.files) {
        const target = path.join(plan.target, artifactPath(relative));
        await checkNode(path.dirname(target), "directory", workspaceRoot);
        await checkNode(target, "file", workspaceRoot, false);
        const temporary = path.join(path.dirname(target), `.${path.basename(target)}.install-${randomUUID()}.tmp`);
        let temporaryCreated = false;
        try {
            await copyFile(path.join(sourceRoot, artifactPath(relative)), temporary, constants.COPYFILE_EXCL);
            temporaryCreated = true;
            await checkNode(path.dirname(target), "directory", workspaceRoot);
            await checkNode(target, "file", workspaceRoot, false);
            await rename(temporary, target);
        } finally {
            // 只清理本次创建的单个临时文件，不递归删除，也不删除已有插件文件。
            if (temporaryCreated) await unlink(temporary).catch((error) => { if (error.code !== "ENOENT") throw error; });
        }
    }
    return { target: plan.target, count: artifacts.files.length, version: manifest.version };
}

function usage() {
    console.log("用法：pnpm install-workspace -- --workspace <工作空间绝对目录>");
    console.log("示例：pnpm install-workspace -- --workspace \"D:/SiYuanWorkspaces/Test\"");
    console.log("请先 pnpm build。只复制 dist 构建产物，不清空目标目录；拒绝符号链接安装目标。");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    try {
        const args = parseArguments(process.argv.slice(2));
        if (args.help) usage();
        else {
            const result = await install(args.workspace);
            console.log(`已复制 ${result.count} 个文件（${result.version}）到 ${result.target}`);
            console.log("在思源中启用或重新加载便签插件。");
        }
    } catch (error) {
        console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1;
    }
}
