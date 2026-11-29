import {
    BaseCoarsening,
    defaultCoarseningOptions,
    type CoarseningInput,
    type CoarseningOptions,
    type CoarseningOptionSpec,
    type Partition,
} from '../CoarseningAlgorithm';
import { seededRandom, shuffledIndices, weightedAdjacency } from './coarseGraphUtils';

export interface HeavyEdgeMatchingOptions extends CoarseningOptions {
    /**
     * Score edges by weight / (mass × mass) rather than weight alone, so
     * light nodes pair up first and groups stay balanced in size
     */
    normalize: boolean;
    /** Ties and visiting order are shuffled from this seed */
    seed: number;
}

/**
 * Heavy-edge matching (as in METIS and multilevel force layouts): visit nodes
 * from the least connected, pairing each unmatched node with the unmatched
 * neighbour it shares the heaviest edge with. Every group is a pair, so each
 * level shrinks the graph by up to half, and about log₂ n levels reach a
 * handful of nodes.
 *
 * O(E) per level. Says little about the graph's structure by itself; its
 * value is a well-shaped hierarchy for coarse-to-fine layout (lay out the
 * coarsest level, then ungroup level by level, refining each). Stars match
 * poorly (a hub pairs with one leaf per level), so fold leaves first on
 * star-heavy graphs.
 */
export class HeavyEdgeMatching extends BaseCoarsening<HeavyEdgeMatchingOptions> {
    readonly id = 'matching';
    readonly label = 'Heavy-edge matching';
    readonly description =
        'Pairs each node with its most strongly connected neighbour, roughly halving the graph per level. The standard multilevel-layout coarsening.';
    readonly relativeCost = 1;
    readonly defaults: HeavyEdgeMatchingOptions = { ...defaultCoarseningOptions, normalize: true, seed: 1 };
    override readonly optionSpecs: readonly CoarseningOptionSpec[] = [
        {
            key: 'normalize',
            kind: 'boolean',
            label: 'Balance by size',
            hint: 'Prefer pairing light nodes, so groups stay similar in size',
        },
        { key: 'seed', kind: 'number', label: 'Seed', hint: 'Breaks ties between equal edges', min: 1, max: 999, step: 1 },
    ];

    protected partition({ graph }: CoarseningInput, options: HeavyEdgeMatchingOptions): Partition {
        const n = graph.nodes.length;
        const { neighbors, weights } = weightedAdjacency(graph);
        const mass = Float64Array.from(graph.nodes, (node) => node.mass);
        const labels = new Int32Array(n).fill(-1);

        // Least connected first (leaves and chains get partners before hubs
        // take them), shuffled within equal degree
        const shuffled = shuffledIndices(n, seededRandom(options.seed));
        const rank = new Int32Array(n);
        shuffled.forEach((node, r) => (rank[node] = r));
        const order = Array.from(shuffled).sort((a, b) => neighbors[a].length - neighbors[b].length || rank[a] - rank[b]);

        let pairs = 0;
        for (const i of order) {
            if (labels[i] >= 0) continue;
            let best = -1;
            let bestScore = -Infinity;
            const list = neighbors[i];
            for (let e = 0; e < list.length; e++) {
                const j = list[e];
                if (labels[j] >= 0) continue;
                const score = options.normalize ? weights[i][e] / (mass[i] * mass[j]) : weights[i][e];
                if (score > bestScore || (score === bestScore && best >= 0 && mass[j] < mass[best])) {
                    best = j;
                    bestScore = score;
                }
            }
            if (best < 0) continue;
            labels[i] = labels[best] = i;
            pairs++;
        }
        return { labels, details: { Pairs: pairs, Unmatched: n - 2 * pairs } };
    }
}
