import { BaseNodeLayoutMetric, type MetricResult } from '../Core/LayoutMetric';
import type { MetricInput } from '../Core/MetricInput';
import { adjacencyLists } from '../Core/metricUtils';

export interface StressOptions {
    /**
     * Only count pairs at most this many hops apart, and stop each BFS there.
     * Local stress is much cheaper on large graphs and focuses on local
     * distortions such as folds. Omit for full stress.
     */
    maxHops?: number;
}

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
 * Pairs in different connected components (or beyond `maxHops`) have no
 * graph distance and are skipped (counted in the details).
 *
 * Per node: the same decomposition per node, s²·B_i − 2s·A_i + C_i, using the
 * global scale s, divided by C_i. Every pair contributes to both its nodes.
 */
export class StressMetric extends BaseNodeLayoutMetric {
    readonly id: string;
    readonly name: string;
    readonly description: string;
    readonly better = 'lower' as const;
    readonly complexity: string;
    /** A BFS from every node, ~150 ms at 3000 nodes */
    readonly relativeCost = 10;

    private readonly maxHops: number;

    constructor({ maxHops }: StressOptions = {}) {
        super();
        if (maxHops !== undefined && !(maxHops >= 1 && Number.isInteger(maxHops))) {
            throw new RangeError('maxHops must be a positive integer');
        }
        this.maxHops = maxHops ?? Infinity;

        const local = maxHops !== undefined;
        this.id = local ? `stress-${maxHops}-hop` : 'stress';
        this.name = local ? `Local stress (≤${maxHops} hops)` : 'Stress';
        this.description = local
            ? `Stress counting only pairs at most ${maxHops} hops apart: how distorted each neighbourhood is.`
            : 'How far on-screen distances are from graph-theoretic (hop) distances, after optimal rescaling. 0 is a perfect match.';
        this.complexity = local ? 'O(N·ball)' : 'O(N·(N+E))';
    }

    protected compute(input: MetricInput): Omit<MetricResult, 'elapsedMs'> {
        const { A, B, pairs, skipped, diameter } = this.accumulate(input, null);

        if (pairs === 0) {
            return {
                value: 0,
                normalized: null,
                details: { Pairs: 0, [this.skippedLabel]: skipped },
            };
        }

        const C = pairs;
        // B = 0 means every counted pair is coincident: no scale helps
        const scale = B > 0 ? A / B : 0;
        // Clamp tiny negative values from floating-point cancellation
        const stress = Math.max(0, B > 0 ? C - (A * A) / B : C);

        return {
            value: stress,
            normalized: stress / C,
            details: {
                Pairs: pairs,
                [this.skippedLabel]: skipped,
                [Number.isFinite(this.maxHops) ? 'Max distance' : 'Graph diameter']: diameter,
                'Pixels per hop': scale > 0 ? 1 / scale : 0,
            },
        };
    }

    protected computeNodes(input: MetricInput): Float64Array {
        const n = input.nodes.length;
        const perNode = { A: new Float64Array(n), B: new Float64Array(n), C: new Float64Array(n) };
        const { A, B } = this.accumulate(input, perNode);
        const s = B > 0 ? A / B : 0;

        const values = new Float64Array(n);
        for (let i = 0; i < n; i++) {
            const Ci = perNode.C[i];
            values[i] = Ci > 0 ? Math.max(0, s * s * perNode.B[i] - 2 * s * perNode.A[i] + Ci) / Ci : NaN;
        }
        return values;
    }

    private get skippedLabel() {
        return Number.isFinite(this.maxHops) ? 'Pairs out of range' : 'Disconnected pairs';
    }

    /**
     * One BFS per node, accumulating the global sums and optionally the
     * per-node ones
     */
    private accumulate(
        { nodes, edges }: MetricInput,
        perNode: { A: Float64Array; B: Float64Array; C: Float64Array } | null
    ) {
        const n = nodes.length;
        const adjacency = adjacencyLists(n, edges);
        const maxHops = this.maxHops;

        const x = new Float64Array(n);
        const y = new Float64Array(n);
        nodes.forEach((node, i) => {
            x[i] = node.r.x;
            y[i] = node.r.y;
        });

        const dist = new Int32Array(n).fill(-1);
        const queue = new Int32Array(n);

        let A = 0;
        let B = 0;
        let pairs = 0;
        let reached = 0;
        let diameter = 0;

        for (let source = 0; source < n; source++) {
            // BFS from source, stopping at maxHops
            dist[source] = 0;
            let head = 0;
            let tail = 0;
            queue[tail++] = source;
            while (head < tail) {
                const u = queue[head++];
                if (dist[u] >= maxHops) continue;
                const neighbors = adjacency[u];
                for (let k = 0; k < neighbors.length; k++) {
                    const v = neighbors[k];
                    if (dist[v] < 0) {
                        dist[v] = dist[u] + 1;
                        queue[tail++] = v;
                    }
                }
            }

            // Visit only reached nodes. Each unordered pair once: target > source.
            for (let q = 1; q < tail; q++) {
                const target = queue[q];
                if (target < source) continue;
                const d = dist[target];
                const dx = x[source] - x[target];
                const dy = y[source] - y[target];
                // sqrt is much faster than Math.hypot in the hot loop
                const D = Math.sqrt(dx * dx + dy * dy);
                const a = D / d;
                const b = (D * D) / (d * d);
                A += a;
                B += b;
                pairs++;
                if (d > diameter) diameter = d;
                if (perNode) {
                    perNode.A[source] += a;
                    perNode.A[target] += a;
                    perNode.B[source] += b;
                    perNode.B[target] += b;
                    perNode.C[source]++;
                    perNode.C[target]++;
                }
            }
            reached += tail - 1;

            // Reset only what this BFS touched, keeping each source O(ball)
            for (let q = 0; q < tail; q++) dist[queue[q]] = -1;
        }

        // `reached` counts ordered pairs; the rest of the n(n−1) ordered pairs
        // were out of range
        const skipped = (n * (n - 1) - reached) / 2;
        return { A, B, pairs, skipped, diameter };
    }
}
