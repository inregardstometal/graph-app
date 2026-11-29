import { BaseNodeLayoutMetric, type MetricResult } from '../Core/LayoutMetric';
import type { MetricInput } from '../Core/MetricInput';
import { uniqueEdges } from '../Core/metricUtils';

/**
 * Counts edge crossings by testing every pair of edges (O(E²)).
 *
 * - Only *proper* crossings count: two straight edges whose interiors meet at
 *   a single point. Edges sharing an endpoint can't cross.
 * - Degenerate contacts (a node lying on another edge, or collinear edges
 *   overlapping) are reported separately as `touching`.
 * - Parallel edges (same endpoints, in either direction) and self-loops are
 *   ignored, since they draw as one segment or none.
 *
 * `normalized` is crossings divided by the number of edge pairs that could
 * cross at all (pairs not sharing an endpoint), following Purchase's
 * edge-crossing metric. 0 is a planar drawing.
 *
 * Per node: the number of crossings involving the node's edges.
 */
export class EdgeCrossingsMetric extends BaseNodeLayoutMetric {
    readonly id = 'edge-crossings';
    readonly name = 'Edge crossings';
    readonly description =
        'Number of pairs of edges that cross. Fewer crossings generally make a drawing easier to read.';
    readonly better = 'lower' as const;
    readonly complexity = 'O(E²)';
    /** O(E²) pair tests, ~40 ms at 3000 nodes */
    readonly relativeCost = 4;

    protected compute(input: MetricInput): Omit<MetricResult, 'elapsedMs'> {
        return this.analyze(input, null);
    }

    protected computeNodes(input: MetricInput): Float64Array {
        const perNode = new Float64Array(input.nodes.length);
        this.analyze(input, perNode);
        return perNode;
    }

    /**
     * Count crossings, optionally adding each crossing to its four endpoints
     * in `perNode`
     */
    private analyze({ nodes, edges }: MetricInput, perNode: Float64Array | null): Omit<MetricResult, 'elapsedMs'> {
        const segments = uniqueEdges(nodes.length, edges);
        const m = segments.length / 2;

        // Flatten coordinates and bounding boxes for the hot loop
        const ax = new Float64Array(m), ay = new Float64Array(m);
        const bx = new Float64Array(m), by = new Float64Array(m);
        const minX = new Float64Array(m), maxX = new Float64Array(m);
        const minY = new Float64Array(m), maxY = new Float64Array(m);
        for (let e = 0; e < m; e++) {
            const a = nodes[segments[2 * e]].r;
            const b = nodes[segments[2 * e + 1]].r;
            ax[e] = a.x; ay[e] = a.y;
            bx[e] = b.x; by[e] = b.y;
            minX[e] = Math.min(a.x, b.x); maxX[e] = Math.max(a.x, b.x);
            minY[e] = Math.min(a.y, b.y); maxY[e] = Math.max(a.y, b.y);
        }

        let crossings = 0;
        let touching = 0;
        let candidatePairs = 0;

        for (let i = 0; i < m; i++) {
            const i0 = segments[2 * i], i1 = segments[2 * i + 1];
            for (let j = i + 1; j < m; j++) {
                const j0 = segments[2 * j], j1 = segments[2 * j + 1];
                if (i0 === j0 || i0 === j1 || i1 === j0 || i1 === j1) {
                    continue;
                }
                candidatePairs++;

                // Cheap rejection: disjoint bounding boxes can't intersect
                if (maxX[i] < minX[j] || maxX[j] < minX[i] || maxY[i] < minY[j] || maxY[j] < minY[i]) {
                    continue;
                }

                const o1 = orient(ax[i], ay[i], bx[i], by[i], ax[j], ay[j]);
                const o2 = orient(ax[i], ay[i], bx[i], by[i], bx[j], by[j]);
                const o3 = orient(ax[j], ay[j], bx[j], by[j], ax[i], ay[i]);
                const o4 = orient(ax[j], ay[j], bx[j], by[j], bx[i], by[i]);

                if (o1 * o2 < 0 && o3 * o4 < 0) {
                    crossings++;
                    if (perNode) {
                        perNode[i0]++;
                        perNode[i1]++;
                        perNode[j0]++;
                        perNode[j1]++;
                    }
                } else if (
                    (o1 === 0 && onSegment(ax[i], ay[i], bx[i], by[i], ax[j], ay[j])) ||
                    (o2 === 0 && onSegment(ax[i], ay[i], bx[i], by[i], bx[j], by[j])) ||
                    (o3 === 0 && onSegment(ax[j], ay[j], bx[j], by[j], ax[i], ay[i])) ||
                    (o4 === 0 && onSegment(ax[j], ay[j], bx[j], by[j], bx[i], by[i]))
                ) {
                    touching++;
                }
            }
        }

        return {
            value: crossings,
            normalized: candidatePairs > 0 ? crossings / candidatePairs : null,
            details: {
                Touching: touching,
                'Candidate pairs': candidatePairs,
                Edges: m,
            },
        };
    }
}

/** Twice the signed area of triangle (a, b, c): > 0 counter-clockwise */
function orient(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
    return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

/** Whether c, already known to be collinear with a-b, lies within segment a-b */
function onSegment(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): boolean {
    return (
        Math.min(ax, bx) <= cx && cx <= Math.max(ax, bx) &&
        Math.min(ay, by) <= cy && cy <= Math.max(ay, by)
    );
}
