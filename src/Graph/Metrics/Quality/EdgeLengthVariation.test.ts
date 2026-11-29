import { EdgeLengthVariationMetric } from './EdgeLengthVariation';
import { gridGraph, input, randomEdges, randomPoints, transform } from '../Core/metricTestUtils';

const metric = new EdgeLengthVariationMetric();

describe('EdgeLengthVariationMetric', () => {
    it('is 0 when every edge has the same length', () => {
        const { points, edges } = gridGraph(6, 6, 40);
        const result = metric.evaluate(input(points, edges));
        expect(result.value).toBeCloseTo(0, 12);
        expect(result.details['Mean length']).toBeCloseTo(40);
    });

    it('computes std / mean', () => {
        // Lengths 1 and 3: mean 2, population std 1
        const result = metric.evaluate(input([[0, 0], [1, 0], [10, 0], [13, 0]], [[0, 1], [2, 3]]));
        expect(result.value).toBeCloseTo(0.5);
        expect(result.details.Shortest).toBeCloseTo(1);
        expect(result.details.Longest).toBeCloseTo(3);
        expect(result.normalized).toBeNull();
    });

    it('ignores parallel edges and self-loops', () => {
        const result = metric.evaluate(
            input([[0, 0], [1, 0], [10, 0], [13, 0]], [[0, 1], [1, 0], [0, 1], [2, 3], [2, 2]])
        );
        expect(result.value).toBeCloseTo(0.5);
        expect(result.details.Edges).toBe(2);
    });

    it('is invariant under scaling, rotation, and translation', () => {
        const points = randomPoints(50);
        const edges = randomEdges(50, 80);
        const moved = transform(points, { scale: 7, angle: 1.1, dx: -300, dy: 50 });
        expect(metric.evaluate(input(moved, edges)).value).toBeCloseTo(
            metric.evaluate(input(points, edges)).value,
            9
        );
    });

    it('matches a two-pass reference', () => {
        const points = randomPoints(80);
        const edges = randomEdges(80, 150).filter(([s, t]) => s !== t);
        const seen = new Set<string>();
        const lengths: number[] = [];
        for (const [s, t] of edges) {
            const key = `${Math.min(s, t)}-${Math.max(s, t)}`;
            if (seen.has(key)) continue;
            seen.add(key);
            lengths.push(Math.hypot(points[s][0] - points[t][0], points[s][1] - points[t][1]));
        }
        const mean = lengths.reduce((a, b) => a + b, 0) / lengths.length;
        const std = Math.sqrt(lengths.reduce((a, l) => a + (l - mean) ** 2, 0) / lengths.length);
        expect(metric.evaluate(input(points, edges)).value).toBeCloseTo(std / mean, 9);
    });

    it('handles graphs with no edges and all-coincident nodes', () => {
        expect(metric.evaluate(input([[0, 0], [1, 1]], [])).value).toBe(0);
        expect(metric.evaluate(input([[5, 5], [5, 5], [5, 5]], [[0, 1], [1, 2]])).value).toBe(0);
    });
});
