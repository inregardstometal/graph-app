import { BaseCoarsening, defaultCoarseningOptions, type CoarseningInput, type CoarseningOptions } from './CoarseningAlgorithm';
import type { CoarseGraph } from './GraphHierarchy';

export interface ManualGroupingOptions extends CoarseningOptions {
    /** Selected nodes, by index */
    nodes: readonly number[];
    /** Selected edges, by index: each contributes both its endpoints */
    edges: readonly number[];
    /** Name for the group */
    name?: string;
}

/**
 * The user's selection as a coarsening: one group of the selected nodes plus
 * the endpoints of the selected edges. Running it through the same interface
 * as the algorithmic strategies means manual and automatic groups take the
 * same path to the hierarchy (and to the worker).
 */
export class ManualGrouping extends BaseCoarsening<ManualGroupingOptions> {
    readonly id = 'manual';
    readonly label = 'Manual selection';
    readonly description = 'Groups the selected nodes, plus both ends of every selected edge.';
    readonly relativeCost = 0;
    readonly defaults: ManualGroupingOptions = { ...defaultCoarseningOptions, nodes: [], edges: [] };

    /** Node indices a selection covers */
    static membersOf(graph: CoarseGraph, nodes: readonly number[], edges: readonly number[]): number[] {
        const members = new Set<number>();
        for (const i of nodes) if (i >= 0 && i < graph.nodes.length) members.add(i);
        for (const e of edges) {
            const edge = graph.edges[e];
            if (!edge) continue;
            members.add(edge.source);
            members.add(edge.target);
        }
        return Array.from(members).sort((a, b) => a - b);
    }

    protected partition({ graph }: CoarseningInput, { nodes, edges }: ManualGroupingOptions): Int32Array {
        const labels = new Int32Array(graph.nodes.length).fill(-1);
        for (const i of ManualGrouping.membersOf(graph, nodes, edges)) labels[i] = 0;
        return labels;
    }

    protected override groupLabel(_input: CoarseningInput, _members: readonly number[], _index: number, options: ManualGroupingOptions) {
        return options.name;
    }
}
