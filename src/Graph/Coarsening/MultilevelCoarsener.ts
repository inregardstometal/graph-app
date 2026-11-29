import type { CoarseningAlgorithm, CoarseningOptions } from './CoarseningAlgorithm';
import type { GraphHierarchy } from './GraphHierarchy';
import { groupPositioned, positionArrayOf, type PositionMap } from './positioned';

export interface MultilevelOptions {
    /** Most levels to add in one run */
    maxLevels: number;
    /** Stop once the visible graph has this few nodes */
    minNodes: number;
    /** Stop when a level removes less than this share of the nodes (it has stalled) */
    minReduction: number;
}

export const defaultMultilevelOptions: MultilevelOptions = { maxLevels: 1, minNodes: 2, minReduction: 0.05 };

/** What one level of coarsening did */
export interface CoarseningLevel {
    /** Groups formed at this level */
    groups: string[];
    nodesBefore: number;
    nodesAfter: number;
    elapsedMs: number;
    details?: Readonly<Record<string, number | string>>;
}

/**
 * Applies an algorithm to a hierarchy level after level: each level's groups
 * become the nodes the next level groups, until a level limit, a size floor,
 * or a level that barely shrinks the graph. With a position map, groups are
 * placed at their members' centre, and each level's algorithm sees the
 * positions of the level it coarsens.
 */
export class MultilevelCoarsener<O extends CoarseningOptions = CoarseningOptions> {
    constructor(
        readonly algorithm: CoarseningAlgorithm<O>,
        readonly options: MultilevelOptions = defaultMultilevelOptions
    ) {}

    run(hierarchy: GraphHierarchy, positions?: PositionMap, algorithmOptions?: Partial<O>): CoarseningLevel[] {
        const { maxLevels, minNodes, minReduction } = this.options;
        const levels: CoarseningLevel[] = [];
        for (let level = 0; level < maxLevels; level++) {
            const graph = hierarchy.view();
            const nodesBefore = graph.nodes.length;
            if (nodesBefore <= minNodes) break;

            const result = this.algorithm.coarsen(
                { graph, positions: positions ? positionArrayOf(graph.ids, positions) : undefined },
                algorithmOptions
            );
            const used = new Set<number>();
            const groups: string[] = [];
            for (const proposal of result.groups) {
                // Proposals must be disjoint; skip any that reuse a node
                if (proposal.members.length < 2 || proposal.members.some((i) => used.has(i) || !graph.ids[i])) continue;
                proposal.members.forEach((i) => used.add(i));
                const members = proposal.members.map((i) => graph.ids[i]);
                const options = { label: proposal.label, origin: this.algorithm.id };
                groups.push(positions ? groupPositioned(hierarchy, members, positions, options) : hierarchy.group(members, options));
            }
            if (groups.length === 0) break;

            const nodesAfter = hierarchy.view().nodes.length;
            levels.push({ groups, nodesBefore, nodesAfter, elapsedMs: result.elapsedMs, details: result.details });
            if ((nodesBefore - nodesAfter) / nodesBefore < minReduction) break;
        }
        return levels;
    }
}
