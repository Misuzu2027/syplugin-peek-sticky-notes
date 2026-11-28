import { lstat, mkdir, readFile, readlink, realpath, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { installationPaths, isWithin, parseArguments, validateManifest } from "./install-test.mjs";
import { normalizeWorkspacePath, resolveWorkspace } from "./dev-workspace.mjs";

const PROJECT_ROOT = fileURLToPath(new URL("../", import.meta.url));

async function statMaybe(file) {
    try { return await lstat(file); }
    catch (error) { if (error.code === "ENOENT") return undefined; throw error; }
}

async function directory(file, boundary, required = true) {
    const info = await statMaybe(file);
    if (!info && !required) return;
    if (!info?.isDirectory() || info.isSymbolicLink()) throw new Error(`需要普通目录，不能是符号链接：${file}`);
    if (boundary && !isWithin(boundary, await realpath(file))) throw new Error(`目录超出工作空间：${file}`);
    return info;
}

function samePath(first, second) {
    return path.relative(path.toNamespacedPath(path.resolve(first)), path.toNamespacedPath(path.resolve(second))) === "";
}

async function existingLink(target, source) {
    const info = await statMaybe(target);
    if (!info) return false;
    if (!info.isSymbolicLink()) {
        throw new Error(`目标已存在且不是符号链接，已保留：${target}\n请先停用插件并将原目录移到插件目录之外，再运行 pnpm make-link。`);
    }
    const destination = path.resolve(path.dirname(target), await readlink(target));
    if (samePath(destination, source)) return true;
    // 允许路径拼写不同、但实际指向同一 dev/ 的链接。
    try { if (samePath(await realpath(target), await realpath(source))) return true; }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    throw new Error(`目标已链接到其他位置，已保留：${target} -> ${destination}`);
}

/** 只创建开发链接，不删除或替换已有安装、配置及链接。 */
export async function makeDevLink(workspace, projectRoot = PROJECT_ROOT) {
    const plan = installationPaths(normalizeWorkspacePath(workspace), projectRoot);
    const source = path.resolve(projectRoot, "dev");
    if (isWithin(source, plan.target) || isWithin(plan.target, source)) throw new Error("开发目录与链接目标不能重叠");

    await directory(projectRoot);
    const projectBoundary = await realpath(projectRoot);
    validateManifest(JSON.parse(await readFile(path.join(projectRoot, "plugin.json"), "utf8")));
    await directory(plan.workspace);
    const workspaceBoundary = await realpath(plan.workspace);
    await directory(plan.data, workspaceBoundary);
    const pluginsExist = await directory(plan.plugins, workspaceBoundary, false);
    const sourceExists = await directory(source, projectBoundary, false);
    const linked = await existingLink(plan.target, source);

    // 所有目标检查完成后才创建目录；已有普通安装失败时，不留下额外改动。
    if (!sourceExists) await mkdir(source);
    if (!pluginsExist) await mkdir(plan.plugins);
    await directory(source, projectBoundary);
    await directory(plan.plugins, workspaceBoundary);
    if (linked) return { source, target: plan.target, created: false };

    try {
        // 思源需要真正的目录符号链接；Windows junction 不作为替代。
        await symlink(source, plan.target, "dir");
    } catch (error) {
        if (error.code === "EEXIST" && await existingLink(plan.target, source)) return { source, target: plan.target, created: false };
        if (process.platform === "win32" && ["EPERM", "EACCES"].includes(error.code)) {
            throw new Error("创建目录符号链接权限不足。请以管理员身份打开终端后重新运行 pnpm make-link，或启用 Windows 开发者模式。", { cause: error });
        }
        throw error;
    }
    if (!await existingLink(plan.target, source)) throw new Error(`创建后未找到开发链接：${plan.target}`);
    return { source, target: plan.target, created: true };
}

export function parseLinkArguments(args) {
    return args.filter((arg) => arg !== "--").length ? parseArguments(args) : { help: false };
}

async function rememberWorkspace(workspace, projectRoot) {
    const scripts = path.join(projectRoot, "scripts"), file = path.join(scripts, "link-config.json");
    await directory(scripts, await realpath(projectRoot));
    const info = await statMaybe(file);
    if (info && (!info.isFile() || info.isSymbolicLink())) throw new Error(`配置不是普通文件：${file}`);
    const config = info ? JSON.parse(await readFile(file, "utf8")) : {};
    if (!config || typeof config !== "object" || Array.isArray(config)) throw new Error("link-config.json 需要 JSON 对象");
    await writeFile(file, `${JSON.stringify({ ...config, workspaceDir: workspace }, null, 2)}\n`, "utf8");
}

function usage() {
    console.log("用法：pnpm make-link [-- --workspace <工作空间绝对目录>]");
    console.log("不带参数时，读取本机配置或发现思源工作空间；多个工作空间可编号选择。");
    console.log("支持工作空间根目录、data/ 或 data/plugins/；也可设置 SIYUAN_PLUGIN_DIR。");
    console.log("成功后记住路径到 scripts/link-config.json，随后运行 pnpm dev，并在思源中重新加载便签插件。");
    console.log("开发链接指向项目 dev/。已有普通目录或其他链接不会被覆盖。");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    try {
        const args = parseLinkArguments(process.argv.slice(2));
        if (args.help) usage();
        else {
            const workspace = await resolveWorkspace({ workspace: args.workspace, projectRoot: PROJECT_ROOT });
            const result = await makeDevLink(workspace);
            console.log(`${result.created ? "已创建开发链接" : "开发链接已就绪"}：${result.target} -> ${result.source}`);
            try { await rememberWorkspace(workspace, PROJECT_ROOT); }
            catch (error) { console.warn(`链接已就绪，但未能记住工作空间：${error.message}`); }
            console.log("运行 pnpm dev 持续构建；首次构建完成后，在思源中启用或重新加载便签插件。");
            console.log("之后修改代码会自动写入 dev/，在思源中重新加载插件即可查看。停止 pnpm dev 不会删除链接。");
        }
    } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
    }
}
