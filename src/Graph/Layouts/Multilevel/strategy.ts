import { Graph } from '../../Graphs';
import {
    HeavyEdgeMatching,
    LouvainCommunities,
    StructuralFolding,
    weightedAdjacency,
    type CoarseGraph,
    type CoarseningAlgorithm,
} from '../../Coarsening';
import type { IterativeLayout } from '../IterativeLayout';
import { FRLayout } from '../ForceDirected/FRLayout';
import { BHLayout } from '../ForceDirected/BarnesHut/BHLayout';
import { SpringLayout } from '../ForceDirected/SpringLayout';

/**
 * How a multilevel layout chooses, level by level, how to coarsen and how to
 * lay out. Choices are made from {@link LevelStats}: one linear pass over a
 * level, so choosing never costs more than coarsening it.
 */

/** Where a level sits in the hierarchy */
export type LevelRole = 'coarsest' | 'intermediate' | 'finest';

/** Cheap facts about one level, all from one O(V + E) pass */
export interface LevelStats {
    /** 0 is the graph itself; higher is coarser */
    readonly level: number;
    readonly nodes: number;
    readonly edges: number;
    readonly avgDegree: number;
    readonly maxDegree: number;
    /** Share of nodes with one neighbour */
    readonly leafFraction: number;
    /** Share of nodes with two neighbours */
    readonly chainFraction: number;
}

export function levelStats(graph: CoarseGraph, level: number): LevelStats {
    const { neighbors } = weightedAdjacency(graph);
    const n = graph.nodes.length;
    let sum = 0;
    let max = 0;
    let leaves = 0;
    let chains = 0;
    for (const list of neighbors) {
        const d = list.length;
        sum += d;
        if (d > max) max = d;
        if (d === 1) leaves++;
        else if (d === 2) chains++;
    }
    return {
        level,
        nodes: n,
        edges: graph.edges.length,
        avgDegree: n ? sum / n : 0,
        maxDegree: max,
        leafFraction: n ? leaves / n : 0,
        chainFraction: n ? chains / n : 0,
    };
}

/*
    COARSENING
*/
export interface CoarseningSelector {
    readonly name: string;
    /**
     * Algorithms to try on this level, best guess first. The multilevel
     * layout takes the first that shrinks the level well enough, or else the
     * one that shrank it most.
     */
    candidates(stats: LevelStats): readonly CoarseningAlgorithm[];
}

/** Always the same algorithm */
export class FixedCoarsening implements CoarseningSelector {
    readonly name: string;
    constructor(private readonly algorithm: CoarseningAlgorithm) {
        this.name = algorithm.label;
    }
    candidates(): readonly CoarseningAlgorithm[] {
        return [this.algorithm];
    }
}

/**
 * Picks by degree profile:
 * - many leaves or degree-2 runs (trees, sparse graphs): fold them first;
 *   matching pairs only one leaf per hub per level there, and stalls
 * - a few hubs far above the average degree (star-like): Louvain, which
 *   merges a hub with its spokes in one level
 * - otherwise: heavy-edge matching, Hu's choice, which halves the graph
 *   evenly and so gives the smoothest hierarchy
 * The others follow as fallbacks, in case the first barely shrinks the level.
 */
export class AutoCoarsening implements CoarseningSelector {
    readonly name = 'Auto';
    private readonly fold = new StructuralFolding();
    private readonly matching = new HeavyEdgeMatching();
    private readonly louvain = new LouvainCommunities();

    /** Leaves plus half the chain nodes, as a share of all nodes, above which folding goes first */
    static readonly FOLD_SHARE = 0.2;
    /** Maximum degree, as a multiple of the average, above which the graph counts as star-like */
    static readonly HUB_RATIO = 8;

    candidates(stats: LevelStats): readonly CoarseningAlgorithm[] {
        if (stats.leafFraction + stats.chainFraction / 2 > AutoCoarsening.FOLD_SHARE) {
            return [this.fold, this.matching, this.louvain];
        }
        if (stats.maxDegree > AutoCoarsening.HUB_RATIO * Math.max(1, stats.avgDegree)) {
            return [this.louvain, this.matching, this.fold];
        }
        return [this.matching, this.louvain, this.fold];
    }
}

/*
    LAYOUT
*/
export type LevelLayoutKind = 'fr' | 'bh' | 'spring';

export const levelLayoutNames: Record<LevelLayoutKind, string> = {
    fr: 'FR (exact)',
    bh: 'Barnes–Hut',
    spring: 'Spring',
};

export interface LayoutSelector {
    readonly name: string;
    /** The layout for one level, and a name to show for it */
    create(graph: Graph, role: LevelRole, stats: LevelStats): { layout: IterativeLayout; name: string };
}

const createKind = (kind: LevelLayoutKind, graph: Graph): IterativeLayout =>
    kind === 'fr' ? new FRLayout(graph) : kind === 'spring' ? new SpringLayout(graph) : new BHLayout(graph);

/** Always the same layout */
export class FixedLayoutSelector implements LayoutSelector {
    readonly name: string;
    constructor(private readonly kind: LevelLayoutKind) {
        this.name = levelLayoutNames[kind];
    }
    create(graph: Graph) {
        return { layout: createKind(this.kind, graph), name: this.name };
    }
}

/**
 * Exact Fruchterman–Reingold while a level is small enough that its O(n²)
 * repulsion costs about what Barnes–Hut's O(n log n) tree does, Barnes–Hut
 * above that. Exact forces matter most on the coarsest levels, which set the
 * global shape; on large levels the approximation is invisible.
 */
export class AutoLayoutSelector implements LayoutSelector {
    readonly name = 'Auto';
    /** Largest level laid out with exact repulsion */
    static readonly EXACT_UP_TO = 400;

    create(graph: Graph, _role: LevelRole, stats: LevelStats) {
        const kind: LevelLayoutKind = stats.nodes <= AutoLayoutSelector.EXACT_UP_TO ? 'fr' : 'bh';
        return { layout: createKind(kind, graph), name: levelLayoutNames[kind] };
    }
}
