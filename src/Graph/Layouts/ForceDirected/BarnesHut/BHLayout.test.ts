import { BHLayout } from './BHLayout';
import { FRLayout } from '../FRLayout';
import { GraphGen } from '../../../GraphUtils';
import { Vec2D } from '../../../../Utils';
import {
    nodesOf,
    scatter,
    repulsiveForces,
    referenceRepulsion,
    positions,
    allFinite,
} from '../layoutTestUtils';

/**
 * Aggregate error of BH repulsion vs exact: total error / total force.
 * (Mean per-node relative error is a poor metric: interior nodes have nearly
 * cancelling net forces, which inflates their individual relative errors.)
 */
const aggregateError = (layout: BHLayout) => {
    const exact = referenceRepulsion(layout);
    const { fx, fy } = repulsiveForces(layout);
    let totalError = 0;
    let totalForce = 0;
    exact.forEach((f, i) => {
        totalError += Math.hypot(fx[i] - f.x, fy[i] - f.y);
        totalForce += f.norm();
    });
    return totalError / totalForce;
};

describe('BHLayout', () => {
    it('matches exact repulsion when theta is 0', () => {
        const layout = new BHLayout(GraphGen.weakSparse(200));
        scatter(layout, 2000);
        layout.theta = 0;

        const { fx, fy } = repulsiveForces(layout);
        referenceRepulsion(layout).forEach((f, i) => {
            expect(fx[i]).toBeCloseTo(f.x, 6);
            expect(fy[i]).toBeCloseTo(f.y, 6);
        });
    });

    it('produces the same layout as FRLayout when theta is 0', () => {
        const graph = GraphGen.grid(6, 6);
        const bh = new BHLayout(graph);
        bh.theta = 0;

        const fr = positions(new FRLayout(graph).compute());
        positions(bh.compute()).forEach(([x, y], i) => {
            expect(x).toBeCloseTo(fr[i][0], 4);
            expect(y).toBeCloseTo(fr[i][1], 4);
        });
    });

    it('approximates exact repulsion closely at the default theta', () => {
        const layout = new BHLayout(GraphGen.weakSparse(1000));
        scatter(layout, 5000);
        expect(aggregateError(layout)).toBeLessThan(0.06);
    });

    it('gets more accurate as theta decreases', () => {
        const layout = new BHLayout(GraphGen.weakSparse(800));
        scatter(layout, 5000);

        layout.theta = 1.5;
        const coarse = aggregateError(layout);
        layout.theta = 0.5;
        const fine = aggregateError(layout);

        expect(fine).toBeLessThan(coarse);
    });

    it('rejects invalid theta values', () => {
        const layout = new BHLayout(GraphGen.grid(3, 3));
        expect(() => (layout.theta = -1)).toThrow(RangeError);
        expect(() => (layout.theta = Infinity)).toThrow(RangeError);
    });

    it('computes a finite layout that preserves the graph structure', () => {
        const graph = GraphGen.grid(10, 10);
        const result = new BHLayout(graph).compute();

        expect(result.nodes).toHaveLength(graph.nodes.length);
        expect(result.edges).toEqual(graph.edges);
        expect(allFinite(result)).toBe(true);
    });

    it('spreads nodes apart rather than collapsing them', () => {
        const result = new BHLayout(GraphGen.weakSparse(100)).compute();
        const xs = result.nodes.map((n) => n.position!.x);
        const ys = result.nodes.map((n) => n.position!.y);
        const extent = Math.max(
            Math.max(...xs) - Math.min(...xs),
            Math.max(...ys) - Math.min(...ys)
        );
        expect(extent).toBeGreaterThan(100);
    });

    it('steps incrementally, rebuilding the tree each iteration', () => {
        const layout = new BHLayout(GraphGen.grid(4, 4));
        layout.step();
        const firstTree = layout.tree;
        layout.step();
        const last = layout.step();

        expect(layout.iteration).toBe(3);
        expect(layout.tree?.size).toBe(16);
        expect(layout.tree).not.toBe(firstTree);
        expect(allFinite(last)).toBe(true);
    });

    it('separates nodes that start at the same position', () => {
        const layout = new BHLayout(GraphGen.weakSparse(5));
        nodesOf(layout).forEach((n) => (n.r = new Vec2D([0, 0])));

        const { fx, fy } = repulsiveForces(layout);
        expect(Number.isFinite(fx[0]) && Number.isFinite(fy[0])).toBe(true);
        expect(Math.hypot(fx[0], fy[0])).toBeGreaterThan(0);
    });
});
