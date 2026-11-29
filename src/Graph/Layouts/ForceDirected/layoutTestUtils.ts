import { FRLayout } from './FRLayout';
import { FlatGraph, FlatNode, Graph } from '../../Graphs';
import { Vec2D } from '../../../Utils';

/**
 * Test-only helpers shared by the force directed layout tests.
 */

export interface Forces {
    fx: Float64Array;
    fy: Float64Array;
}

/**
 * The protected parts of FRLayout (and subclasses) that tests inspect.
 */
interface LayoutInternals {
    nodes: FlatNode[];
    flatGraph: FlatGraph;
    _C: number;
    _K: number;
    _minDist: number;
    advance(): boolean;
    accumulateRepulsiveForces(fx: Float64Array, fy: Float64Array): void;
    accumulateSpringForces(fx: Float64Array, fy: Float64Array): void;
}

export const internals = (layout: FRLayout) =>
    layout as unknown as LayoutInternals;

export const nodesOf = (layout: FRLayout) => internals(layout).nodes;

export const paramsOf = (layout: FRLayout) => {
    const { _C, _K, _minDist } = internals(layout);
    return { C: _C, K: _K, minDist: _minDist };
};

/** Place nodes uniformly at random in a square of the given size */
export function scatter(layout: FRLayout, spread: number): void {
    for (const node of nodesOf(layout)) {
        node.r = new Vec2D([Math.random() * spread, Math.random() * spread]);
    }
}

function forces(
    layout: FRLayout,
    which: 'accumulateRepulsiveForces' | 'accumulateSpringForces'
): Forces {
    const n = nodesOf(layout).length;
    const result = { fx: new Float64Array(n), fy: new Float64Array(n) };
    internals(layout)[which](result.fx, result.fy);
    return result;
}

export const repulsiveForces = (layout: FRLayout) =>
    forces(layout, 'accumulateRepulsiveForces');

export const springForces = (layout: FRLayout) =>
    forces(layout, 'accumulateSpringForces');

/**
 * Naive reference implementation of exact repulsion: a straightforward
 * per-node loop over every other node, written independently of the layout.
 */
export function referenceRepulsion(layout: FRLayout): Vec2D[] {
    const { C, K, minDist } = paramsOf(layout);
    const nodes = nodesOf(layout);
    return nodes.map((node) => {
        const force = new Vec2D();
        for (const body of nodes) {
            if (body === node) continue;
            const disp = Vec2D.displacement(node.r, body.r);
            const len = Math.max(disp.norm(), minDist);
            disp.normalize();
            force.add(disp.scale((C * K * K) / (len * len)));
        }
        return force;
    });
}

/**
 * Naive reference implementation of spring forces, walking
 * `FlatGraph.adjacencyMap` by id just as `_GraphLayout` does.
 */
export function referenceSprings(layout: FRLayout): Vec2D[] {
    const { K, minDist } = paramsOf(layout);
    const { flatGraph } = internals(layout);
    return nodesOf(layout).map((node) => {
        const force = new Vec2D();
        for (const id of flatGraph.adjacencyMap.get(node.id) ?? []) {
            const body = flatGraph.nodeMap.get(id)!;
            if (body === node) continue;
            const disp = Vec2D.displacement(node.r, body.r);
            const len = Math.max(disp.norm(), minDist);
            disp.normalize();
            force.add(disp.scale(-len / K));
        }
        return force;
    });
}

export function positions(graph: Graph): [number, number][] {
    return graph.nodes.map((n) => [n.position!.x, n.position!.y]);
}

export function allFinite(graph: Graph): boolean {
    return graph.nodes.every(
        (n) => Number.isFinite(n.position?.x) && Number.isFinite(n.position?.y)
    );
}

export function graphOf(
    nodeIds: string[],
    edges: [source: string, target: string][]
): Graph {
    return new Graph({
        nodes: nodeIds.map((id) => Graph.node(id)),
        edges: edges.map(([s, t], i) => Graph.edge(`e${i}`, s, t)),
    });
}
