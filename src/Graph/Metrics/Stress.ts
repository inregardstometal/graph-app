import { BaseLayoutMetric, type MetricResult } from './LayoutMetric';
import type { MetricInput } from './MetricInput';
import { adjacencyLists } from './metricUtils';

/**
 * Layout stress: how well on-screen distances reflect graph distances.
 *
 *     stress = Σ_{i<j} w_ij (s·‖x_i − x_j‖ − d_ij)²,   w_ij = d_ij⁻²
 *
 * where d_ij is the shortest-path distance in hops. Layout distances are in
 * pixels and graph distances in hops, so the layout is first rescaled by the
 * factor s that minimizes stress. That makes the metric independent of the
 * drawing's scale. With
 *
 *     A = Σ w·D·d,  B = Σ w·D²,  C = Σ w·d² (= number of pairs)
 *
 * stress(s) = s²B − 2sA + C, minimized at s = A/B, giving C − A²/B. This only
 * needs running sums, so nothing larger than one BFS distance array is stored.
 *
 * `normalized` divides by C. That lies in [0, 1]: s = 0 already gives C.
 * Pairs in different connected components have no graph distance and are
 * skipped (counted in the details).
 */
export class StressMetric extends BaseLayoutMetric {
    readonly id = 'stress';
    readonly name = 'Stress';
    readonly description =
        'How far on-screen distances are from graph-theoretic (hop) distances, after optimal rescaling. 0 is a perfect match.';
    readonly better = 'lower' as const;
    readonly complexity = 'O(N·(N+E))';

    protected compute({ nodes, edges }: MetricInput): Omit<MetricResult, 'elapsedMs'> {
        const n = nodes.length;
        const adjacency = adjacencyLists(n, edges);

        const x = new Float64Array(n);
        const y = new Float64Array(n);
        nodes.forEach((node, i) => {
            x[i] = node.r.x;
            y[i] = node.r.y;
        });

        const dist = new Int32Array(n);
        const queue = new Int32Array(n);

        let A = 0;
        let B = 0;
        let pairs = 0;
        let disconnected = 0;
        let diameter = 0;

        for (let source = 0; source < n; source++) {
            // BFS from source
            dist.fill(-1);
            dist[source] = 0;
            let head = 0;
            let tail = 0;
            queue[tail++] = source;
            while (head < tail) {
                const u = queue[head++];
                const neighbors = adjacency[u];
                for (let k = 0; k < neighbors.length; k++) {
                    const v = neighbors[k];
                    if (dist[v] < 0) {
                        dist[v] = dist[u] + 1;
                        queue[tail++] = v;
                    }
                }
            }

            // Each unordered pair once: only targets after the source
            for (let target = source + 1; target < n; target++) {
                const d = dist[target];
                if (d < 0) {
                    disconnected++;
                    continue;
                }
                const dx = x[source] - x[target];
                const dy = y[source] - y[target];
                // sqrt is much faster than Math.hypot in the hot loop
                const D = Math.sqrt(dx * dx + dy * dy);
                A += D / d;
                B += (D * D) / (d * d);
                pairs++;
                if (d > diameter) diameter = d;
            }
        }

        if (pairs === 0) {
            return {
                value: 0,
                normalized: null,
                details: { Pairs: 0, 'Disconnected pairs': disconnected },
            };
        }

        const C = pairs;
        // B = 0 means every connected pair is coincident: no scale helps
        const scale = B > 0 ? A / B : 0;
        // Clamp tiny negative values from floating-point cancellation
        const stress = Math.max(0, B > 0 ? C - (A * A) / B : C);

        return {
            value: stress,
            normalized: stress / C,
            details: {
                Pairs: pairs,
                'Disconnected pairs': disconnected,
                'Graph diameter': diameter,
                'Pixels per hop': scale > 0 ? 1 / scale : 0,
            },
        };
    }
}
