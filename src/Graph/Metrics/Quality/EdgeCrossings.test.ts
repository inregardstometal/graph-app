import { EdgeCrossingsMetric } from './EdgeCrossings';
import { BaseLayoutMetric } from '../Core/LayoutMetric';
import {
    indexEdges,
    metricInputFromFlatGraph,
    metricInputFromGraph,
    type IndexedEdge,
    type MetricInput,
} from '../Core/MetricInput';
import { FlatGraph, Graph } from '../../Graphs';
import { GraphGen } from '../../GraphUtils';
import { FRLayout } from '../../Layouts';
import { Vec2D } from '../../../Utils';

const metric = new EdgeCrossingsMetric();

/** Build an input from coordinates and index-pair edges */
const input = (points: [number, number][], edges: IndexedEdge[]): MetricInput => ({
    nodes: points.map(([x, y], i) => ({ id: String(i), r: { x, y } })),
    edges,
});

/** Independent brute-force reference using parametric segment intersection */
function referenceCrossings({ nodes, edges }: MetricInput): number {
    const unique = new Map<string, IndexedEdge>();
    for (const [s, t] of edges) {
        if (s !== t) unique.set(`${Math.min(s, t)}-${Math.max(s, t)}`, [s, t]);
    }
    const list = [...unique.values()];
    let count = 0;
    for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
            const [a, b] = list[i];
            const [c, d] = list[j];
            if (a === c || a === d || b === c || b === d) continue;
            const p = nodes[a].r, p2 = nodes[b].r, q = nodes[c].r, q2 = nodes[d].r;
            const rx = p2.x - p.x, ry = p2.y - p.y;
            const sx = q2.x - q.x, sy = q2.y - q.y;
            const denom = rx * sy - ry * sx;
            if (denom === 0) continue;
            const t = ((q.x - p.x) * sy - (q.y - p.y) * sx) / denom;
            const u = ((q.x - p.x) * ry - (q.y - p.y) * rx) / denom;
            if (t > 0 && t < 1 && u > 0 && u < 1) count++;
        }
    }
    return count;
}

const circle = (n: number, radius = 100): [number, number][] =>
    Array.from({ length: n }, (_, i) => [
        radius * Math.cos((2 * Math.PI * i) / n),
        radius * Math.sin((2 * Math.PI * i) / n),
    ]);

