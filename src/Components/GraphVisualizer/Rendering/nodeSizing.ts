/**
 * Node sizes that follow the layout: nodes take up a fixed share of the room
 * between them, whatever the graph's size or the layout's scale, and stay
 * readable on screen.
 *
 * Sizes are in graph units (renderers scale them with zoom), so zooming in
 * still enlarges nodes; the on-screen limits apply at the zoom that fits the
 * whole graph, not the current one.
 */

/** Radius as a share of the typical distance between neighbouring nodes */
export const RADIUS_SHARE = 0.2;
/** On-screen radius limits at the fitted zoom, before the user's scale */
export const MIN_RADIUS_PX = 1.75;
export const MAX_RADIUS_PX = 14;
/** At most this many nodes are sampled for nearest-neighbour distances */
const NEIGHBOUR_SAMPLE = 400;

/**
 * How much bigger a compound node is drawn than a plain one.
 *
 * With compound-aware forces a group of m nodes keeps its neighbours about
 * ∛m times further away than a plain node does, so it's drawn ∛m times
 * bigger: the same share of the room it holds. Without them it sits as close
 * as any node, so it only grows a little (logarithmically, capped), enough
 * to stand out without overlapping its neighbours.
 */
export function groupScale(leafCount: number, compoundAware: boolean): number {
    const m = Math.max(1, leafCount);
    return compoundAware ? Math.cbrt(m) : Math.min(2, 1 + 0.35 * Math.log2(m));
}

export interface SizingInput {
    /** x of node i at 2i, y at 2i + 1 */
    positions: Float64Array;
    edges: readonly { source: number; target: number; weight?: number }[];
    /** Ground-truth nodes each node stands for (all ones when omitted) */
    leafCounts?: readonly number[];
    compoundAware: boolean;
    /** Screen area the graph is fitted into, in CSS pixels */
    area: { width: number; height: number };
    /** Most pixels per graph unit the fit allows */
    maxZoom: number;
    /** The user's multiplier */
    scale: number;
}

export interface Sizing {
    /** Diameter of a plain node, in graph units */
    nodeSize: number;
    /** The typical distance between neighbouring nodes it was based on */
    spacing: number;
    /** Pixels per graph unit at the fitted zoom */
    pixelsPerUnit: number;
}

/**
 * Node size for a layout. The typical spacing is the median edge length
 * (each edge's length divided by the distance compound-aware forces give it,
 * so stand-in edges around big groups don't inflate it), capped at twice the
 * median nearest-neighbour distance so dense graphs, whose edges span the
 * drawing, don't get overlapping nodes. O(E log E) for the median, plus a
 * grid-based neighbour search over a sample of nodes.
 */
export function autoNodeSize(input: SizingInput): Sizing | null {
    const { positions, edges, leafCounts, compoundAware, area, maxZoom, scale } = input;
    const n = positions.length >> 1;
    if (n === 0) return null;

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < n; i++) {
        const x = positions[2 * i], y = positions[2 * i + 1];
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
    }
    const width = maxX - minX;
    const height = maxY - minY;

    // Typical edge length, normalised for compound nodes
    const lengths = new Float64Array(edges.length);
    let count = 0;
    for (const { source, target, weight } of edges) {
        if (source === target) continue;
        const d = Math.hypot(positions[2 * source] - positions[2 * target], positions[2 * source + 1] - positions[2 * target + 1]);
        const norm = compoundAware
            ? Math.cbrt(((leafCounts?.[source] ?? 1) * (leafCounts?.[target] ?? 1)) / Math.max(1, weight ?? 1))
            : 1;
        if (d > 0) lengths[count++] = d / norm;
    }
    const edgeLength = count > 0 ? median(lengths.subarray(0, count)) : NaN;
    const neighbour = n > 1 ? nearestNeighbourMedian(positions, n, minX, minY, width, height) : NaN;

    let spacing: number;
    if (Number.isFinite(edgeLength) && Number.isFinite(neighbour)) spacing = Math.min(edgeLength, 2 * neighbour);
    else if (Number.isFinite(edgeLength)) spacing = edgeLength;
    else if (Number.isFinite(neighbour)) spacing = neighbour;
    else spacing = 0;
    // A single node, or all nodes on one spot: fall back to the drawing's extent, or 1
    if (!(spacing > 0)) spacing = Math.max(width, height, 1);

    // Pixels per unit when the whole graph is fitted
    const pixelsPerUnit = Math.min(maxZoom, area.width / Math.max(width, 1e-9), area.height / Math.max(height, 1e-9));
    const radiusPx = Math.min(MAX_RADIUS_PX, Math.max(MIN_RADIUS_PX, RADIUS_SHARE * spacing * pixelsPerUnit));
    return { nodeSize: (2 * radiusPx * scale) / pixelsPerUnit, spacing, pixelsPerUnit };
}

