import {
    BaseCoarsening,
    defaultCoarseningOptions,
    type CoarseningInput,
    type CoarseningOptions,
    type CoarseningOptionSpec,
    type Partition,
} from '../CoarseningAlgorithm';
import type { CoarseGraph } from '../GraphHierarchy';
import { seededRandom, shuffledIndices, weightedAdjacency } from './coarseGraphUtils';

export interface LouvainOptions extends CoarseningOptions {
    /** γ: higher finds more, smaller communities; lower fewer, larger ones */
    resolution: number;
    /** Most sweeps over the nodes in one level */
    maxSweeps: number;
    /** Node visiting order is shuffled from this seed, so runs repeat */
    seed: number;
}

/**
 * Louvain community detection (Blondel et al., 2008): groups nodes that are
 * more densely connected to each other than chance would predict, by
 * greedily maximising modularity
 *
 *   Q = Σ_c [ in_c / m − γ (tot_c / 2m)² ]
 *
 * One coarsening level is Louvain's local-moving phase: each node moves to
 * the neighbouring community that raises Q most, sweep after sweep, until no
 * move helps. Louvain's aggregation phase is the hierarchy itself: a level's
 * communities become nodes, with stand-in edges weighted by the edges between
 * them and each group's internal edges kept as its self-weight. Running the
 * coarsener over several levels is therefore full multilevel Louvain, and the
 * hierarchy it leaves is the community dendrogram.
 *
 * Near-linear in practice (each sweep is O(E)).
 */
export class LouvainCommunities extends BaseCoarsening<LouvainOptions> {
    readonly id = 'louvain';
    readonly label = 'Louvain communities';
    readonly description =
        'Groups densely connected communities by maximising modularity. Each level is one Louvain pass; several levels give the community hierarchy.';
    readonly relativeCost = 5;
    readonly defaults: LouvainOptions = { ...defaultCoarseningOptions, resolution: 1, maxSweeps: 20, seed: 1 };
    override readonly optionSpecs: readonly CoarseningOptionSpec[] = [
        {
            key: 'resolution',
            kind: 'number',
            label: 'Resolution γ',
            hint: 'Higher finds more, smaller communities',
            min: 0.1,
            max: 4,
            step: 0.05,
        },
        { key: 'maxSweeps', kind: 'number', label: 'Max sweeps', hint: 'Passes over the nodes per level', min: 1, max: 100, step: 1 },
        { key: 'seed', kind: 'number', label: 'Seed', hint: 'Visiting order; change it to see other partitions', min: 1, max: 999, step: 1 },
    ];

    protected partition({ graph }: CoarseningInput, options: LouvainOptions): Partition {
        const n = graph.nodes.length;
        const { neighbors, weights, selfLoops, strength } = weightedAdjacency(graph);
        // Weight inside each node: edges hidden in a group, plus visible self-loops
        const inside = Float64Array.from(graph.nodes, (node, i) => node.internalEdges + selfLoops[i]);
        // Degree k_i counts inside weight twice, as an edge's two ends would
        const k = Float64Array.from(strength, (s, i) => s + 2 * inside[i]);
        const m2 = k.reduce((sum, v) => sum + v, 0);
        if (m2 === 0) return { labels: new Int32Array(n).fill(-1), details: { Communities: 0, Modularity: 0 } };

        const gamma = options.resolution;
        const community = Int32Array.from({ length: n }, (_, i) => i);
        const total = Float64Array.from(k);
        const order = shuffledIndices(n, seededRandom(options.seed));
        // Weight from the current node to each neighbouring community
        const toCommunity = new Float64Array(n);
        const touched: number[] = [];

        let sweeps = 0;
        for (; sweeps < options.maxSweeps; sweeps++) {
            let moved = 0;
            for (const i of order) {
                const home = community[i];
                const list = neighbors[i];
                const w = weights[i];
                for (let e = 0; e < list.length; e++) {
                    const c = community[list[e]];
                    if (toCommunity[c] === 0) touched.push(c);
                    toCommunity[c] += w[e];
                }
                total[home] -= k[i];
                // Gain of joining c, up to a constant factor: k_i,c − γ · tot_c · k_i / 2m
                let best = home;
                let bestGain = toCommunity[home] - (gamma * total[home] * k[i]) / m2;
                for (const c of touched) {
                    const gain = toCommunity[c] - (gamma * total[c] * k[i]) / m2;
                    if (gain > bestGain + 1e-12) {
                        best = c;
                        bestGain = gain;
                    }
                }
                total[best] += k[i];
                community[i] = best;
                if (best !== home) moved++;
                for (const c of touched) toCommunity[c] = 0;
                toCommunity[home] = 0;
                touched.length = 0;
            }
            if (moved === 0) {
                sweeps++;
                break;
            }
        }

        const modularity = louvainModularity(graph, community, gamma);
        const names = new Map<number, string>();
        let next = 1;
        const sizes = new Map<number, number>();
        for (const c of community) sizes.set(c, (sizes.get(c) ?? 0) + 1);
        for (const [c, size] of sizes) if (size >= 2) names.set(c, `Community ${next++}`);
        return {
            labels: community,
            names,
            details: { Communities: sizes.size, Modularity: Number(modularity.toFixed(4)), Sweeps: sweeps },
        };
    }
}

/**
 * Modularity of a partition of a coarse graph, counting each group's hidden
 * edges as weight inside its community
 */
export function louvainModularity(graph: CoarseGraph, community: ArrayLike<number>, gamma = 1): number {
    const n = graph.nodes.length;
    const insideOf = new Map<number, number>();
    const totalOf = new Map<number, number>();
    let m = 0;
    for (let i = 0; i < n; i++) {
        const internal = graph.nodes[i].internalEdges;
        m += internal;
        insideOf.set(community[i], (insideOf.get(community[i]) ?? 0) + internal);
        totalOf.set(community[i], (totalOf.get(community[i]) ?? 0) + 2 * internal);
    }
    for (const { source, target, weight } of graph.edges) {
        m += weight;
        const cs = community[source];
        const ct = community[target];
        totalOf.set(cs, (totalOf.get(cs) ?? 0) + weight);
        totalOf.set(ct, (totalOf.get(ct) ?? 0) + weight);
        if (cs === ct) insideOf.set(cs, (insideOf.get(cs) ?? 0) + weight);
    }
    if (m === 0) return 0;
    let q = 0;
    for (const [c, total] of totalOf) q += (insideOf.get(c) ?? 0) / m - gamma * (total / (2 * m)) ** 2;
    return q;
}
