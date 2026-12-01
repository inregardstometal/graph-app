import type { ViewGraph } from '../Rendering/GraphView';

/** One picked element, as the selection summary lists it */
export interface SelectionRow {
    kind: 'node' | 'group' | 'edge';
    /** Index of the node or edge in the visible graph */
    index: number;
    id: string;
    label: string;
    /**
     * Neighbours of a node; for an edge, the edges that share an end with it
     * (its degree in the line graph)
     */
    degree: number;
    /** Ground-truth nodes a group holds, or edges a stand-in edge carries; 1 otherwise */
    size: number;
}

export type SelectionKindFilter = 'all' | 'node' | 'group' | 'edge';
export type SelectionSortKey = 'label' | 'degree' | 'size';

export interface SelectionQuery {
    search: string;
    kind: SelectionKindFilter;
    sort: SelectionSortKey;
    descending: boolean;
}

export const defaultSelectionQuery: SelectionQuery = { search: '', kind: 'all', sort: 'label', descending: false };

/** The picked nodes and edges as rows */
export function selectionRows(graph: ViewGraph, nodes: readonly number[], edges: readonly number[]): SelectionRow[] {
    const label = (i: number) => graph.nodes?.[i]?.label ?? graph.ids[i];
    const rows: SelectionRow[] = [];
    for (const i of nodes) {
        if (graph.ids[i] === undefined) continue;
        const meta = graph.nodes?.[i];
        rows.push({
            kind: meta?.kind === 'group' ? 'group' : 'node',
            index: i,
            id: graph.ids[i],
            label: label(i),
            degree: graph.degrees[i] ?? 0,
            size: meta?.leafCount ?? 1,
        });
    }
    for (const e of edges) {
        const edge = graph.edges[e];
        if (!edge) continue;
        rows.push({
            kind: 'edge',
            index: e,
            id: edge.id,
            label: `${label(edge.source)} — ${label(edge.target)}`,
            degree: (graph.degrees[edge.source] ?? 1) + (graph.degrees[edge.target] ?? 1) - 2,
            size: edge.weight ?? 1,
        });
    }
    return rows;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/**
 * The rows matching a query, in its order. Search matches label or id,
 * ignoring case; every word must match. Ties sort by label.
 */
export function querySelection(rows: readonly SelectionRow[], query: SelectionQuery): SelectionRow[] {
    const words = query.search.toLowerCase().split(/\s+/).filter(Boolean);
    const matches = rows.filter((row) => {
        if (query.kind !== 'all' && row.kind !== query.kind) return false;
        if (words.length === 0) return true;
        const text = `${row.label} ${row.id}`.toLowerCase();
        return words.every((w) => text.includes(w));
    });
    const sign = query.descending ? -1 : 1;
    const byLabel = (a: SelectionRow, b: SelectionRow) => collator.compare(a.label, b.label);
    matches.sort((a, b) => {
        const primary = query.sort === 'label' ? byLabel(a, b) : a[query.sort] - b[query.sort];
        return sign * primary || byLabel(a, b);
    });
    return matches;
}

/** How many rows of each kind */
export function kindCounts(rows: readonly SelectionRow[]): Record<SelectionKindFilter, number> {
    const counts = { all: rows.length, node: 0, group: 0, edge: 0 };
    for (const row of rows) counts[row.kind]++;
    return counts;
}
