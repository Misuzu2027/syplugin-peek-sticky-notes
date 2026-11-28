import type { StickyNote } from "@/sticky/model";

export interface StickyQuery { itemId: string; values: Record<string, unknown>; limit: number }
export interface StickyDataSource<K extends "sticky" = "sticky"> {
    plugin: string;
    id: string;
    label: string;
    resource: K;
    capabilities: string[];
    query(query?: StickyQuery): Promise<StickyNote[]>;
    queryDocuments?(documents: ReadonlySet<string>): Promise<StickyNote[]>;
    subscribe(listener: (documents?: ReadonlySet<string>) => void): () => void;
}
