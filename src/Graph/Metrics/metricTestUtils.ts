import type { IndexedEdge, MetricInput } from './MetricInput';

/** Test-only helpers for metric tests */

export const input = (points: [number, number][], edges: IndexedEdge[]): MetricInput => ({
    nodes: points.map(([x, y], i) => ({ id: String(i), r: { x, y } })),
    edges,
});

export const transform = (
    points: [number, number][],
    { scale = 1, angle = 0, dx = 0, dy = 0 }
): [number, number][] =>
    points.map(([x, y]) => [
        scale * (x * Math.cos(angle) - y * Math.sin(angle)) + dx,
        scale * (x * Math.sin(angle) + y * Math.cos(angle)) + dy,
    ]);

export const randomPoints = (n: number, spread = 1000): [number, number][] =>
    Array.from({ length: n }, () => [Math.random() * spread, Math.random() * spread]);

export const randomEdges = (n: number, m: number): IndexedEdge[] =>
    Array.from({ length: m }, () => [Math.floor(Math.random() * n), Math.floor(Math.random() * n)]);

/** Points of a w × h grid with unit spacing, and the grid's edges */
export function gridGraph(w: number, h: number, spacing = 1): { points: [number, number][]; edges: IndexedEdge[] } {
    const points: [number, number][] = [];
    const edges: IndexedEdge[] = [];
    for (let j = 0; j < h; j++) {
        for (let i = 0; i < w; i++) {
            const id = j * w + i;
            points.push([i * spacing, j * spacing]);
            if (i > 0) edges.push([id - 1, id]);
            if (j > 0) edges.push([id - w, id]);
        }
    }
    return { points, edges };
}
