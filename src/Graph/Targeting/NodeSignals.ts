import type { MetricInput } from '../Metrics/Core/MetricInput';
import { adjacencyLists } from '../Metrics/Core/metricUtils';

/**
 * Helpers for combining per-node signals: layout forces and per-node metric
 * scores.
 */

/**
 * Percentile rank of each value in [0, 1]: 0 for the smallest, 1 for the
 * largest. NaN values stay NaN and don't count towards the ranking.
 *
 * Ranks make signals with very different scales and outliers comparable,
 * e.g. forces spanning orders of magnitude.
 *
 * @param ties how tied values are ranked: their group's average rank, or its
 *   lowest or highest. 'min' keeps a large group of zeros at rank 0.
 */
export function percentileRanks(
    values: ArrayLike<number>,
    ties: 'average' | 'min' | 'max' = 'average'
): Float64Array {
    const n = values.length;
    const ranks = new Float64Array(n).fill(NaN);
    const order: number[] = [];
    for (let i = 0; i < n; i++) {
        if (!Number.isNaN(values[i])) order.push(i);
    }
    order.sort((a, b) => values[a] - values[b]);

    const last = order.length - 1;
    for (let start = 0; start < order.length; ) {
        let end = start;
        while (end + 1 < order.length && values[order[end + 1]] === values[order[start]]) end++;
        const position = ties === 'min' ? start : ties === 'max' ? end : (start + end) / 2;
        const rank = last > 0 ? position / last : 0.5;
        for (let k = start; k <= end; k++) ranks[order[k]] = rank;
        start = end + 1;
    }
    return ranks;
}

/**
 * Blend each node's value with the mean of its neighbours', `rounds` times:
 * v ← (1 − α)·v + α·mean(neighbours). Spreads a signal over the graph so a
 * problem node raises its whole neighbourhood. NaN values stay NaN and are
 * ignored as neighbours.
 */
export function smoothOverGraph(
    values: ArrayLike<number>,
    adjacency: ReadonlyArray<ArrayLike<number>>,
    alpha = 0.5,
    rounds = 2
): Float64Array {
    let current = Float64Array.from(values);
    for (let round = 0; round < rounds; round++) {
        const next = new Float64Array(current.length);
        for (let i = 0; i < current.length; i++) {
            if (Number.isNaN(current[i])) {
                next[i] = NaN;
                continue;
            }
            let sum = 0;
            let count = 0;
            const neighbors = adjacency[i];
            for (let k = 0; k < neighbors.length; k++) {
                const v = current[neighbors[k]];
                if (!Number.isNaN(v)) {
                    sum += v;
                    count++;
                }
            }
            next[i] = count > 0 ? (1 - alpha) * current[i] + (alpha * sum) / count : current[i];
        }
        current = next;
    }
    return current;
}

export interface KickPriorityOptions {
    /**
     * Per-node motion, e.g. force traction. High means the node is still
     * moving and physics is handling it.
     */
    motion: ArrayLike<number>;
    /** Per-node quality cost, e.g. local stress or crossings */
    cost: ArrayLike<number>;
    /** Direction of `cost`, as in the metric it came from */
    costBetter: 'lower' | 'higher';
    /** Neighbour blending strength, see {@link smoothOverGraph} */
    smoothing?: number;
    rounds?: number;
}

/**
 * Where a targeted kick would help most: nodes that have settled (low motion)
 * but sit in a poor configuration (high cost), smoothed over the graph so
 * whole regions stand out.
 *
 *     priority = (1 − rank(motion)) · rank(badness)
 *
 * Nodes still moving score low: physics is already working there. Nodes
 * without a cost value (e.g. isolated) count as not bad. Result in [0, 1].
 *
 * Ties rank at their best end, so e.g. many nodes with zero crossings, or
 * perfect neighbourhood preservation, all count as not bad at all.
 */
export function kickPriority(
    input: MetricInput,
    { motion, cost, costBetter, smoothing = 0.5, rounds = 2 }: KickPriorityOptions
): Float64Array {
    const n = input.nodes.length;
    if (motion.length !== n || cost.length !== n) {
        throw new RangeError('motion and cost need one value per node');
    }

    const motionRank = percentileRanks(motion, 'min');
    const costRank = percentileRanks(cost, costBetter === 'lower' ? 'min' : 'max');
    const priority = new Float64Array(n);
    for (let i = 0; i < n; i++) {
        const settled = Number.isNaN(motionRank[i]) ? 0 : 1 - motionRank[i];
        const bad = Number.isNaN(costRank[i]) ? 0 : costBetter === 'lower' ? costRank[i] : 1 - costRank[i];
        priority[i] = settled * bad;
    }
    return smoothOverGraph(priority, adjacencyLists(n, input.edges), smoothing, rounds);
}
