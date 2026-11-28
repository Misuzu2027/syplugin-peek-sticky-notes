import { lstat, readFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";

const PROJECT_ROOT = fileURLToPath(new URL("../", import.meta.url));
const PROBE_TIMEOUT_MS = 800;

/** 接受工作空间根目录、data 或 data/plugins，统一返回工作空间绝对路径。 */
export function normalizeWorkspacePath(input, paths = path) {
    if (typeof input !== "string") throw new Error("工作空间必须是完整绝对路径");
    let value = input.trim();
    if (value.length >= 2 && (value.startsWith('"') && value.endsWith('"') || value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1).trim();
    }
    const windows = paths.sep === "\\";
    if (!value || !paths.isAbsolute(value)
        || windows && !/^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/]+[\\/][^\\/]+(?:[\\/]|$))/.test(value)) {
        throw new Error("工作空间必须是完整绝对路径（Windows 需包含盘符或 UNC 共享路径）");
    }
    let directory = paths.resolve(value);
    const equals = (name, expected) => (windows ? name.toLowerCase() : name) === expected;
    if (equals(paths.basename(directory), "plugins") && equals(paths.basename(paths.dirname(directory)), "data")) {
        directory = paths.dirname(paths.dirname(directory));
    } else if (equals(paths.basename(directory), "data")) {
        directory = paths.dirname(directory);
    }
    return directory;
}

async function readJsonIfPresent(file, strict = false) {
    let contents;
    try {
        contents = await readFile(file, "utf8");
    } catch (error) {
        if (error.code === "ENOENT") return undefined;
        if (strict) throw new Error(`无法读取配置 ${file}：${error.message}`, { cause: error });
        return undefined;
    }
    try {
        return JSON.parse(contents);
    } catch (error) {
        if (strict) throw new Error(`配置 JSON 无效 ${file}：${error.message}`, { cause: error });
        return undefined;
    }
}

function validPort(value) {
    const port = String(value ?? "").trim();
    if (!/^\d+$/.test(port)) return undefined;
    const number = Number(port);
    return Number.isInteger(number) && number > 0 && number <= 65535 ? number : undefined;
}

function processIsAlive(value) {
    const pid = Number(value);
    if (!Number.isInteger(pid) || pid <= 0) return false;
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        return error.code === "EPERM";
    }
}

function requestJson(port, endpoint, method) {
    return new Promise((resolve, reject) => {
        let settled = false;
        const finish = (error, value) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            if (error) reject(error);
            else resolve(value);
        };
        const request = http.request({
            hostname: "127.0.0.1", port, path: endpoint, method,
            headers: method === "POST" ? { "Content-Type": "application/json" } : undefined,
        }, (response) => {
            if (response.statusCode < 200 || response.statusCode >= 300) {
                response.resume();
                finish(new Error(`HTTP ${response.statusCode}`));
                return;
            }
            const chunks = [];
            let size = 0;
            response.on("data", (chunk) => {
                size += chunk.length;
                if (size > 1024 * 1024) {
                    request.destroy(new Error("思源响应过大"));
                    return;
                }
                chunks.push(chunk);
            });
            response.on("error", (error) => finish(error));
            response.on("end", () => {
                try { finish(undefined, JSON.parse(Buffer.concat(chunks).toString("utf8"))); }
                catch (error) { finish(error); }
            });
        });
        const timer = setTimeout(() => request.destroy(new Error("思源探测超时")), PROBE_TIMEOUT_MS);
        request.on("error", (error) => finish(error));
        request.end(method === "POST" ? "{}" : undefined);
    });
}

async function existingCandidates(candidates) {
    const result = [];
    const seen = new Map();
    for (const candidate of candidates) {
        const input = typeof candidate === "string" ? candidate : candidate?.path;
        let workspace;
        try {
            workspace = normalizeWorkspacePath(input);
            const data = await lstat(path.join(workspace, "data"));
            if (!data.isDirectory() || data.isSymbolicLink()) continue;
        } catch {
            continue;
        }
        const key = process.platform === "win32" ? workspace.toLowerCase() : workspace;
        const existing = seen.get(key);
        if (existing) {
            if (candidate?.closed === false) existing.closed = false;
            continue;
        }
        const entry = { path: workspace, closed: typeof candidate === "string" ? true : candidate.closed };
        seen.set(key, entry);
        result.push(entry);
    }
    return result;
}

