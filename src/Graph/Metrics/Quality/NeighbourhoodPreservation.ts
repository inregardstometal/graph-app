import { BaseNodeLayoutMetric, type MetricResult } from '../Core/LayoutMetric';
import type { MetricInput } from '../Core/MetricInput';
import { adjacencyLists, kthSmallest } from '../Core/metricUtils';

/**
 * Neighbourhood preservation: does the layout put each node next to its
 * graph neighbours?
 *
 * For each node with k ≥ 1 neighbours, take the k nodes nearest to it on
 * screen and measure what fraction of them are graph neighbours. The metric is
 * the mean over all such nodes, in [0, 1]. Higher is better, and 1 means every
 * node's nearest nodes are exactly its neighbours.
 *
 * Ties at the k-th nearest distance are split fairly: if t nodes tie for the
 * remaining s slots and n_t of them are neighbours, they contribute s·n_t/t.
 * The result is then independent of node order.
 *
 * Each node uses an O(N) quickselect rather than a sort, so O(N²) overall.
 * Isolated nodes are skipped. For context, `Random baseline` is the expected
 * score for uniformly random positions: the mean of k / (N − 1).
 */
export class NeighbourhoodPreservationMetric extends BaseNodeLayoutMetric {
    readonly id = 'neighbourhood-preservation';
    readonly name = 'Neighbourhood preservation';
    readonly description =
        'For each node with k neighbours, the fraction of its k nearest nodes on screen that are graph neighbours. 1 is perfect.';
    readonly better = 'higher' as const;
    readonly complexity = 'O(N²)';
    /** O(N²) distances, ~90 ms at 3000 nodes */
    readonly relativeCost = 6;

    protected compute(input: MetricInput): Omit<MetricResult, 'elapsedMs'> {
        return this.analyze(input, null);
    }

    /** Per node: that node's preservation score; NaN for isolated nodes */
    protected computeNodes(input: MetricInput): Float64Array {
        const perNode = new Float64Array(input.nodes.length).fill(NaN);
        this.analyze(input, perNode);
        return perNode;
    }

    private analyze({ nodes, edges }: MetricInput, perNode: Float64Array | null): Omit<MetricResult, 'elapsedMs'> {
        const n = nodes.length;
        const adjacency = adjacencyLists(n, edges);

        const x = new Float64Array(n);
        const y = new Float64Array(n);
        nodes.forEach((node, i) => {
            x[i] = node.r.x;
            y[i] = node.r.y;
        });

        // Squared distances preserve order, so skip the square roots
        const dist = new Float64Array(n);
        const scratch = new Float64Array(n);
        const isNeighbor = new Uint8Array(n);

        let total = 0;
        let measured = 0;
        let perfect = 0;
        let baseline = 0;

        for (let i = 0; i < n; i++) {
            const neighbors = adjacency[i];
            const k = neighbors.length;
            if (k === 0) continue;

            // Distances to every other node, packed so index i is excluded
            let count = 0;
            for (let j = 0; j < n; j++) {
                if (j === i) continue;
                const dx = x[i] - x[j];
                const dy = y[i] - y[j];
                dist[j] = dx * dx + dy * dy;
                scratch[count++] = dist[j];
            }
            const radius = kthSmallest(scratch, k - 1, count);

            for (const j of neighbors) isNeighbor[j] = 1;

            // Nodes strictly inside the k-th distance all make the cut; those
            // exactly on it share the remaining slots
            let inside = 0;
            let neighborsInside = 0;
            let onBoundary = 0;
            let neighborsOnBoundary = 0;
            for (let j = 0; j < n; j++) {
                if (j === i) continue;
                if (dist[j] < radius) {
                    inside++;
                    neighborsInside += isNeighbor[j];
                } else if (dist[j] === radius) {
                    onBoundary++;
                    neighborsOnBoundary += isNeighbor[j];
                }
            }
            const slots = k - inside;
            const preserved = neighborsInside + (slots * neighborsOnBoundary) / onBoundary;
            const score = preserved / k;

            for (const j of neighbors) isNeighbor[j] = 0;

            total += score;
            if (perNode) perNode[i] = score;
            measured++;
            if (score >= 1 - 1e-12) perfect++;
            baseline += k / (n - 1);
        }

        if (measured === 0) {
            return { value: 0, normalized: null, details: { 'Nodes measured': 0 } };
        }

        const value = total / measured;
        return {
            value,
            normalized: value,
            details: {
                'Nodes measured': measured,
                'Perfect nodes': perfect,
                'Random baseline': baseline / measured,
            },
        };
    }
}