/** Median, reordering `values` in place (quickselect, O(n) on average) */
function median(values: Float64Array): number {
    const k = values.length >> 1;
    let lo = 0;
    let hi = values.length - 1;
    while (lo < hi) {
        const pivot = values[(lo + hi) >> 1];
        let i = lo;
        let j = hi;
        while (i <= j) {
            while (values[i] < pivot) i++;
            while (values[j] > pivot) j--;
            if (i <= j) {
                const t = values[i];
                values[i] = values[j];
                values[j] = t;
                i++;
                j--;
            }
        }
        if (k <= j) hi = j;
        else if (k >= i) lo = i;
        else break;
    }
    return values[k];
}

/**
 * Median distance from a sample of nodes to their nearest other node, via a
 * uniform grid with about one node per cell
 */
function nearestNeighbourMedian(positions: Float64Array, n: number, minX: number, minY: number, width: number, height: number) {
    const extent = Math.max(width, height, 1e-9);
    // Cells sized for ~1 node each over the drawing's area (or its length, if it's a line)
    const cell = Math.max(Math.sqrt((Math.max(width, extent / n) * Math.max(height, extent / n)) / n), extent / n, 1e-9);
    const cols = Math.max(1, Math.ceil(width / cell) + 1);
    const rows = Math.max(1, Math.ceil(height / cell) + 1);
    const buckets = new Map<number, number[]>();
    const cellOf = (i: number) => {
        const cx = Math.min(cols - 1, Math.floor((positions[2 * i] - minX) / cell));
        const cy = Math.min(rows - 1, Math.floor((positions[2 * i + 1] - minY) / cell));
        return [cx, cy] as const;
    };
    for (let i = 0; i < n; i++) {
        const [cx, cy] = cellOf(i);
        const key = cy * cols + cx;
        const bucket = buckets.get(key);
        if (bucket) bucket.push(i);
        else buckets.set(key, [i]);
    }

    const step = Math.max(1, Math.floor(n / NEIGHBOUR_SAMPLE));
    const distances: number[] = [];
    for (let i = 0; i < n; i += step) {
        const [cx, cy] = cellOf(i);
        const x = positions[2 * i], y = positions[2 * i + 1];
        let best = Infinity;
        // Widen the search ring by ring until a ring can't hold anything closer
        for (let ring = 0; ring < Math.max(cols, rows); ring++) {
            if (best <= (ring - 1) * cell) break;
            for (let gy = cy - ring; gy <= cy + ring; gy++) {
                if (gy < 0 || gy >= rows) continue;
                for (let gx = cx - ring; gx <= cx + ring; gx++) {
                    if (gx < 0 || gx >= cols) continue;
                    if (Math.max(Math.abs(gx - cx), Math.abs(gy - cy)) !== ring) continue;
                    for (const j of buckets.get(gy * cols + gx) ?? []) {
                        if (j === i) continue;
                        const d = Math.hypot(positions[2 * j] - x, positions[2 * j + 1] - y);
                        if (d > 0 && d < best) best = d;
                    }
                }
            }
        }
        if (Number.isFinite(best)) distances.push(best);
    }
    return distances.length ? median(Float64Array.from(distances)) : NaN;
}