async function discoverWorkspaces(env, homeDir) {
    const configDirectory = path.join(homeDir, ".config", "siyuan");
    const candidates = [env.SIYUAN_PORT, 6806];
    const portConfig = await readJsonIfPresent(path.join(configDirectory, "port.json"));
    if (portConfig && typeof portConfig === "object" && !Array.isArray(portConfig)) {
        for (const [pid, port] of Object.entries(portConfig)) {
            if (processIsAlive(pid)) candidates.push(port);
        }
    }
    const ports = [...new Set(candidates.map(validPort).filter((port) => port !== undefined))];
    const results = await Promise.all(ports.map(async (port) => {
        try {
            const version = await requestJson(port, "/api/system/version", "GET");
            if (version?.code !== 0 || typeof version.data !== "string" || !version.data.trim()) return [];
            const workspaces = await requestJson(port, "/api/system/getWorkspaces", "POST");
            return workspaces?.code === 0 && Array.isArray(workspaces.data) ? workspaces.data : [];
        } catch {
            return [];
        }
    }));
    const online = await existingCandidates(results.flat());
    if (online.length) return online;
    const offline = await readJsonIfPresent(path.join(configDirectory, "workspace.json"));
    return Array.isArray(offline) ? existingCandidates(offline) : [];
}

async function defaultAsk(question) {
    const readline = createInterface({ input: process.stdin, output: process.stdout });
    try { return await readline.question(question); }
    finally { readline.close(); }
}

/** 只解析工作空间；创建链接和成功后的配置保存由调用者处理。 */
export async function resolveWorkspace({
    workspace, projectRoot = PROJECT_ROOT, env = process.env, homeDir = os.homedir(),
    interactive = Boolean(process.stdin.isTTY), ask = defaultAsk, log = console.log, discover = discoverWorkspaces,
} = {}) {
    if (workspace !== undefined) return normalizeWorkspacePath(workspace);
    if (env.SIYUAN_PLUGIN_DIR?.trim()) {
        log(">>> 使用环境变量 SIYUAN_PLUGIN_DIR 指定的工作空间");
        return normalizeWorkspacePath(env.SIYUAN_PLUGIN_DIR);
    }
    const configFile = path.join(projectRoot, "scripts", "link-config.json");
    const config = await readJsonIfPresent(configFile, true);
    if (config !== undefined) {
        if (!config || typeof config !== "object" || Array.isArray(config)) throw new Error(`工作空间配置格式无效：${configFile}`);
        const configured = config.workspaceDir;
        if (configured !== undefined) {
            log(">>> 使用 scripts/link-config.json 记忆的工作空间");
            return normalizeWorkspacePath(configured);
        }
    }
    const workspaces = await discover(env, homeDir);
    if (workspaces.length === 1) {
        log(`>>> 自动发现工作空间：${workspaces[0].path}`);
        return workspaces[0].path;
    }
    if (workspaces.length > 1) {
        log(`>>> 发现 ${workspaces.length} 个思源工作空间：`);
        workspaces.forEach((entry, index) => {
            const state = entry.closed === false ? "（打开）" : entry.closed === true ? "（关闭）" : "";
            log(`  [${index}] ${entry.path}${state}`);
        });
        if (!interactive) throw new Error("检测到多个工作空间；请使用 --workspace <工作空间绝对路径> 指定目标");
        while (true) {
            const answer = String(await ask(`请选择工作空间 [0-${workspaces.length - 1}]：`)).trim();
            if (!answer) throw new Error("未选择工作空间；可使用 --workspace 指定目标");
            if (/^\d+$/.test(answer) && Number(answer) < workspaces.length) return workspaces[Number(answer)].path;
            log(`无效选择：${answer}`);
        }
    }
    if (!interactive) throw new Error("未发现思源工作空间；请启动思源或使用 --workspace <工作空间绝对路径> 指定目标");
    const answer = await ask("未发现思源工作空间，请输入工作空间绝对路径：");
    return normalizeWorkspacePath(answer);
}