describe('EdgeCrossingsMetric', () => {
    it('describes itself', () => {
        expect(metric).toBeInstanceOf(BaseLayoutMetric);
        expect(metric.id).toBe('edge-crossings');
        expect(metric.better).toBe('lower');
    });

    it('counts a single X crossing', () => {
        const result = metric.evaluate(input([[0, 0], [10, 10], [0, 10], [10, 0]], [[0, 1], [2, 3]]));
        expect(result.value).toBe(1);
        expect(result.normalized).toBe(1);
        expect(result.details.Touching).toBe(0);
        expect(result.elapsedMs).toBeGreaterThanOrEqual(0);
    });

    it('ignores edges that share an endpoint', () => {
        // A "V" and a fan: every pair shares node 0
        const result = metric.evaluate(
            input([[0, 0], [10, 10], [-10, 10], [0, 10]], [[0, 1], [0, 2], [0, 3]])
        );
        expect(result.value).toBe(0);
        expect(result.normalized).toBeNull();
        expect(result.details['Candidate pairs']).toBe(0);
    });

    it('does not count parallel or disjoint edges', () => {
        const result = metric.evaluate(
            input([[0, 0], [10, 0], [0, 5], [10, 5], [20, 20], [30, 30]], [[0, 1], [2, 3], [4, 5]])
        );
        expect(result.value).toBe(0);
        expect(result.details['Candidate pairs']).toBe(3);
    });

    it('reports a node lying on another edge as touching, not crossing', () => {
        // T shape: edge 2-3 ends exactly on the middle of edge 0-1
        const result = metric.evaluate(input([[0, 0], [10, 0], [5, 0], [5, 10]], [[0, 1], [2, 3]]));
        expect(result.value).toBe(0);
        expect(result.details.Touching).toBe(1);
    });

    it('reports overlapping collinear edges as touching', () => {
        const result = metric.evaluate(input([[0, 0], [10, 0], [5, 0], [15, 0]], [[0, 1], [2, 3]]));
        expect(result.value).toBe(0);
        expect(result.details.Touching).toBe(1);
    });

    it('counts the diagonals of a square K4 once', () => {
        // 6 edges, 3 non-adjacent pairs: two pairs of opposite sides + the diagonals
        const result = metric.evaluate(
            input([[0, 0], [10, 0], [10, 10], [0, 10]], [[0, 1], [1, 2], [2, 3], [3, 0], [0, 2], [1, 3]])
        );
        expect(result.value).toBe(1);
        expect(result.details['Candidate pairs']).toBe(3);
        expect(result.normalized).toBeCloseTo(1 / 3);
    });

    it('counts C(n, 4) crossings for K_n drawn on a circle', () => {
        // Every 4 points on a convex curve contribute exactly one crossing
        const choose4 = (n: number) => (n * (n - 1) * (n - 2) * (n - 3)) / 24;
        for (const n of [5, 6, 9]) {
            const edges: IndexedEdge[] = [];
            for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) edges.push([i, j]);
            expect(metric.evaluate(input(circle(n), edges)).value).toBe(choose4(n));
        }
    });

    it('treats parallel edges and self-loops as a single segment', () => {
        // GraphGen.dense adds both i->j and j->i
        const graph = GraphGen.dense(5);
        const points = circle(5);
        graph.nodes.forEach((node, i) => (node.position = { x: points[i][0], y: points[i][1] }));
        graph.addEdge(Graph.edge('loop', '0', '0'));

        const result = metric.evaluate(metricInputFromGraph(graph));
        expect(result.value).toBe(5);
        expect(result.details.Edges).toBe(10);
    });

    it('finds no crossings in a grid laid out as a grid', () => {
        const layout = new FRLayout(GraphGen.grid(8, 8));
        layout.initialize();
        expect(metric.evaluate(metricInputFromGraph(layout.snapshot())).value).toBe(0);
    });

    it('is invariant under rotation, scaling, and translation', () => {
        const points: [number, number][] = Array.from({ length: 40 }, () => [Math.random() * 100, Math.random() * 100]);
        const edges: IndexedEdge[] = Array.from({ length: 60 }, () => [
            Math.floor(Math.random() * 40),
            Math.floor(Math.random() * 40),
        ]);
        const angle = 0.7;
        const transformed = points.map(([x, y]): [number, number] => [
            3 * (x * Math.cos(angle) - y * Math.sin(angle)) + 50,
            3 * (x * Math.sin(angle) + y * Math.cos(angle)) - 20,
        ]);
        expect(metric.evaluate(input(transformed, edges)).value).toBe(
            metric.evaluate(input(points, edges)).value
        );
    });

    it('matches an independent brute-force count on random drawings', () => {
        for (let trial = 0; trial < 5; trial++) {
            const n = 60;
            const points: [number, number][] = Array.from({ length: n }, () => [Math.random() * 1000, Math.random() * 1000]);
            const edges: IndexedEdge[] = Array.from({ length: 120 }, () => [
                Math.floor(Math.random() * n),
                Math.floor(Math.random() * n),
            ]);
            const data = input(points, edges);
            expect(metric.evaluate(data).value).toBe(referenceCrossings(data));
        }
    });

    it('reflects live position changes through a FlatGraph-backed input', () => {
        const flat = new FlatGraph(
            new Graph({
                nodes: ['a', 'b', 'c', 'd'].map((id) => Graph.node(id)),
                edges: [Graph.edge('e1', 'a', 'b'), Graph.edge('e2', 'c', 'd')],
            })
        );
        const live = metricInputFromFlatGraph(flat);
        const place = (id: string, x: number, y: number) => {
            flat.nodeMap.get(id)!.r = new Vec2D([x, y]);
        };

        place('a', 0, 0);
        place('b', 10, 10);
        place('c', 0, 10);
        place('d', 10, 0);
        expect(metric.evaluate(live).value).toBe(1);

        place('d', -10, 20);
        expect(metric.evaluate(live).value).toBe(0);
    });

    it('rejects edges that reference missing nodes', () => {
        expect(() => metric.evaluate(input([[0, 0], [1, 1]], [[0, 2]]))).toThrow(RangeError);
    });
});

describe('MetricInput helpers', () => {
    it('indexes edges by node id and skips unknown nodes', () => {
        expect(
            indexEdges(['a', 'b', 'c'], [
                { source: 'a', target: 'c' },
                { source: 'b', target: 'zzz' },
            ])
        ).toEqual([[0, 2]]);
    });

    it('requires positions when converting a Graph', () => {
        const graph = new Graph({ nodes: [Graph.node('a')], edges: [] });
        expect(() => metricInputFromGraph(graph)).toThrow(/no position/);
    });
});
