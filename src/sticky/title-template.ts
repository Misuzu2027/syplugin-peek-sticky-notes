import { t } from "@/i18n";

const DATE_TOKENS = /YYYY|MM|DD|HH|mm|ss/g;
const SEQUENCE = "${seq}";

function formatDate(expression: string, now: Date): string {
    const match = /^date\(\s*(?:"([^"]+)"|'([^']+)')\s*\)$/.exec(expression);
    const format = match?.[1] ?? match?.[2] ?? "";
    const literals = format.replace(DATE_TOKENS, "");
    if (literals === format || /[A-Za-z]/.test(literals)) throw new Error(t("sticky.invalidTitleTemplate"));

    const fields = {
        YYYY: String(now.getFullYear()).padStart(4, "0"),
        MM: String(now.getMonth() + 1).padStart(2, "0"),
        DD: String(now.getDate()).padStart(2, "0"),
        HH: String(now.getHours()).padStart(2, "0"),
        mm: String(now.getMinutes()).padStart(2, "0"),
        ss: String(now.getSeconds()).padStart(2, "0"),
    };
    return format.replace(DATE_TOKENS, (token) => fields[token as keyof typeof fields]);
}

/** Expand dates once and return the title fragments separated by sequence placeholders. */
export function expandStickyTitleTemplate(template: string, now = new Date()): string[] {
    const expanded = template.replace(/\$\{([^{}]*)\}/g, (_, expression: string) => {
        const placeholder = expression.trim();
        return placeholder === "seq" ? SEQUENCE : formatDate(placeholder, now);
    });
    const parts = expanded.trim().split(SEQUENCE);
    if (parts.some((part) => part.includes("${"))) throw new Error(t("sticky.invalidTitleTemplate"));

    const title = parts.join("01");
    if (!title || title === "." || title === ".." || /[\\/:*?"<>|\p{Cc}]/u.test(title)) {
        throw new Error(t("sticky.invalidTitle"));
    }
    return parts;
}
