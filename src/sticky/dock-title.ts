/// <reference lib="es2022.intl" />

import type { DockSide } from "./model";

interface DockTitleRows {
    lines: string[];
    continued: boolean;
}

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const lettersOrDigits = /^(?:[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}]\p{Mark}*|\p{Decimal_Number})$/u;
const wordJoiner = /^[-–.'’_]$/u;
const numberJoiner = /^[,:/]$/u;
const digit = /^\p{Decimal_Number}$/u;
const endsInDigit = /\p{Decimal_Number}$/u;
const sign = /^[+−-]$/u;
const separator = /^[\s\p{P}]+$/u;

function splitTitle(title: string): string[] {
    const parts = Array.from(graphemes.segment(title), ({ segment }) => segment);
    const lines: string[] = [];
    let word = "";
    for (const [index, part] of parts.entries()) {
        const next = parts[index + 1] ?? "";
        if (lettersOrDigits.test(part) || (word && wordJoiner.test(part) && lettersOrDigits.test(next)) ||
            (numberJoiner.test(part) && endsInDigit.test(word) && digit.test(next)) ||
            (!word && sign.test(part) && digit.test(next)) || (part === "%" && endsInDigit.test(word))) {
            word += part;
            continue;
        }
        if (word) { lines.push(word); word = ""; }
        if (!separator.test(part)) lines.push(part);
    }
    if (word) lines.push(word);
    return lines.length ? lines : [title];
}

export function layoutDockTitle(title: string, side: DockSide, height: number): DockTitleRows | undefined {
    if (side === "top" || side === "bottom") return;
    const lines = splitTitle(title);
    // Match the 16px lines, 1px gaps and 8px continuation in dock-title.css.
    const lineHeight = 16;
    const gap = 1;
    const step = lineHeight + gap;
    const insets = 12;
    const continuedSpace = 8 + 5;
    if (lines.length * step - gap + insets <= height) return { lines, continued: false };
    const linesFit = Math.max(0, Math.floor((height - continuedSpace + gap) / step));
    return { lines: lines.slice(0, linesFit), continued: true };
}

/** The desktop dock page receives this function by value. Keep it independent of module state. */
export function paintDockTitle(label: HTMLElement, title: string, rows: DockTitleRows | undefined): void {
    label.parentElement?.classList.toggle("sn-sticky-edge-tab--side", Boolean(rows));
    if (!rows) {
        label.textContent = title;
        return;
    }
    const doc = label.ownerDocument;
    const lines = rows.lines.map((text) => {
        const line = doc.createElement("span");
        line.className = "sn-sticky-edge-tab__line";
        line.textContent = text;
        return line;
    });
    if (rows.continued) {
        const continuation = doc.createElement("span");
        continuation.className = "sn-sticky-edge-tab__continuation";
        continuation.textContent = "…";
        lines.push(continuation);
    }
    label.replaceChildren(...lines);
}
