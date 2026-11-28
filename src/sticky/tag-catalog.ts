import type { NativeTagNode } from "@/kernel";
import { searchWords } from "@/utils/text-search";

export interface TagTreeNode {
    label: string;
    name: string;
    count?: number;
    selectable: boolean;
    children: TagTreeNode[];
}

const invalidDocumentTag = /[,\u0000-\u001f\u007f]/;
const nativeEntities: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&#34;": '"', "&#39;": "'" };

function decodeNativeLabel(label: string): string {
    // 内核用 Go 的 html.EscapeString 编码标签。解码一次，标签本身的实体字样仍需保留。
    return label.replace(/&(?:amp|lt|gt|#34|#39);/g, (entity) => nativeEntities[entity]);
}

export function createTagTree(nodes: readonly NativeTagNode[]): TagTreeNode[] {
    return nodes.flatMap((node) => {
        const label = decodeNativeLabel(node.label).trim();
        const children = createTagTree(node.children ?? []);
        if (!label) return children;
        const name = node.name ? decodeNativeLabel(node.name) : label.slice(label.lastIndexOf("/") + 1);
        return [{ label, name, count: node.count, selectable: !invalidDocumentTag.test(label), children }];
    });
}

export function tagSearchText(raw: string): string {
    return raw.trim().replace(/^[#＃]+|[#＃]+$/g, "").trim();
}

export function normalizeTagEntry(raw: string): string {
    const tag = tagSearchText(raw);
    return invalidDocumentTag.test(tag) ? "" : tag;
}

export function parseTagEntries(raw: string): string[] {
    return [...new Set(raw.split(/[,，\r\n]/).map(normalizeTagEntry).filter(Boolean))];
}

function tagMatcher(query: string): ((node: TagTreeNode) => boolean) | undefined {
    const words = searchWords(tagSearchText(query));
    if (!words.length) return;
    return ({ label, name }) => {
        const full = label.toLocaleLowerCase(), leaf = name.toLocaleLowerCase();
        return words.every((word) => full.includes(word) || leaf.includes(word));
    };
}

export function filterTagTree(tree: TagTreeNode[], query: string): TagTreeNode[] {
    const matches = tagMatcher(query);
    if (!matches) return tree;
    const filter = (nodes: TagTreeNode[]): TagTreeNode[] => nodes.flatMap((node) => {
        if (matches(node)) return [node];
        const children = filter(node.children);
        return children.length ? [{ ...node, children }] : [];
    });
    return filter(tree);
}

/** 对过滤后的树只展开命中标签的祖先，命中节点的子树仍可按需打开。 */
export function tagAncestorsToExpand(tree: readonly TagTreeNode[], query: string): Set<string> {
    const labels = new Set<string>();
    const matches = tagMatcher(query);
    if (!matches) return labels;
    const visit = (nodes: readonly TagTreeNode[]) => {
        for (const node of nodes) {
            if (!node.children.length || matches(node)) continue;
            labels.add(node.label);
            visit(node.children);
        }
    };
    visit(tree);
    return labels;
}

export function tagTreeLabels(tree: readonly TagTreeNode[]): Set<string> {
    const labels = new Set<string>();
    const visit = (nodes: readonly TagTreeNode[]) => {
        for (const node of nodes) {
            if (node.selectable) labels.add(node.label);
            visit(node.children);
        }
    };
    visit(tree);
    return labels;
}
