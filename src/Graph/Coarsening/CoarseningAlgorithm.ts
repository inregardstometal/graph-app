import type { CoarseGraph } from './GraphHierarchy';

/**
 * A coarsening algorithm proposes groups for one level of a graph; something
 * else (see MultilevelCoarsener, or the simulation core) applies them to a
 * GraphHierarchy and decides whether to coarsen the result again.
 *
 * Algorithms see the visible graph of the level they coarsen, stand-in edges
 * included (their `weight` says how many ground-truth edges each stands for,
 * and nodes carry `leafCount`), so the same algorithm works at every level.
 * They return proposals rather than editing the hierarchy, so they stay pure
 * functions of their input: easy to test, and safe to run anywhere, a worker
 * included.
 */
export interface CoarseningInput {
    /** The level being coarsened */
    readonly graph: CoarseGraph;
    /** Current layout positions by node index (x at 2i, y at 2i + 1), when there is a layout */
    readonly positions?: Float64Array;
}

/** A proposed group, by node index into the input graph */
export interface GroupProposal {
    readonly members: readonly number[];
    readonly label?: string;
}

export interface CoarseningResult {
    /** Disjoint groups of at least two nodes each; nodes in none stay as they are */
    readonly groups: readonly GroupProposal[];
    readonly elapsedMs: number;
    /** Algorithm-specific figures for display (e.g. modularity, matched edges) */
    readonly details?: Readonly<Record<string, number | string>>;
}

export interface CoarseningOptions {
    /** Smaller clusters are left ungrouped */
    minGroupSize: number;
    /** Larger clusters are split into chunks of at most this size */
    maxGroupSize: number;
}

export const defaultCoarseningOptions: CoarseningOptions = { minGroupSize: 2, maxGroupSize: Infinity };

export interface CoarseningAlgorithm<O extends CoarseningOptions = CoarseningOptions> {
    readonly id: string;
    readonly label: string;
    readonly description: string;
    /**
     * Rough cost relative to one pass over the edges, as for metrics: lets
     * callers pick how eagerly to run it (e.g. on every level, or on request)
     */
    readonly relativeCost: number;
    readonly defaults: O;
    coarsen(input: CoarseningInput, options?: Partial<O>): CoarseningResult;
}

/**
 * Base for algorithms that partition the nodes: subclasses label each node
 * with a cluster, and this class turns the labels into valid proposals
 * (dropping clusters below the minimum size, splitting oversized ones) and
 * times the run.
 */
export abstract class BaseCoarsening<O extends CoarseningOptions = CoarseningOptions> implements CoarseningAlgorithm<O> {
    abstract readonly id: string;
    abstract readonly label: string;
    abstract readonly description: string;
    abstract readonly relativeCost: number;
    abstract readonly defaults: O;

    coarsen(input: CoarseningInput, options?: Partial<O>): CoarseningResult {
        const resolved = { ...this.defaults, ...options } as O;
        const start = performance.now();
        const labels = this.partition(input, resolved);
        if (labels.length !== input.graph.nodes.length) {
            throw new RangeError(`${this.id}: expected ${input.graph.nodes.length} labels, got ${labels.length}`);
        }
        const groups = groupsFromLabels(labels, resolved).map((members, i) => ({
            members,
            label: this.groupLabel(input, members, i, resolved),
        }));
        return { groups, elapsedMs: performance.now() - start, details: this.details() };
    }

    /**
     * Assign each node (by index) a cluster label. Nodes sharing a
     * non-negative label are grouped; a negative label leaves the node alone.
     */
    protected abstract partition(input: CoarseningInput, options: O): ArrayLike<number>;

    /** Label for a proposed group; undefined lets the hierarchy name it */
    protected groupLabel(_input: CoarseningInput, _members: readonly number[], _index: number, _options: O): string | undefined {
        return undefined;
    }

    /** Figures from the last run, for display */
    protected details(): Readonly<Record<string, number | string>> | undefined {
        return undefined;
    }
}

/** Clusters from per-node labels, in order of first appearance, sized within the options' bounds */
export function groupsFromLabels(labels: ArrayLike<number>, { minGroupSize, maxGroupSize }: CoarseningOptions): number[][] {
    const clusters = new Map<number, number[]>();
    for (let i = 0; i < labels.length; i++) {
        const label = labels[i];
        if (!(label >= 0)) continue;
        const cluster = clusters.get(label);
        if (cluster) cluster.push(i);
        else clusters.set(label, [i]);
    }
    const min = Math.max(2, minGroupSize);
    const max = Math.max(min, maxGroupSize);
    const groups: number[][] = [];
    for (const cluster of clusters.values()) {
        for (let start = 0; start < cluster.length; start += max) {
            const chunk = cluster.slice(start, start + max);
            if (chunk.length >= min) groups.push(chunk);
        }
    }
    return groups;
}
