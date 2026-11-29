import { Graph } from '../Graphs';
import { BHLayout } from './ForceDirected/BarnesHut/BHLayout';
import { QuadTree } from './ForceDirected/BarnesHut/QuadTree';
import { FRLayout } from './ForceDirected/FRLayout';
import { SpringLayout } from './ForceDirected/SpringLayout';
import { laplacianOperator } from './Spectral/SpectralLayout';
import { LaplacianLayout } from './Spectral/LaplacianLayout';
import type { IterativeLayout } from './IterativeLayout';
import { Vec2D } from '../../Utils';

/** Two nodes and one edge, with the given mass on `a` and weight on the edge */
const pair = (massA: number, weight = 1) =>
    new Graph({
        nodes: [{ data: { id: 'a', mass: massA } }, { data: { id: 'b' } }],
        edges: [{ data: { id: 'ab', source: 'a', target: 'b', weight } }],
    });

const distance = (layout: IterativeLayout) => {
    const [a, b] = layout.nodeList;
    return Math.hypot(a.r.x - b.r.x, a.r.y - b.r.y);
};

const settle = (layout: FRLayout | SpringLayout) => {
    layout.minIterations = 50;
    layout.maxIterations = 5000;
    layout.initialize();
    layout.advanceBy(5000);
    return distance(layout);
};

describe('compound-aware forces', () => {
    it('reads masses and weights from the graph', () => {
        const layout = new FRLayout(pair(8, 3));
        expect(layout.hasCompounds).toBe(true);
        expect(layout.nodeList.map((n) => n.mass)).toEqual([8, 1]);
        expect(new FRLayout(pair(1)).hasCompounds).toBe(false);
    });

    it('FR: a heavier node rests further away, about spacing · ∛(m / w)', () => {
        const plain = settle(new FRLayout(pair(1)));
        const heavy = settle(new FRLayout(pair(8)));
        const tied = settle(new FRLayout(pair(8, 8)));
        expect(heavy / plain).toBeCloseTo(2, 1);
        // Eight edges pull eight times as hard: back to the plain distance
        expect(tied / plain).toBeCloseTo(1, 1);
    });

    it('can be switched off, treating every node and edge as one', () => {
        const plain = settle(new FRLayout(pair(1)));
        const layout = new FRLayout(pair(8));
        layout.compoundAware = false;
        expect(layout.nodeList[0].mass).toBe(1);
        expect(settle(layout) / plain).toBeCloseTo(1, 1);
    });

    it('Barnes–Hut weighs cells by mass, matching exact FR', () => {
        const plain = settle(new BHLayout(pair(1)));
        expect(settle(new BHLayout(pair(8))) / plain).toBeCloseTo(2, 1);
    });

    it('spring embedder: rest length grows with √mass', () => {
        const plain = settle(new SpringLayout(pair(1)));
        const heavy = settle(new SpringLayout(pair(9)));
        // Rest length L(√9 + 1)/2 = 2L; repulsion between adjacent nodes is off
        expect(heavy / plain).toBeCloseTo(2, 1);
    });
});

describe('weighted quadtree', () => {
    it('puts the centre of mass nearer heavier bodies', () => {
        const bodies = [
            { r: new Vec2D([0, 0]), mass: 3 },
            { r: new Vec2D([4, 0]), mass: 1 },
        ];
        const tree = new QuadTree(bodies);
        expect(tree.root.mass).toBe(4);
        expect(tree.root.comX).toBeCloseTo(1);
    });
});

describe('weighted spectral problem', () => {
    it('applies the weighted Laplacian: constant vectors in its null space', () => {
        const adjacency = [[1, 2], [0], [0]];
        const weights = [[2, 3], [2], [3]];
        const L = laplacianOperator(adjacency, weights);
        const out = new Float64Array(3);
        L.apply(Float64Array.from([1, 1, 1]), out);
        expect(Array.from(out)).toEqual([0, 0, 0]);
        L.apply(Float64Array.from([1, 0, 0]), out);
        expect(Array.from(out)).toEqual([5, -2, -3]);
    });

    it('lays out a coarsened graph, and rebuilds when awareness is toggled', () => {
        const graph = new Graph({
            nodes: ['a', 'b', 'c', 'd'].map((id, i) => ({ data: { id, mass: i + 1 } })),
            edges: [
                { data: { id: 'ab', source: 'a', target: 'b', weight: 2 } },
                { data: { id: 'bc', source: 'b', target: 'c' } },
                { data: { id: 'cd', source: 'c', target: 'd', weight: 5 } },
            ],
        });
        const layout = new LaplacianLayout(graph);
        layout.initialize();
        layout.advanceBy(200);
        const aware = layout.nodeList.map((n) => n.r.x);
        expect(aware.every(Number.isFinite)).toBe(true);
        layout.compoundAware = false;
        layout.advanceBy(200);
        const plain = layout.nodeList.map((n) => n.r.x);
        expect(plain).not.toEqual(aware);
    });
});
