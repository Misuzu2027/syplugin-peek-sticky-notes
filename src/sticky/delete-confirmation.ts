import { t } from "@/i18n";

export function deleteConfirmation(title: string, descendants?: number): HTMLElement {
    return removalMessage(t(descendants === undefined ? "sticky.detachConfirm" : "sticky.deleteDocumentConfirm", { title }), descendants);
}

export function removalMessage(message: string, descendants?: number): HTMLElement {
    const content = document.createElement("div");
    content.textContent = message;
    if (descendants) {
        const warning = document.createElement("p");
        const strong = document.createElement("strong");
        strong.style.color = "var(--b3-theme-error)";
        strong.textContent = t("sticky.deleteDocumentChildren", { count: descendants });
        warning.append(strong);
        content.append(warning);
    }
    return content;
}
