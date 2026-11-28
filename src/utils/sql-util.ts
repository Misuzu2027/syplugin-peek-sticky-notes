/**
 * 发往 `/api/query/sql` 的语句共用的辅助函数。
 *
 * 命名和规则对齐 `syplugin-document-rich-outline` 与 `syplugin-combined-search` 的 `sql-util.ts`，
 * 便于对照阅读。所有语句都在 `kernel.ts` 的 `querySql` 出口统一走 `formatQuerySql`，
 * 调用方不要自己打 `/api/query/sql`。
 */

/** 转义 SQL 字符串字面量中的单引号，防止拼接时截断语句 */
export function escapeSqlValue(value: string | null | undefined): string {
    if (value == null) {
        return "";
    }
    return value.replace(/'/g, "''");
}

/** 把普通值包成单引号字面量（引号已转义） */
export function sqlStr(value: string | null | undefined): string {
    return `'${escapeSqlValue(value)}'`;
}

/**
 * 内核对最外层 SELECT 没有 `LIMIT` 的语句会注入「搜索结果数量限制」（默认 64），
 * 结果被静默截断、不报错。需要全量的查询用一个远超笔记库规模的上限绕开。
 * 见内核 `kernel/sql/block_query.go` 的 `Query` / `containsLimitClause`。
 */
export const SQL_UNLIMITED_ROWS = 100_000_000;

export function buildUnlimitedLimitSql(): string {
    return `LIMIT ${SQL_UNLIMITED_ROWS}`;
}

/** 去掉末尾分号（含其后空白），便于在尾部追加 `LIMIT` 或嵌进子查询 */
export function stripTrailingSemicolon(sql: string): string {
    return sql.trim().replace(/;\s*$/, "").trim();
}

/**
 * 只认语句末尾的 `LIMIT n` / `LIMIT n, m` / `LIMIT n OFFSET m`。
 * 不能用「整句出现过 LIMIT」判断：CTE 或子查询里的 LIMIT 不管外层，内核照样注入 64。
 */
const TRAILING_LIMIT_RE = /\blimit\s+\d+\s*(?:(?:,|\boffset\b)\s*\d+\s*)?$/i;

export function hasTrailingLimitClause(sql: string): boolean {
    return TRAILING_LIMIT_RE.test(sql);
}

/**
 * 把多行 SQL 模板压成一行：连续空白合并为一个空格，去掉首尾空白。
 * 单引号字面量原样保留，否则 `LIKE '%foo  bar%'` 会被改成单空格而匹配不到用户输入。
 */
export function cleanSpaceText(input: string): string {
    const text = input ?? "";
    let result = "";
    let inSingleQuote = false;
    let pendingSpace = false;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (inSingleQuote) {
            result += ch;
            if (ch === "'") {
                if (text[i + 1] === "'") {
                    result += "'";
                    i++;
                    continue;
                }
                inSingleQuote = false;
            }
            continue;
        }
        if (/\s/.test(ch)) {
            pendingSpace = result.length > 0;
            continue;
        }
        if (pendingSpace) {
            result += " ";
            pendingSpace = false;
        }
        result += ch;
        if (ch === "'") {
            inSingleQuote = true;
        }
    }
    return result;
}

/**
 * 发往内核前的唯一规范化：压缩空白、去掉末尾分号，外层没有 LIMIT 时补全量上限。
 * 已有业务分页（`LIMIT 1`、`LIMIT 20 OFFSET 40`）保持原样，不叠第二条。
 */
export function formatQuerySql(stmt: string | null | undefined): string {
    const compact = stripTrailingSemicolon(cleanSpaceText(stmt ?? ""));
    if (!compact || hasTrailingLimitClause(compact)) {
        return compact;
    }
    return `${compact} ${buildUnlimitedLimitSql()}`;
}

/** 思源块 ID：14 位时间戳 + 7 位小写字母数字。拼进 SQL 前先过这一关 */
export const BLOCK_ID_RE = /^\d{14}-[0-9a-z]{7}$/;

export function isBlockId(value: string | null | undefined): value is string {
    return !!value && BLOCK_ID_RE.test(value);
}
