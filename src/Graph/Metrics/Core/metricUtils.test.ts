import { adjacencyLists, kthSmallest, uniqueEdges } from './metricUtils';

describe('metricUtils', () => {
    it('removes self-loops and parallel edges in either direction', () => {
        expect(Array.from(uniqueEdges(4, [[0, 1], [1, 0], [2, 2], [3, 1], [1, 3]]))).toEqual([0, 1, 1, 3]);
    });

    it('builds undirected adjacency lists without repeats', () => {
        const lists = adjacencyLists(4, [[0, 1], [1, 0], [1, 2], [2, 2]]);
        expect(lists.map((l) => Array.from(l).sort())).toEqual([[1], [0, 2], [1], []]);
    });

    it('kthSmallest agrees with sorting, including duplicates', () => {
        for (let trial = 0; trial < 50; trial++) {
            const n = 1 + Math.floor(Math.random() * 200);
            // Few distinct values to exercise ties
            const values = Float64Array.from({ length: n }, () => Math.floor(Math.random() * 20));
            const sorted = Array.from(values).sort((a, b) => a - b);
            const k = Math.floor(Math.random() * n);
            expect(kthSmallest(values.slice(), k)).toBe(sorted[k]);
        }
    });

    it('kthSmallest handles sorted input and respects length', () => {
        const values = Float64Array.from({ length: 100 }, (_, i) => i);
        expect(kthSmallest(values.slice(), 37)).toBe(37);
        expect(kthSmallest(Float64Array.from([5, 1, 9, -100]), 0, 3)).toBe(1);
        expect(() => kthSmallest(values, 100)).toThrow(RangeError);
    });
});
