import type { ViewGraph } from './GraphView';

/**
 * How to draw one coarse level of a multilevel layout on the visible graph,
 * in the same visual language as manual groups: each coarse node is drawn as
 * a compound node (by one of its members, which the layout keeps right on
 * top of it), the other members are hidden, and the edges between two coarse
 * nodes collapse into one dashed stand-in that thickens with how many edges
 * it carries. Edges inside a coarse node are hidden.
 */
export interface LevelOverlay {
    /** Per visible node: drawn as a group of this many ground-truth nodes, or 0 to draw it as it is */
    readonly leafCount: Int32Array;
    /** Per visible node: hidden while the level lasts */
    readonly nodeHidden: Uint8Array;
    /** Per visible edge: hidden while the level lasts (inside a coarse node, or replaced by a stand-in) */
    readonly edgeHidden: Uint8Array;
    /** Extra edges between representatives, each standing for `weight` ground-truth edges */
    readonly standIns: readonly { source: number; target: number; weight: number }[];
    /** Coarse nodes holding more than one visible node */
    readonly groupCount: number;
}

export function levelOverlay(view: Pick<ViewGraph, 'ids' | 'edges' | 'nodes'>, groupOf: Int32Array): LevelOverlay {
    const n = view.ids.length;
    const leaves = (i: number) => view.nodes?.[i]?.leafCount ?? 1;
    const isGroup = (i: number) => view.nodes?.[i]?.kind === 'group';

    // Each coarse node's representative (its lowest-indexed member), size and leaves
    const rep = new Map<number, number>();
    const members = new Map<number, number>();
    const leafSum = new Map<number, number>();
    for (let i = 0; i < n; i++) {
        const g = groupOf[i];
        if (!rep.has(g)) rep.set(g, i);
        members.set(g, (members.get(g) ?? 0) + 1);
        leafSum.set(g, (leafSum.get(g) ?? 0) + leaves(i));
    }

    const leafCount = new Int32Array(n);
    const nodeHidden = new Uint8Array(n);
    let groupCount = 0;
    for (let i = 0; i < n; i++) {
        const g = groupOf[i];
        if (rep.get(g) !== i) nodeHidden[i] = 1;
        else if (members.get(g)! > 1) {
            leafCount[i] = leafSum.get(g)!;
            groupCount++;
        }
    }

    // One stand-in per pair of coarse nodes, unless it's a lone plain edge
    // between plain nodes (which is drawn as it is: it already joins them)
    const edgeHidden = new Uint8Array(view.edges.length);
    const pairs = new Map<string, { a: number; b: number; edges: number[]; weight: number }>();
    view.edges.forEach((edge, e) => {
        const a = groupOf[edge.source];
        const b = groupOf[edge.target];
        if (a === b) {
            edgeHidden[e] = 1;
            return;
        }
        const key = a < b ? `${a}:${b}` : `${b}:${a}`;
        const pair = pairs.get(key) ?? { a, b, edges: [], weight: 0 };
        pair.edges.push(e);
        pair.weight += edge.weight ?? 1;
        pairs.set(key, pair);
    });
    const plain = (g: number) => members.get(g) === 1 && !isGroup(rep.get(g)!);
    const standIns: { source: number; target: number; weight: number }[] = [];
    for (const { a, b, edges, weight } of pairs.values()) {
        if (edges.length === 1 && plain(a) && plain(b) && !view.edges[edges[0]].synthetic) continue;
        for (const e of edges) edgeHidden[e] = 1;
        standIns.push({ source: rep.get(a)!, target: rep.get(b)!, weight });
    }
    return { leafCount, nodeHidden, edgeHidden, standIns, groupCount };
}

/**
 * The drawn part of a coarse level, for sizing nodes by it: the visible
 * nodes (representatives) with their leaves, and the visible edges plus the
 * stand-ins, renumbered over the visible nodes
 */
export function visibleLevel(
    overlay: LevelOverlay,
    view: Pick<ViewGraph, 'edges'>,
    positions: Float64Array,
    leafCounts: readonly number[]
): { positions: Float64Array; edges: { source: number; target: number; weight: number }[]; leafCounts: number[] } {
    const n = overlay.nodeHidden.length;
    const index = new Int32Array(n).fill(-1);
    const kept: number[] = [];
    for (let i = 0; i < n; i++) {
        if (overlay.nodeHidden[i]) continue;
        index[i] = kept.length;
        kept.push(i);
    }
    const xy = new Float64Array(kept.length * 2);
    kept.forEach((i, k) => {
        xy[2 * k] = positions[2 * i];
        xy[2 * k + 1] = positions[2 * i + 1];
    });
    const edges: { source: number; target: number; weight: number }[] = [];
    view.edges.forEach((edge, e) => {
        if (!overlay.edgeHidden[e]) edges.push({ source: index[edge.source], target: index[edge.target], weight: edge.weight ?? 1 });
    });
    for (const s of overlay.standIns) edges.push({ source: index[s.source], target: index[s.target], weight: s.weight });
    return {
        positions: xy,
        edges,
        leafCounts: kept.map((i) => (overlay.leafCount[i] > 0 ? overlay.leafCount[i] : (leafCounts[i] ?? 1))),
    };
}
