import { FRLayout } from './FRLayout';
import { GraphGen } from '../../GraphUtils';
import { Vec2D } from '../../../Utils';
import {
    nodesOf,
    paramsOf,
    scatter,
    repulsiveForces,
    springForces,
    referenceRepulsion,
    referenceSprings,
    positions,
    allFinite,
    graphOf,
} from './layoutTestUtils';

const expectForcesClose = (
    actual: { fx: Float64Array; fy: Float64Array },
    expected: Vec2D[]
) => {
    expected.forEach((f, i) => {
        const scale = Math.max(1, f.norm());
        expect(Math.abs(actual.fx[i] - f.x) / scale).toBeLessThan(1e-9);
        expect(Math.abs(actual.fy[i] - f.y) / scale).toBeLessThan(1e-9);
    });
};

describe('FRLayout', () => {
    describe('parameters', () => {
        it('derives K from spacing and C', () => {
            const layout = new FRLayout(GraphGen.grid(2, 2));
            expect(paramsOf(layout).K).toBeCloseTo(100);

            layout.C = 8;
            expect(paramsOf(layout).K).toBeCloseTo(100 / 2);
        });

        it('stores values passed to setters', () => {
            const layout = new FRLayout(GraphGen.grid(2, 2));
            layout.initStepSize = 3;
            layout.coolingFactor = 0.5;
            layout.maxCoolingExponent = 7;
            layout.maxStaleIterations = 4;
            layout.staleThreshold = 0.1;
            layout.minDist = 0;

            expect(layout.initStepSize).toBe(3);
            expect(layout.coolingFactor).toBe(0.5);
            expect(layout.maxCoolingExponent).toBe(7);
            expect(layout.maxStaleIterations).toBe(4);
            expect(layout.staleThreshold).toBe(0.1);
            expect(layout.minDist).toBe(0);
        });

        it('rejects out of range values', () => {
            const layout = new FRLayout(GraphGen.grid(2, 2));
            expect(() => (layout.C = 0)).toThrow(RangeError);
            expect(() => (layout.initStepSize = 0)).toThrow(RangeError);
            expect(() => (layout.coolingFactor = 0)).toThrow(RangeError);
            expect(() => (layout.coolingFactor = 1.1)).toThrow(RangeError);
            expect(() => (layout.maxCoolingExponent = 0)).toThrow(RangeError);
            expect(() => (layout.maxStaleIterations = 0)).toThrow(RangeError);
            expect(() => (layout.staleThreshold = 0)).toThrow(RangeError);
            expect(() => (layout.minDist = -1)).toThrow(RangeError);
            expect(() => (layout.minIterations = 1)).toThrow(RangeError);
        });

        it('uses initStepSize when (re)initializing', () => {
            const layout = new FRLayout(GraphGen.grid(2, 2));
            layout.initStepSize = 4;
            layout.initialize();
            expect(layout.stepSize).toBe(4);
        });
    });

    describe('forces', () => {
        it('computes exact repulsion matching a naive reference', () => {
            const layout = new FRLayout(GraphGen.weakSparse(150));
            scatter(layout, 2000);
            expectForcesClose(repulsiveForces(layout), referenceRepulsion(layout));
        });

        it('applies the minDist floor to repulsion', () => {
            const layout = new FRLayout(graphOf(['a', 'b'], []));
            const [a, b] = nodesOf(layout);
            a.r = new Vec2D([0, 0]);
            b.r = new Vec2D([0.001, 0]);
            expectForcesClose(repulsiveForces(layout), referenceRepulsion(layout));
        });

        it('computes spring forces matching a naive reference', () => {
            const layout = new FRLayout(GraphGen.weakSparse(150));
            scatter(layout, 2000);
            expectForcesClose(springForces(layout), referenceSprings(layout));
        });

        it('handles self-loops and repeated edges like the adjacency map', () => {
            const layout = new FRLayout(
                graphOf(['a', 'b', 'c'], [['a', 'b'], ['a', 'b'], ['b', 'b'], ['b', 'c']])
            );
            scatter(layout, 500);
            expectForcesClose(springForces(layout), referenceSprings(layout));
        });

        it('conserves momentum: net force over all nodes is zero', () => {
            const layout = new FRLayout(GraphGen.weakSparse(200));
            scatter(layout, 3000);
            const rep = repulsiveForces(layout);
            const spr = springForces(layout);

            let sumX = 0, sumY = 0, scale = 0;
            for (let i = 0; i < rep.fx.length; i++) {
                sumX += rep.fx[i] + spr.fx[i];
                sumY += rep.fy[i] + spr.fy[i];
                scale += Math.abs(rep.fx[i]) + Math.abs(rep.fy[i]);
            }
            expect(Math.abs(sumX) / scale).toBeLessThan(1e-9);
            expect(Math.abs(sumY) / scale).toBeLessThan(1e-9);
        });

        it('pushes coincident nodes apart with finite, opposite forces', () => {
            const layout = new FRLayout(graphOf(['a', 'b'], []));
            nodesOf(layout).forEach((n) => (n.r = new Vec2D([5, 5])));
            const { fx, fy } = repulsiveForces(layout);

            expect(Number.isFinite(fx[0]) && Number.isFinite(fy[0])).toBe(true);
            expect(Math.hypot(fx[0], fy[0])).toBeGreaterThan(0);
            expect(fx[1]).toBeCloseTo(-fx[0]);
            expect(fy[1]).toBeCloseTo(-fy[0]);
        });
    });

    describe('layout', () => {
        it('places nodes on a grid when initialized', () => {
            const layout = new FRLayout(graphOf(['a', 'b', 'c', 'd'], []));
            layout.maxIterations = 0;
            expect(positions(layout.compute())).toEqual([
                [0, 0], [100, 0], [0, 100], [100, 100],
            ]);
        });

        it('settles two connected nodes at the analytic equilibrium', () => {
            // Repulsion C·K²/d² balances attraction d/K at d = K·∛C. Start
            // the nodes well away from it, from both sides.
            for (const C of [1, 8]) {
                for (const start of [20, 400]) {
                    const layout = new FRLayout(graphOf(['a', 'b'], [['a', 'b']]));
                    layout.C = C;
                    layout.initialize();
                    const [a, b] = nodesOf(layout);
                    a.r = new Vec2D([0, 0]);
                    b.r = new Vec2D([start, 0]);

                    for (let i = 0; i < 300; i++) layout.step();

                    const K = paramsOf(layout).K;
                    expect(Vec2D.distance(a.r, b.r) / (K * Math.cbrt(C))).toBeCloseTo(1, 3);
                }
            }
        });

        it('drives a graph to near-zero energy', () => {
            const layout = new FRLayout(GraphGen.grid(5, 5));
            layout.step();
            const initial = layout.energy;
            layout.compute();
            expect(layout.energy / initial).toBeLessThan(1e-9);
        });

        it('stops before maxIterations once energy stagnates', () => {
            const layout = new FRLayout(GraphGen.grid(3, 3));
            layout.compute();
            expect(layout.iteration).toBeGreaterThan(layout.minIterations);
            expect(layout.iteration).toBeLessThan(layout.maxIterations);
        });

        it('respects maxIterations', () => {
            const layout = new FRLayout(GraphGen.weakSparse(50));
            layout.maxIterations = 10;
            layout.compute();
            expect(layout.iteration).toBeLessThanOrEqual(10);
        });

        it('reduces energy from the initial layout', () => {
            const layout = new FRLayout(GraphGen.weakSparse(60));
            layout.step();
            const initial = layout.energy;
            layout.compute();
            expect(layout.energy).toBeLessThan(initial);
        });

        it('is deterministic and restarts cleanly on each compute', () => {
            const layout = new FRLayout(GraphGen.grid(6, 6));
            const first = positions(layout.compute());
            const second = positions(layout.compute());
            const fresh = positions(new FRLayout(GraphGen.grid(6, 6)).compute());

            expect(second).toEqual(first);
            expect(fresh).toEqual(first);
        });

        it('preserves graph structure and produces finite positions', () => {
            const graph = GraphGen.weakSparse(80);
            const result = new FRLayout(graph).compute();

            expect(result.nodes.map((n) => n.data.id)).toEqual(
                graph.nodes.map((n) => n.data.id)
            );
            expect(result.edges).toEqual(graph.edges);
            expect(allFinite(result)).toBe(true);
        });

        it('steps incrementally, initializing on first step', () => {
            const layout = new FRLayout(GraphGen.grid(3, 3));
            layout.step();
            layout.step();
            expect(layout.iteration).toBe(2);
            expect(allFinite(layout.step())).toBe(true);
        });

        it('handles empty, single node, and edgeless graphs', () => {
            expect(new FRLayout(graphOf([], [])).compute().nodes).toEqual([]);
            expect(allFinite(new FRLayout(graphOf(['a'], [])).compute())).toBe(true);
            expect(allFinite(new FRLayout(graphOf(['a', 'b', 'c'], [])).compute())).toBe(true);
        });
    });

    describe('real-time control', () => {
        it('keeps K in sync with spacing', () => {
            const layout = new FRLayout(GraphGen.grid(2, 2));
            layout.C = 8;
            layout.spacing = 300;
            expect(layout.spacing).toBe(300);
            expect(paramsOf(layout).K).toBeCloseTo(150);
            expect(() => (layout.spacing = 0)).toThrow(RangeError);
        });

        it('advanceBy runs the requested iterations and reports convergence', () => {
            const layout = new FRLayout(GraphGen.grid(3, 3));
            expect(layout.advanceBy(5)).toBe(false);
            expect(layout.iteration).toBe(5);

            expect(layout.advanceBy(10_000)).toBe(true);
            expect(layout.converged).toBe(true);
        });

        it('advanceBy from scratch matches compute', () => {
            const viaCompute = positions(new FRLayout(GraphGen.grid(4, 4)).compute());
            const layout = new FRLayout(GraphGen.grid(4, 4));
            layout.advanceBy(layout.maxIterations);
            expect(positions(layout.snapshot())).toEqual(viaCompute);
        });

        it('wake lets a converged layout continue', () => {
            const layout = new FRLayout(GraphGen.grid(3, 3));
            layout.advanceBy(10_000);
            const iterations = layout.iteration;

            layout.wake();
            expect(layout.converged).toBe(false);
            layout.advanceBy(3);
            expect(layout.iteration).toBe(iterations + 3);
        });

        it('kicks nodes and resets the step size', () => {
            const layout = new FRLayout(GraphGen.grid(3, 3));
            layout.advanceBy(10_000);
            const before = positions(layout.snapshot());

            layout.randomKick(500);
            expect(positions(layout.snapshot())).not.toEqual(before);
            expect(layout.stepSize).toBe(layout.initStepSize);
            expect(layout.converged).toBe(false);
        });

        it('randomize scatters nodes and resets the simulation', () => {
            const layout = new FRLayout(GraphGen.grid(4, 4));
            layout.advanceBy(20);
            layout.randomize();
            expect(layout.iteration).toBe(0);
            expect(allFinite(layout.snapshot())).toBe(true);
        });

        it('copies state between layouts so algorithms can be swapped mid-run', () => {
            const graph = GraphGen.grid(4, 4);
            const source = new FRLayout(graph);
            source.advanceBy(25);

            const target = new FRLayout(graph);
            target.copyStateFrom(source);
            expect(positions(target.snapshot())).toEqual(positions(source.snapshot()));
            expect(target.iteration).toBe(25);
            expect(target.stepSize).toBe(source.stepSize);

            source.advanceBy(5);
            target.advanceBy(5);
            expect(positions(target.snapshot())).toEqual(positions(source.snapshot()));

            expect(() => target.copyStateFrom(new FRLayout(GraphGen.grid(2, 2)))).toThrow();
        });

        it('allows the current step size to be overridden', () => {
            const layout = new FRLayout(GraphGen.grid(2, 2));
            layout.stepSize = 2.5;
            expect(layout.stepSize).toBe(2.5);
            expect(() => (layout.stepSize = 0)).toThrow(RangeError);
        });
    });

    describe('node force signals', () => {
        it('start at zero and fill in after an iteration', () => {
            const layout = new FRLayout(GraphGen.weakSparse(30));
            layout.initialize();
            expect(Math.max(...layout.nodeSignals.force)).toBe(0);

            layout.advanceBy(1);
            const { force, swing, traction, balance } = layout.nodeSignals;
            expect(Math.max(...force)).toBeGreaterThan(0);
            // No previous iteration yet: no swing, traction is the force itself
            expect(Math.max(...swing)).toBe(0);
            expect(Array.from(traction)).toEqual(Array.from(force));
            for (const b of balance) {
                expect(b).toBeGreaterThanOrEqual(0);
                expect(b).toBeLessThanOrEqual(1 + 1e-12);
            }
        });

        it('force magnitudes match the energy', () => {
            const layout = new FRLayout(GraphGen.weakSparse(40));
            layout.advanceBy(3);
            const energy = layout.nodeSignals.force.reduce((a, f) => a + f * f, 0);
            expect(energy).toBeCloseTo(layout.energy, 6);
        });

        it('swing and traction combine the last two forces', () => {
            const layout = new FRLayout(GraphGen.weakSparse(20));
            layout.advanceBy(4);
            const prev = Array.from(layout.nodeSignals.force);
            layout.advanceBy(1);
            const { force, swing, traction } = layout.nodeSignals;
            for (let i = 0; i < force.length; i++) {
                // |a − b| and |a + b| / 2 are bounded by the magnitudes (triangle inequality)
                expect(swing[i]).toBeLessThanOrEqual(force[i] + prev[i] + 1e-9);
                expect(traction[i]).toBeLessThanOrEqual((force[i] + prev[i]) / 2 + 1e-9);
                expect(traction[i]).toBeGreaterThanOrEqual(Math.abs(force[i] - prev[i]) / 2 - 1e-9);
            }
        });

        it('balance is 0 where forces cancel', () => {
            // A connected pair at the equilibrium distance: spring and repulsion cancel
            const layout = new FRLayout(graphOf(['a', 'b'], [['a', 'b']]));
            layout.advanceBy(1);
            expect(layout.nodeSignals.balance[0]).toBeCloseTo(0, 9);
            expect(layout.nodeSignals.balance[1]).toBeCloseTo(0, 9);
        });

        it('balance is 1 for a node pushed by a single force', () => {
            const layout = new FRLayout(graphOf(['a', 'b'], []));
            layout.advanceBy(1);
            expect(layout.nodeSignals.balance[0]).toBeCloseTo(1, 12);
        });

        it('reset on initialize and carried over by copyStateFrom', () => {
            const graph = GraphGen.grid(4, 4);
            const source = new FRLayout(graph);
            source.advanceBy(10);

            const target = new FRLayout(graph);
            target.copyStateFrom(source);
            expect(Array.from(target.nodeSignals.swing)).toEqual(Array.from(source.nodeSignals.swing));

            source.advanceBy(1);
            target.advanceBy(1);
            expect(Array.from(target.nodeSignals.swing)).toEqual(Array.from(source.nodeSignals.swing));

            source.initialize();
            expect(Math.max(...source.nodeSignals.traction)).toBe(0);
        });
    });

    describe('time-boxed batches and timing', () => {
        it('advanceWithin stops at the iteration cap, or at convergence', () => {
            const layout = new FRLayout(GraphGen.grid(4, 4));
            expect(layout.advanceWithin(7, Infinity)).toEqual({ iterations: 7, converged: false });
            const result = layout.advanceWithin(100000, Infinity);
            expect(result.converged).toBe(true);
            expect(layout.iteration).toBe(7 + result.iterations);
        });

        it('advanceWithin stops when the time budget runs out (after at least one iteration)', () => {
            const layout = new FRLayout(GraphGen.grid(25, 25));
            const { iterations } = layout.advanceWithin(100000, 0);
            expect(iterations).toBe(1);
        });

        it('measures its own iterations', () => {
            const layout = new FRLayout(GraphGen.grid(10, 10));
            layout.advanceBy(5);
            layout.advanceWithin(3, Infinity);
            expect(layout.timing.iterations).toBe(8);
            expect(layout.timing.lastBatchIterations).toBe(3);
            expect(layout.timing.totalMs).toBeGreaterThanOrEqual(layout.timing.lastBatchMs);
            layout.resetTiming();
            expect(layout.timing.iterations).toBe(0);
        });
    });
});
