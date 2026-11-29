import {
    BaseCoarsening,
    defaultCoarseningOptions,
    type CoarseningInput,
    type CoarseningOptions,
    type CoarseningOptionSpec,
    type Partition,
} from '../CoarseningAlgorithm';
import { weightedAdjacency } from './coarseGraphUtils';

export interface StructuralFoldingOptions extends CoarseningOptions {
    /** Fold degree-1 nodes into their neighbour */
    foldLeaves: boolean;
    /** Only fold a hub's leaves when it has at least this many */
    minLeaves: number;
    /** Fold runs of degree-2 nodes into one node */
    foldChains: boolean;
    /** Shortest run of degree-2 nodes worth folding */
    minChain: number;
}

/**
 * Strips trivial structure, in one linear pass (O(V + E)):
 * - leaves: every degree-1 node joins its neighbour, so a hub absorbs its
 *   pendant nodes ("hub +40"), and an isolated pair becomes one node
 * - chains: each maximal run of degree-2 nodes (a path, or a whole cycle)
 *   becomes one node, keeping its two ends
 *
 * Degrees count distinct neighbours, so it works on coarsened graphs too.
 * Run over several levels it peels trees from the outside in: each level's
 * folding leaves new leaves for the next.
 *
 * Very effective on sparse and tree-like graphs; does nothing on graphs
 * without low-degree nodes (grids, complete graphs).
 */
export class StructuralFolding extends BaseCoarsening<StructuralFoldingOptions> {
    readonly id = 'fold';
    readonly label = 'Leaf & chain folding';
    readonly description =
        'Folds pendant nodes into their neighbour and runs of degree-2 nodes into one node. Linear time; peels trees level by level.';
    readonly relativeCost = 1;
    readonly defaults: StructuralFoldingOptions = {
        ...defaultCoarseningOptions,
        foldLeaves: true,
        minLeaves: 1,
        foldChains: true,
        minChain: 2,
    };
    override readonly optionSpecs: readonly CoarseningOptionSpec[] = [
        { key: 'foldLeaves', kind: 'boolean', label: 'Fold leaves', hint: 'Degree-1 nodes join their neighbour' },
        { key: 'minLeaves', kind: 'number', label: 'Min leaves per hub', hint: 'Hubs with fewer leaves are left alone', min: 1, max: 20, step: 1 },
        { key: 'foldChains', kind: 'boolean', label: 'Fold chains', hint: 'Runs of degree-2 nodes become one node' },
        { key: 'minChain', kind: 'number', label: 'Min chain length', hint: 'Shorter runs are left alone', min: 2, max: 20, step: 1 },
    ];

    protected partition({ graph }: CoarseningInput, options: StructuralFoldingOptions): Partition {
        const n = graph.nodes.length;
        const { neighbors } = weightedAdjacency(graph);
        const degree = Int32Array.from(neighbors, (list) => list.length);
        const labels = new Int32Array(n).fill(-1);
        const names = new Map<number, string>();
        let hubs = 0;
        let leaves = 0;
        let chains = 0;

        if (options.foldLeaves) {
            const leafCount = new Int32Array(n);
            for (let i = 0; i < n; i++) if (degree[i] === 1) leafCount[neighbors[i][0]]++;
            for (let i = 0; i < n; i++) {
                if (degree[i] !== 1 || labels[i] >= 0) continue;
                const hub = neighbors[i][0];
                if (degree[hub] === 1) {
                    // An isolated pair
                    labels[i] = labels[hub] = Math.min(i, hub);
                    names.set(labels[i], 'Pair');
                    leaves += 2;
                    continue;
                }
                if (leafCount[hub] < options.minLeaves) continue;
                if (labels[hub] < 0) {
                    labels[hub] = hub;
                    hubs++;
                    names.set(hub, `${graph.nodes[hub].label} +${leafCount[hub]}`);
                }
                labels[i] = hub;
                leaves++;
            }
        }

        if (options.foldChains) {
            // Components of the unfolded degree-2 nodes are paths or cycles
            const seen = new Uint8Array(n);
            for (let start = 0; start < n; start++) {
                if (seen[start] || degree[start] !== 2 || labels[start] >= 0) continue;
                const run = [start];
                seen[start] = 1;
                for (let k = 0; k < run.length; k++) {
                    for (const j of neighbors[run[k]]) {
                        if (!seen[j] && degree[j] === 2 && labels[j] < 0) {
                            seen[j] = 1;
                            run.push(j);
                        }
                    }
                }
                if (run.length < Math.max(2, options.minChain)) continue;
                for (const i of run) labels[i] = start;
                names.set(start, `Chain of ${run.reduce((sum, i) => sum + graph.nodes[i].leafCount, 0)}`);
                chains++;
            }
        }

        return { labels, names, details: { Hubs: hubs, 'Leaves folded': leaves, Chains: chains } };
    }
}
