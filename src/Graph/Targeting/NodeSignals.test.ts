import { kickPriority, percentileRanks, smoothOverGraph } from './NodeSignals';
import { input } from '../Metrics/Core/metricTestUtils';
import type { IndexedEdge } from '../Metrics/Core/MetricInput';

describe('percentileRanks', () => {
    it('maps the smallest to 0 and the largest to 1', () => {
        expect(Array.from(percentileRanks([30, 10, 20]))).toEqual([1, 0, 0.5]);
    });

    it('gives ties their average rank and keeps NaN', () => {
        const ranks = percentileRanks([5, NaN, 1, 5, 9]);
        // Defined: 1, 5, 5, 9 at positions 0..3 → 5s share (1 + 2) / 2 / 3 = 0.5
        expect(ranks[2]).toBe(0);
        expect(ranks[0]).toBe(0.5);
        expect(ranks[3]).toBe(0.5);
        expect(ranks[4]).toBe(1);
        expect(ranks[1]).toBeNaN();
    });

    it('handles a single value and empty input', () => {
        expect(Array.from(percentileRanks([42]))).toEqual([0.5]);
        expect(percentileRanks([]).length).toBe(0);
    });

    it('can rank ties at the low or high end of their group', () => {
        expect(Array.from(percentileRanks([0, 0, 0, 3], 'min'))).toEqual([0, 0, 0, 1]);
        expect(Array.from(percentileRanks([1, 1, 1, 0], 'max'))).toEqual([1, 1, 1, 0]);
    });

    it('is unaffected by scale and outliers', () => {
        expect(Array.from(percentileRanks([1, 2, 3, 1e9]))).toEqual(Array.from(percentileRanks([1, 2, 3, 4])));
    });
});

describe('smoothOverGraph', () => {
    // Path 0-1-2
    const adjacency = [[1], [0, 2], [1]];

    it('blends each value with its neighbours’ mean', () => {
        const once = smoothOverGraph([1, 0, 0], adjacency, 0.5, 1);
        expect(Array.from(once)).toEqual([0.5, 0.25, 0]);
    });

    it('does nothing with zero rounds or zero strength, and ignores NaN neighbours', () => {
        expect(Array.from(smoothOverGraph([1, 2, 3], adjacency, 0.5, 0))).toEqual([1, 2, 3]);
        expect(Array.from(smoothOverGraph([1, 2, 3], adjacency, 0, 3))).toEqual([1, 2, 3]);
        const withNaN = smoothOverGraph([1, NaN, 3], adjacency, 0.5, 1);
        expect(withNaN[0]).toBe(1);
        expect(withNaN[1]).toBeNaN();
    });
});

describe('kickPriority', () => {
    // Two triangles joined by an edge: 0-1-2 and 3-4-5
    const edges: IndexedEdge[] = [[0, 1], [1, 2], [2, 0], [3, 4], [4, 5], [5, 3], [2, 3]];
    const data = input(Array.from({ length: 6 }, (_, i) => [i, 0]), edges);

    it('ranks settled, high-cost nodes highest', () => {
        const priority = kickPriority(data, {
            motion: [0, 0, 0, 5, 5, 5], // left settled, right still moving
            cost: [9, 9, 9, 9, 9, 1], // node 5 is fine, others are poor
            costBetter: 'lower',
            rounds: 0,
        });
        // Settled and poor beats moving and poor
        expect(priority[0]).toBeGreaterThan(priority[3]);
        // Good cost means no priority, even when settled
        expect(priority[5]).toBe(0);
    });

    it('treats a large group of zero-cost nodes as not bad at all', () => {
        const priority = kickPriority(data, {
            motion: [0, 0, 0, 0, 0, 0],
            cost: [0, 0, 0, 0, 0, 4],
            costBetter: 'lower',
            rounds: 0,
        });
        expect(Array.from(priority.slice(0, 5))).toEqual([0, 0, 0, 0, 0]);
        expect(priority[5]).toBe(1);
    });

    it('inverts costs where higher is better', () => {
        const priority = kickPriority(data, {
            motion: [0, 0, 0, 0, 0, 0],
            cost: [1, 1, 1, 0, 0, 0], // e.g. preservation: right side is worse
            costBetter: 'higher',
            rounds: 0,
        });
        expect(priority[4]).toBeGreaterThan(priority[0]);
    });

    it('smoothing spreads priority to neighbours, and NaN costs count as fine', () => {
        const sharp = kickPriority(data, { motion: [0, 1, 1, 1, 1, 1], cost: [5, 0, 0, 0, 0, NaN], costBetter: 'lower', rounds: 0 });
        const smooth = kickPriority(data, { motion: [0, 1, 1, 1, 1, 1], cost: [5, 0, 0, 0, 0, NaN], costBetter: 'lower', rounds: 2 });
        expect(sharp[1]).toBe(0);
        expect(smooth[1]).toBeGreaterThan(0);
        expect(sharp[5]).toBe(0);
    });

    it('requires one value per node', () => {
        expect(() => kickPriority(data, { motion: [0], cost: [0], costBetter: 'lower' })).toThrow(RangeError);
    });
});
