import { SpringLayout } from './SpringLayout';
import { FRLayout } from './FRLayout';
import { GraphGen } from '../../GraphUtils';
import { Graph } from '../../Graphs';
import { Vec2D } from '../../../Utils';
import { allFinite, positions } from './layoutTestUtils';

const path = (n: number) =>
    new Graph({
        nodes: Array.from({ length: n }, (_, i) => Graph.node(String(i))),
        edges: Array.from({ length: n - 1 }, (_, i) => Graph.edge(`e${i}`, String(i), String(i + 1))),
    });

const distance = (layout: SpringLayout, i: number, j: number) => {
    const a = layout.nodeList[i].r, b = layout.nodeList[j].r;
    return Math.hypot(a.x - b.x, a.y - b.y);
};

describe('SpringLayout', () => {
    it('settles two connected nodes at the natural length (no repulsion between neighbours)', () => {
        const layout = new SpringLayout(path(2));
        layout.spacing = 80;
        layout.maxIterations = 2000;
        layout.compute();
        expect(distance(layout, 0, 1)).toBeCloseTo(80, 1);
    });

    it('pushes non-adjacent nodes apart: a path straightens', () => {
        const layout = new SpringLayout(path(3));
        layout.maxIterations = 3000;
        layout.compute();
        // Ends repel, so the middle angle opens up
        expect(distance(layout, 0, 2)).toBeGreaterThan(1.8 * layout.spacing);
    });

    it('converges and reduces energy on a grid', () => {
        const layout = new SpringLayout(GraphGen.grid(5, 5));
        layout.randomize();
        layout.advanceBy(1);
        const start = layout.energy;
        layout.maxIterations = 3000;
        const converged = layout.advanceBy(3000);
        expect(converged).toBe(true);
        expect(layout.energy).toBeLessThan(start);
        expect(allFinite(layout.snapshot())).toBe(true);
    });

    it('caps each move at maxDisplacement × spacing', () => {
        const layout = new SpringLayout(GraphGen.weakSparse(20));
        layout.initialize();
        // Pile everything up so repulsion is enormous
        for (const n of layout.nodeList) n.r = new Vec2D([Math.random(), Math.random()]);
        const before = layout.nodeList.map((n) => [n.r.x, n.r.y]);
        layout.advanceBy(1);
        layout.nodeList.forEach((n, i) => {
            expect(Math.hypot(n.r.x - before[i][0], n.r.y - before[i][1])).toBeLessThanOrEqual(layout.spacing * layout.maxDisplacement + 1e-9);
        });
    });

    it('has force signals and a constant step size', () => {
        const layout = new SpringLayout(GraphGen.weakSparse(15));
        layout.advanceBy(3);
        expect(Math.max(...layout.nodeSignals.force)).toBeGreaterThan(0);
        expect(layout.stepSize).toBe(0.1);
        expect(() => (layout.attraction = 0)).toThrow(RangeError);
    });

    it('takes positions from another layout', () => {
        const graph = GraphGen.grid(3, 3);
        const fr = new FRLayout(graph);
        fr.advanceBy(10);
        const spring = new SpringLayout(graph);
        spring.copyPositionsFrom(fr);
        expect(positions(spring.snapshot())).toEqual(positions(fr.snapshot()));
        expect(spring.iteration).toBe(10);
    });
});
