import { LaplacianLayout } from './LaplacianLayout';
import { DegreeNormalizedLayout } from './DegreeNormalizedLayout';
import { laplacianOperator, type SpectralLayout } from './SpectralLayout';
import { GraphGen } from '../../GraphUtils';
import { Graph } from '../../Graphs';
import { BHLayout } from '../ForceDirected/BarnesHut/BHLayout';
import { EdgeCrossingsMetric } from '../../Metrics/Quality/EdgeCrossings';
import { metricInputFromGraph } from '../../Metrics/Core/MetricInput';

const graphFrom = (n: number, edges: [number, number][]) =>
    new Graph({
        nodes: Array.from({ length: n }, (_, i) => Graph.node(String(i))),
        edges: edges.map(([s, t], k) => Graph.edge(`e${k}`, String(s), String(t))),
    });
const path = (n: number) => graphFrom(n, Array.from({ length: n - 1 }, (_, i) => [i, i + 1] as [number, number]));
const cycle = (n: number) => graphFrom(n, Array.from({ length: n }, (_, i) => [i, (i + 1) % n] as [number, number]));

/** λ₂, λ₃ as reported in the layout's details */
const eigenvalues = (layout: { details: Readonly<Record<string, number | string>> }) =>
    String(layout.details['λ₂, λ₃']).split(', ').map(Number);

const run = <T extends SpectralLayout>(layout: T) => {
    layout.maxIterations = 500;
    layout.tolerance = 1e-8;
    layout.randomize();
    layout.advanceBy(500);
    return layout;
};

describe('laplacianOperator', () => {
    it('computes (D − A) x', () => {
        const L = laplacianOperator([[1], [0, 2], [1]]);
        const out = new Float64Array(3);
        L.apply(Float64Array.from([1, 2, 4]), out);
        expect(Array.from(out)).toEqual([-1, -1, 2]);
    });
});

describe('LaplacianLayout (Hall)', () => {
    it('finds the two smallest non-zero Laplacian eigenvalues of a path', () => {
        const n = 12;
        const layout = run(new LaplacianLayout(path(n)));
        expect(layout.converged).toBe(true);
        const [l2, l3] = eigenvalues(layout);
        expect(l2).toBeCloseTo(2 - 2 * Math.cos(Math.PI / n), 2);
        expect(l3).toBeCloseTo(2 - 2 * Math.cos((2 * Math.PI) / n), 2);
    });

    it('draws paths and cycles without crossings', () => {
        for (const graph of [path(10), cycle(9)]) {
            const layout = run(new LaplacianLayout(graph));
            const input = metricInputFromGraph(layout.snapshot());
            expect(new EdgeCrossingsMetric().evaluate(input).value).toBe(0);
        }
    });

    it('scales to a mean edge length equal to the spacing', () => {
        const layout = new LaplacianLayout(GraphGen.grid(6, 6));
        layout.spacing = 50;
        run(layout);
        const edges = [...layout.snapshot().edges];
        const byId = new Map(layout.nodeList.map((n) => [n.id, n.r]));
        const mean =
            edges.reduce((sum, e) => {
                const a = byId.get(e.data.source)!, b = byId.get(e.data.target)!;
                return sum + Math.hypot(a.x - b.x, a.y - b.y);
            }, 0) / edges.length;
        expect(mean).toBeCloseTo(50, 6);
    });

    it('re-converges to the same eigenvalues after a kick', () => {
        const layout = run(new LaplacianLayout(GraphGen.grid(5, 5)));
        const before = eigenvalues(layout);
        layout.randomKick();
        expect(layout.converged).toBe(false);
        layout.advanceBy(500);
        expect(layout.converged).toBe(true);
        eigenvalues(layout).forEach((l, i) => expect(l).toBeCloseTo(before[i], 6));
    });

    it('packs disconnected components without overlap', () => {
        // Two triangles, an edge and an isolated node
        const layout = run(new LaplacianLayout(graphFrom(9, [[0, 1], [1, 2], [2, 0], [3, 4], [4, 5], [5, 3], [6, 7]])));
        expect(layout.details.Components).toBe(4);
        const groups = [[0, 1, 2], [3, 4, 5], [6, 7], [8]];
        const boxes = groups.map((g) => {
            const xs = g.map((i) => layout.nodeList[i].r.x), ys = g.map((i) => layout.nodeList[i].r.y);
            return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
        });
        for (let a = 0; a < boxes.length; a++) {
            for (let b = a + 1; b < boxes.length; b++) {
                const A = boxes[a], B = boxes[b];
                const overlap = A.x0 < B.x1 && B.x0 < A.x1 && A.y0 < B.y1 && B.y0 < A.y1;
                expect(overlap).toBe(false);
            }
        }
        for (const node of layout.nodeList) {
            expect(Number.isFinite(node.r.x) && Number.isFinite(node.r.y)).toBe(true);
        }
    });

    it('handles empty and single-node graphs', () => {
        expect(() => run(new LaplacianLayout(new Graph()))).not.toThrow();
        const single = run(new LaplacianLayout(graphFrom(1, [])));
        expect(single.converged).toBe(true);
    });

    it('takes positions from a force directed layout and has no force signals', () => {
        const graph = GraphGen.grid(4, 4);
        const bh = new BHLayout(graph);
        bh.advanceBy(20);
        const layout = new LaplacianLayout(graph);
        layout.copyPositionsFrom(bh);
        expect(layout.nodeSignals).toBeNull();
        expect(Number.isNaN(layout.stepSize)).toBe(true);
        layout.advanceBy(200);
        expect(layout.converged).toBe(true);
    });
});

describe('DegreeNormalizedLayout (Koren)', () => {
    it('solves L x = λ D x: on a cycle every degree is 2, so λ is half the Laplacian eigenvalue', () => {
        const n = 10;
        const layout = run(new DegreeNormalizedLayout(cycle(n)));
        const expected = (2 - 2 * Math.cos((2 * Math.PI) / n)) / 2;
        const [l2, l3] = eigenvalues(layout);
        expect(l2).toBeCloseTo(expected, 4);
        // The cycle's eigenvalue is double: a regular polygon
        expect(l3).toBeCloseTo(expected, 4);
    });
});
