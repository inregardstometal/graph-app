import type { CoarseGraph } from '../GraphHierarchy';

/**
 * A coarse graph as merged, weighted adjacency: each neighbour once, with the
 * total weight of the (possibly parallel) edges to it. Self-loops are kept
 * apart, since most algorithms treat them as weight inside the node.
 */
export interface WeightedAdjacency {
    readonly neighbors: readonly Int32Array[];
    /** Aligned with `neighbors` */
    readonly weights: readonly Float64Array[];
    /** Weight of each node's visible self-loops */
    readonly selfLoops: Float64Array;
    /** Each node's total edge weight (self-loops excluded) */
    readonly strength: Float64Array;
}

export function weightedAdjacency(graph: CoarseGraph): WeightedAdjacency {
    const n = graph.nodes.length;
    const maps = Array.from({ length: n }, () => new Map<number, number>());
    const selfLoops = new Float64Array(n);
    for (const { source, target, weight } of graph.edges) {
        if (source === target) {
            selfLoops[source] += weight;
            continue;
        }
        maps[source].set(target, (maps[source].get(target) ?? 0) + weight);
        maps[target].set(source, (maps[target].get(source) ?? 0) + weight);
    }
    const neighbors = maps.map((m) => Int32Array.from(m.keys()));
    const weights = maps.map((m) => Float64Array.from(m.values()));
    const strength = Float64Array.from(weights, (w) => w.reduce((sum, v) => sum + v, 0));
    return { neighbors, weights, selfLoops, strength };
}

/** Small, fast, seedable PRNG (mulberry32), so runs can be reproduced */
export function seededRandom(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** Indices 0..n-1 in a random order */
export function shuffledIndices(n: number, random: () => number): Int32Array {
    const order = Int32Array.from({ length: n }, (_, i) => i);
    for (let i = n - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
    }
    return order;
}
