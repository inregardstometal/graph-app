import type { MetricInput } from './MetricInput';

/**
 * Edge endpoints as a flat [a0, b0, a1, b1, ...] array, with self-loops and
 * parallel edges (same endpoints, either direction) removed. Each pair is
 * stored as [lower index, higher index].
 */
export function uniqueEdges(nodeCount: number, edges: MetricInput['edges']): Int32Array {
    const seen = new Set<number>();
    const out: number[] = [];
    for (const [s, t] of edges) {
        if (s === t) continue;
        const lo = Math.min(s, t);
        const hi = Math.max(s, t);
        const key = lo * nodeCount + hi;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(lo, hi);
    }
    return Int32Array.from(out);
}

/**
 * Undirected adjacency lists without self-loops or repeated neighbors
 */
export function adjacencyLists(nodeCount: number, edges: MetricInput['edges']): Int32Array[] {
    const segments = uniqueEdges(nodeCount, edges);
    const lists: number[][] = Array.from({ length: nodeCount }, () => []);
    for (let e = 0; e < segments.length; e += 2) {
        lists[segments[e]].push(segments[e + 1]);
        lists[segments[e + 1]].push(segments[e]);
    }
    return lists.map((list) => Int32Array.from(list));
}

/**
 * The k-th smallest value (0-based) of `values[0..length)`, by quickselect.
 * Average O(length). Reorders `values` in place.
 */
export function kthSmallest(values: Float64Array, k: number, length = values.length): number {
    if (k < 0 || k >= length) {
        throw new RangeError(`k must be in 0..${length - 1}`);
    }
    let lo = 0;
    let hi = length - 1;
    while (lo < hi) {
        // Median-of-three pivot guards against sorted input
        const mid = (lo + hi) >>> 1;
        const a = values[lo], b = values[mid], c = values[hi];
        const pivot = a < b ? (b < c ? b : a < c ? c : a) : a < c ? a : b < c ? c : b;

        // Hoare partition
        let i = lo;
        let j = hi;
        while (i <= j) {
            while (values[i] < pivot) i++;
            while (values[j] > pivot) j--;
            if (i <= j) {
                const tmp = values[i];
                values[i] = values[j];
                values[j] = tmp;
                i++;
                j--;
            }
        }
        if (k <= j) hi = j;
        else if (k >= i) lo = i;
        else return values[k];
    }
    return values[k];
}
