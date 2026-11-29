import { BaseNodeLayoutMetric, type MetricResult } from '../Core/LayoutMetric';
import type { MetricInput } from '../Core/MetricInput';
import { uniqueEdges } from '../Core/metricUtils';

/**
 * Coefficient of variation of edge lengths: standard deviation / mean.
 *
 * Force-directed layouts aim for uniform edge lengths, so lower is better
 * and 0 means every edge has the same length. Dividing by the mean makes
 * the metric independent of the drawing's scale.
 *
 * Self-loops and parallel edges are ignored. The CV has no fixed upper
 * bound, so `normalized` is null.
 *
 * Per node: the mean relative deviation |length / mean − 1| of the node's
 * edges from the graph's mean edge length. NaN for isolated nodes.
 */
export class EdgeLengthVariationMetric extends BaseNodeLayoutMetric {
    readonly id = 'edge-length-variation';
    readonly name = 'Edge length variation';
    readonly description =
        'Coefficient of variation of edge lengths (std. dev. ÷ mean). 0 means all edges are the same length.';
    readonly better = 'lower' as const;
    readonly complexity = 'O(E)';
    /** One pass over the edges */
    readonly relativeCost = 1;

    protected computeNodes({ nodes, edges }: MetricInput): Float64Array {
        const n = nodes.length;
        const segments = uniqueEdges(n, edges);
        const m = segments.length / 2;
        const lengths = new Float64Array(m);
        let mean = 0;
        for (let e = 0; e < m; e++) {
            const a = nodes[segments[2 * e]].r;
            const b = nodes[segments[2 * e + 1]].r;
            const dx = a.x - b.x;
            const dy = a.y - b.y;
            lengths[e] = Math.sqrt(dx * dx + dy * dy);
            mean += lengths[e] / m;
        }

        const sum = new Float64Array(n);
        const count = new Float64Array(n);
        for (let e = 0; e < m; e++) {
            const deviation = mean > 0 ? Math.abs(lengths[e] / mean - 1) : 0;
            for (const v of [segments[2 * e], segments[2 * e + 1]]) {
                sum[v] += deviation;
                count[v]++;
            }
        }
        return sum.map((s, i) => (count[i] > 0 ? s / count[i] : NaN));
    }

    protected compute({ nodes, edges }: MetricInput): Omit<MetricResult, 'elapsedMs'> {
        const segments = uniqueEdges(nodes.length, edges);
        const m = segments.length / 2;

        if (m === 0) {
            return { value: 0, normalized: null, details: { Edges: 0 } };
        }

        // Welford's algorithm: numerically stable single pass
        let mean = 0;
        let m2 = 0;
        let min = Infinity;
        let max = -Infinity;
        for (let e = 0; e < m; e++) {
            const a = nodes[segments[2 * e]].r;
            const b = nodes[segments[2 * e + 1]].r;
            const dx = a.x - b.x;
            const dy = a.y - b.y;
            const length = Math.sqrt(dx * dx + dy * dy);

            const delta = length - mean;
            mean += delta / (e + 1);
            m2 += delta * (length - mean);
            if (length < min) min = length;
            if (length > max) max = length;
        }

        const std = Math.sqrt(m2 / m);
        // All edges zero-length: lengths are uniform, so treat as no variation
        const cv = mean > 0 ? std / mean : 0;

        return {
            value: cv,
            normalized: null,
            details: {
                'Mean length': mean,
                'Std. deviation': std,
                Shortest: min,
                Longest: max,
                Edges: m,
            },
        };
    }
}
