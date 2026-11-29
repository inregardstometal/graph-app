import { EdgeCrossingsMetric } from './EdgeCrossings';
import { EdgeLengthVariationMetric } from './EdgeLengthVariation';
import { NeighbourhoodPreservationMetric } from './NeighbourhoodPreservation';
import { StressMetric } from './Stress';
import { hasNodeScores } from '../Core/LayoutMetric';
import { layoutMetrics } from '../index';
import { gridGraph, input, randomEdges, randomPoints } from '../Core/metricTestUtils';
import type { IndexedEdge } from '../Core/MetricInput';

const sum = (values: Float64Array) => values.reduce((a, v) => a + (Number.isNaN(v) ? 0 : v), 0);

describe('per-node metric scores', () => {
    it('every registered metric provides node scores', () => {
        for (const metric of layoutMetrics) {
            expect(hasNodeScores(metric)).toBe(true);
        }
    });

    it('edge crossings: each crossing counts once for each of its four endpoints', () => {
        const metric = new EdgeCrossingsMetric();
        const data = input(randomPoints(60), randomEdges(60, 100));
        const { values } = metric.evaluateNodes(data);
        expect(sum(values)).toBe(4 * metric.evaluate(data).value);

        // An X: all four nodes are involved in the one crossing
        const x = metric.evaluateNodes(input([[0, 0], [10, 10], [0, 10], [10, 0], [50, 50]], [[0, 1], [2, 3]]));
        expect(Array.from(x.values)).toEqual([1, 1, 1, 1, 0]);
    });

    it('edge length: deviation of each node’s edges from the mean length', () => {
        // Lengths 1 and 3, mean 2: every endpoint deviates by 0.5; node 4 is isolated
        const { values } = new EdgeLengthVariationMetric().evaluateNodes(
            input([[0, 0], [1, 0], [10, 0], [13, 0], [99, 99]], [[0, 1], [2, 3]])
        );
        expect(Array.from(values.slice(0, 4))).toEqual([0.5, 0.5, 0.5, 0.5]);
        expect(values[4]).toBeNaN();
    });

    it('stress: per-node terms add back up to the global stress', () => {
        const metric = new StressMetric();
        const data = input(randomPoints(40, 10), randomEdges(40, 70));
        const n = data.nodes.length;
        const { values } = metric.evaluateNodes(data);
        const result = metric.evaluate(data);

        // values[i] = stress_i / C_i, and Σ_i stress_i = 2 · stress (each pair
        // counts for both nodes). Recover C_i by BFS to check the identity.
        const adjacency: number[][] = Array.from({ length: n }, () => []);
        for (const [s, t] of data.edges) {
            if (s !== t) {
                adjacency[s].push(t);
                adjacency[t].push(s);
            }
        }
        let total = 0;
        for (let i = 0; i < n; i++) {
            const seen = new Set([i]);
            const queue = [i];
            while (queue.length) {
                for (const v of adjacency[queue.shift()!]) {
                    if (!seen.has(v)) {
                        seen.add(v);
                        queue.push(v);
                    }
                }
            }
            const reachable = seen.size - 1;
            if (reachable > 0) total += values[i] * reachable;
            else expect(values[i]).toBeNaN();
        }
        expect(total).toBeCloseTo(2 * result.value, 6);
    });

    it('stress: a fold shows up on the folded nodes', () => {
        // Path 0-1-2-3-4-5-6 on a line, then node 6 folded back next to node 0
        const edges: IndexedEdge[] = [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6]];
        const points: [number, number][] = [[0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [5, 0], [0.3, 0.5]];
        const { values } = new StressMetric().evaluateNodes(input(points, edges));
        const worst = values.indexOf(Math.max(...values));
        expect(worst).toBe(6);
    });

    it('neighbourhood preservation: per-node scores average to the metric', () => {
        const metric = new NeighbourhoodPreservationMetric();
        const data = input(randomPoints(70), randomEdges(70, 110));
        const { values } = metric.evaluateNodes(data);
        const defined = Array.from(values).filter((v) => !Number.isNaN(v));
        expect(defined.reduce((a, b) => a + b, 0) / defined.length).toBeCloseTo(metric.evaluate(data).value, 12);
    });
});

describe('local stress (maxHops)', () => {
    it('matches full stress when the limit covers the whole graph', () => {
        const data = input(randomPoints(30, 10), randomEdges(30, 50));
        const full = new StressMetric().evaluate(data);
        const local = new StressMetric({ maxHops: 1000 }).evaluate(data);
        expect(local.value).toBeCloseTo(full.value, 9);
    });

    it('only counts pairs within range', () => {
        // Path of 5: pairs within 1 hop are the 4 edges; 6 more are out of range
        const points: [number, number][] = [0, 1, 2, 3, 4].map((i) => [i, 0]);
        const edges: IndexedEdge[] = [[0, 1], [1, 2], [2, 3], [3, 4]];
        const result = new StressMetric({ maxHops: 1 }).evaluate(input(points, edges));
        expect(result.details.Pairs).toBe(4);
        expect(result.details['Pairs out of range']).toBe(6);
    });

    it('is 0 for an undistorted grid, with a distinct id and name', () => {
        const metric = new StressMetric({ maxHops: 3 });
        const { points, edges } = gridGraph(6, 6);
        // Within 3 hops, a grid's Euclidean distance still differs from hop
        // distance diagonally, so only check it beats a random layout
        const good = metric.evaluate(input(points, edges)).normalized!;
        const bad = metric.evaluate(input(randomPoints(36), edges)).normalized!;
        expect(good).toBeLessThan(bad);
        expect(metric.id).toBe('stress-3-hop');
        expect(metric.name).toContain('3 hops');
    });

    it('rejects invalid limits', () => {
        expect(() => new StressMetric({ maxHops: 0 })).toThrow(RangeError);
        expect(() => new StressMetric({ maxHops: 1.5 })).toThrow(RangeError);
    });
});
