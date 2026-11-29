import { NeighbourhoodPreservationMetric } from './NeighbourhoodPreservation';
import type { IndexedEdge, MetricInput } from '../Core/MetricInput';
import { gridGraph, input, randomEdges, randomPoints, transform } from '../Core/metricTestUtils';

const metric = new NeighbourhoodPreservationMetric();

/**
 * Independent reference: sort every node's distances, applying the same fair
 * tie-splitting rule at the k-th distance.
 */
function referencePreservation({ nodes, edges }: MetricInput): number {
    const n = nodes.length;
    const neighbors = Array.from({ length: n }, () => new Set<number>());
    for (const [s, t] of edges) {
        if (s !== t) {
            neighbors[s].add(t);
            neighbors[t].add(s);
        }
    }
    let total = 0;
    let measured = 0;
    for (let i = 0; i < n; i++) {
        const k = neighbors[i].size;
        if (k === 0) continue;
        const others: { j: number; d: number }[] = [];
        for (let j = 0; j < n; j++) {
            if (j !== i) others.push({ j, d: Math.hypot(nodes[i].r.x - nodes[j].r.x, nodes[i].r.y - nodes[j].r.y) });
        }
        others.sort((a, b) => a.d - b.d);
        const radius = others[k - 1].d;
        const inside = others.filter((o) => o.d < radius);
        const boundary = others.filter((o) => o.d === radius);
        const hits =
            inside.filter((o) => neighbors[i].has(o.j)).length +
            ((k - inside.length) * boundary.filter((o) => neighbors[i].has(o.j)).length) / boundary.length;
        total += hits / k;
        measured++;
    }
    return total / measured;
}

describe('NeighbourhoodPreservationMetric', () => {
    it('is 1 for a grid drawn as a grid', () => {
        const { points, edges } = gridGraph(7, 5);
        const result = metric.evaluate(input(points, edges));
        expect(result.value).toBeCloseTo(1, 12);
        expect(result.normalized).toBeCloseTo(1, 12);
        expect(result.details['Perfect nodes']).toBe(35);
    });

    it('scores a star whose leaves sit closer to each other than to the hub', () => {
        // 12 leaves on a unit circle: neighbouring leaves are 2·sin(π/12) ≈ 0.52
        // apart, so each leaf's nearest node is another leaf (score 0). The hub's
        // 12 nearest nodes are exactly its 12 neighbours (score 1).
        const leaves = 12;
        const points: [number, number][] = [[0, 0]];
        const edges: IndexedEdge[] = [];
        for (let i = 0; i < leaves; i++) {
            const a = (2 * Math.PI * i) / leaves;
            points.push([Math.cos(a), Math.sin(a)]);
            edges.push([0, i + 1]);
        }
        expect(metric.evaluate(input(points, edges)).value).toBeCloseTo(1 / 13, 12);
    });

    it('splits ties at the k-th distance fairly', () => {
        // Node 0 has one neighbour (1). Nodes 1 and 2 are both at distance 1.
        // The single slot is shared: node 0 scores 1/2. Nodes 1 and 2 are
        // too far from anything else to matter here; 1's nearest is 0 (its
        // neighbour), and 2 is isolated so it isn't measured.
        const result = metric.evaluate(input([[0, 0], [1, 0], [-1, 0]], [[0, 1]]));
        expect(result.value).toBeCloseTo((0.5 + 1) / 2, 12);
        expect(result.details['Nodes measured']).toBe(2);
    });

    it('matches a sort-based reference on random drawings', () => {
        for (let trial = 0; trial < 5; trial++) {
            const data = input(randomPoints(70), randomEdges(70, 120));
            expect(metric.evaluate(data).value).toBeCloseTo(referencePreservation(data), 12);
        }
    });

    it('matches the reference with many ties (integer grid positions)', () => {
        const points = randomPoints(60, 6).map(([x, y]): [number, number] => [Math.floor(x), Math.floor(y)]);
        const data = input(points, randomEdges(60, 90));
        expect(metric.evaluate(data).value).toBeCloseTo(referencePreservation(data), 12);
    });

    it('is invariant under scaling, rotation, and translation', () => {
        const points = randomPoints(50);
        const edges = randomEdges(50, 80);
        const moved = transform(points, { scale: 3, angle: 0.4, dx: 10, dy: 10 });
        expect(metric.evaluate(input(moved, edges)).value).toBeCloseTo(
            metric.evaluate(input(points, edges)).value,
            9
        );
    });

    it('reports the random baseline', () => {
        // Complete graph: every other node is a neighbour, so baseline = 1
        const points = randomPoints(6);
        const edges: IndexedEdge[] = [];
        for (let i = 0; i < 6; i++) for (let j = i + 1; j < 6; j++) edges.push([i, j]);
        const result = metric.evaluate(input(points, edges));
        expect(result.details['Random baseline']).toBeCloseTo(1);
        expect(result.value).toBeCloseTo(1);
    });

    it('skips isolated nodes and handles edgeless graphs', () => {
        const result = metric.evaluate(input([[0, 0], [1, 1]], []));
        expect(result.value).toBe(0);
        expect(result.normalized).toBeNull();
        expect(result.details['Nodes measured']).toBe(0);
    });
});
