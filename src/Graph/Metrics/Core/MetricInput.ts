import type { FlatGraph } from '../../Graphs';
import type { Graph } from '../../Graphs';

/**
 * Anything with an id and a 2D position. `FlatNode` satisfies this, so a
 * layout's live node list can be measured directly without copying.
 */
export interface PositionedNode {
    readonly id: string;
    readonly r: { readonly x: number; readonly y: number };
}

/** An edge as indices into {@link MetricInput.nodes} */
export type IndexedEdge = readonly [source: number, target: number];

/**
 * What a layout metric measures: positioned nodes plus edges between them.
 *
 * Edges reference nodes by index rather than id, so metrics can run tight
 * numeric loops. Build the edge list once per graph (see {@link indexEdges});
 * node positions can then change freely between evaluations.
 */
export interface MetricInput {
    readonly nodes: ReadonlyArray<PositionedNode>;
    readonly edges: ReadonlyArray<IndexedEdge>;
}

/**
 * Resolve id-based edges to index pairs. Edges that reference unknown nodes
 * are skipped.
 */
export function indexEdges(
    nodeIds: ReadonlyArray<string>,
    edges: Iterable<{ source: string; target: string }>
): IndexedEdge[] {
    const index = new Map<string, number>();
    nodeIds.forEach((id, i) => index.set(id, i));

    const result: IndexedEdge[] = [];
    for (const { source, target } of edges) {
        const s = index.get(source);
        const t = index.get(target);
        if (s !== undefined && t !== undefined) {
            result.push([s, t]);
        }
    }
    return result;
}

/**
 * Metric input for a serialized graph. Every node must have a position.
 * Positions are copied, so later changes to the graph aren't reflected.
 */
export function metricInputFromGraph(graph: Graph): MetricInput {
    const nodes = graph.nodes.map((node) => {
        if (!node.position) {
            throw new Error(`Node ${node.data.id} has no position`);
        }
        return { id: node.data.id, r: { x: node.position.x, y: node.position.y } };
    });
    return {
        nodes,
        edges: indexEdges(
            nodes.map((n) => n.id),
            graph.edges.map((e) => e.data)
        ),
    };
}

/**
 * Metric input backed by a FlatGraph's live nodes: position changes are
 * reflected in later evaluations.
 */
export function metricInputFromFlatGraph(graph: FlatGraph): MetricInput {
    const nodes = Array.from(graph.nodeMap.values());
    return {
        nodes,
        edges: indexEdges(
            nodes.map((n) => n.id),
            graph.edgeMap.values()
        ),
    };
}
