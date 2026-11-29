import { StressMetric } from './Stress';
import type { IndexedEdge, MetricInput } from '../Core/MetricInput';
import { gridGraph, input, randomEdges, randomPoints, transform } from '../Core/metricTestUtils';

const metric = new StressMetric();

/**
 * Independent reference: Floyd–Warshall distances, then minimize stress over
 * the scale factor numerically by golden-section search.
 */
function referenceStress({ nodes, edges }: MetricInput): number {
    const n = nodes.length;
    const d = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 0 : Infinity)));
    for (const [s, t] of edges) {
        if (s !== t) d[s][t] = d[t][s] = 1;
    }
    for (let k = 0; k < n; k++)
        for (let i = 0; i < n; i++)
            for (let j = 0; j < n; j++)
                if (d[i][k] + d[k][j] < d[i][j]) d[i][j] = d[i][k] + d[k][j];

    const pairs: [number, number][] = [];
    for (let i = 0; i < n; i++)
        for (let j = i + 1; j < n; j++)
            if (Number.isFinite(d[i][j])) {
                const D = Math.hypot(nodes[i].r.x - nodes[j].r.x, nodes[i].r.y - nodes[j].r.y);
                pairs.push([D, d[i][j]]);
            }
    const stressAt = (s: number) => pairs.reduce((sum, [D, dist]) => sum + (s * D - dist) ** 2 / dist ** 2, 0);

    let lo = 0;
    let hi = 10;
    const phi = (Math.sqrt(5) - 1) / 2;
    for (let it = 0; it < 200; it++) {
        const a = hi - phi * (hi - lo);
        const b = lo + phi * (hi - lo);
        if (stressAt(a) < stressAt(b)) hi = b;
        else lo = a;
    }
    return stressAt((lo + hi) / 2);
}

describe('StressMetric', () => {
    it('is 0 for a path drawn on a line with even spacing, at any scale', () => {
        const edges: IndexedEdge[] = [[0, 1], [1, 2], [2, 3], [3, 4]];
        for (const spacing of [1, 50]) {
            const points: [number, number][] = [0, 1, 2, 3, 4].map((i) => [i * spacing, 0]);
            const result = metric.evaluate(input(points, edges));
            expect(result.value).toBeCloseTo(0, 9);
            expect(result.details['Pixels per hop']).toBeCloseTo(spacing);
            expect(result.details['Graph diameter']).toBe(4);
        }
    });

    it('matches a hand-computed value for a unit square', () => {
        // 4-cycle: 4 adjacent pairs (d=1, D=1), 2 diagonals (d=2, D=√2).
        // A = 4 + √2, B = 5, C = 6, stress = 6 − (4 + √2)² / 5
        const result = metric.evaluate(input([[0, 0], [1, 0], [1, 1], [0, 1]], [[0, 1], [1, 2], [2, 3], [3, 0]]));
        const expected = 6 - (4 + Math.SQRT2) ** 2 / 5;
        expect(result.value).toBeCloseTo(expected, 12);
        expect(result.normalized).toBeCloseTo(expected / 6, 12);
        expect(result.details.Pairs).toBe(6);
    });

    it('matches a numerically optimized reference on random drawings', () => {
        for (let trial = 0; trial < 4; trial++) {
            const data = input(randomPoints(25, 10), randomEdges(25, 40));
            expect(metric.evaluate(data).value).toBeCloseTo(referenceStress(data), 6);
        }
    });

    it('is invariant under scaling, rotation, and translation', () => {
        const points = randomPoints(40);
        const edges = randomEdges(40, 70);
        const moved = transform(points, { scale: 0.05, angle: 2.3, dx: 90, dy: -400 });
        expect(metric.evaluate(input(moved, edges)).normalized).toBeCloseTo(
            metric.evaluate(input(points, edges)).normalized!,
            9
        );
    });

    it('scores a grid drawn as a grid far better than random positions', () => {
        const { points, edges } = gridGraph(8, 8);
        const good = metric.evaluate(input(points, edges)).normalized!;
        const random = metric.evaluate(input(randomPoints(64), edges)).normalized!;
        expect(good).toBeLessThan(0.1);
        expect(random).toBeGreaterThan(good * 3);
        expect(random).toBeLessThanOrEqual(1);
    });

    it('skips and counts pairs in different components', () => {
        // Two separate edges: 2 connected pairs, 4 disconnected
        const result = metric.evaluate(input([[0, 0], [1, 0], [5, 5], [6, 5]], [[0, 1], [2, 3]]));
        expect(result.details.Pairs).toBe(2);
        expect(result.details['Disconnected pairs']).toBe(4);
        expect(result.value).toBeCloseTo(0, 12);
    });

    it('handles coincident nodes and edgeless graphs', () => {
        const coincident = metric.evaluate(input([[1, 1], [1, 1], [1, 1]], [[0, 1], [1, 2]]));
        expect(coincident.normalized).toBe(1);

        const edgeless = metric.evaluate(input([[0, 0], [1, 1]], []));
        expect(edgeless.value).toBe(0);
        expect(edgeless.normalized).toBeNull();
    });
});
