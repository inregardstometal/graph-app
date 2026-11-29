import { BaseLayoutMetric, type MetricResult } from './LayoutMetric';
import type { MetricInput } from './MetricInput';
import { uniqueEdges } from './metricUtils';

/**
 * Coefficient of variation of edge lengths: standard deviation / mean.
 *
 * Force-directed layouts aim for uniform edge lengths, so lower is better
 * and 0 means every edge has the same length. Dividing by the mean makes
 * the metric independent of the drawing's scale.
 *
 * Self-loops and parallel edges are ignored. The CV has no fixed upper
 * bound, so `normalized` is null.
 */
export class EdgeLengthVariationMetric extends BaseLayoutMetric {
    readonly id = 'edge-length-variation';
    readonly name = 'Edge length variation';
    readonly description =
        'Coefficient of variation of edge lengths (std. dev. ÷ mean). 0 means all edges are the same length.';
    readonly better = 'lower' as const;
    readonly complexity = 'O(E)';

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
