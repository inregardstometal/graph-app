import { Graph } from '../../Graphs';
import { GraphGen } from '../../GraphUtils';
import { Vec2D } from '../../../Utils';
import { BHLayout } from './BarnesHut/BHLayout';
import { ForceDirectedLayout } from './ForceDirectedLayout';
import { FRLayout } from './FRLayout';

/**
 * A layout that follows a script: each iteration's energy, and how far its
 * nodes move, so the convergence test can be driven exactly
 */
class ScriptedLayout extends ForceDirectedLayout {
    constructor(
        private readonly energyAt: (t: number) => number,
        private readonly moveAt: (t: number) => number
    ) {
        super(GraphGen.grid(3, 3));
    }
    protected accumulateForces(): void {}
    protected advance(): boolean {
        this._energy = this.energyAt(this._iteration);
        const done = this.shouldEndLayout();
        this.updateEnergy();
        if (!done) {
            const d = this.moveAt(this._iteration);
            for (const node of this.nodes) node.r.add(new Vec2D([d * this._spacing, 0]));
            this.recordMove(Math.abs(d) * this._spacing * this.nodes.length);
        }
        this._iteration++;
        this._converged = done;
        return done;
    }
}

const iterationsToConverge = (layout: ScriptedLayout, max = 2000) => {
    layout.initialize();
    for (let i = 0; i < max && !layout.advanceBy(1); i++);
    return layout.converged ? layout.iteration : Infinity;
};

describe('movement-based convergence', () => {
    it('settles an exponential convergence, which energy staleness never calls stale', () => {
        // Energy shrinks 20% every iteration; moves shrink with it
        const make = () => new ScriptedLayout((t) => 1e6 * 0.8 ** t, (t) => 0.5 * 0.9 ** t);
        expect(iterationsToConverge(make())).toBe(Infinity);
        const layout = make();
        layout.moveTolerance = 0.002;
        const its = iterationsToConverge(layout);
        // 0.5 · 0.9^t falls below 0.002 at t ≈ 53, then the patience runs out
        expect(its).toBeGreaterThan(50);
        expect(its).toBeLessThan(70);
    });

    it('settles nodes frozen in place while their energy jitters (as Barnes-Hut forces do)', () => {
        const make = () => new ScriptedLayout((t) => (t % 2 ? 44 : 40), () => 1e-6);
        expect(iterationsToConverge(make())).toBe(Infinity);
        const layout = make();
        layout.moveTolerance = 0.002;
        expect(iterationsToConverge(layout)).toBeLessThan(20);
    });

    it('settles nodes swinging back and forth in place, by net movement over a window', () => {
        // Each move is 5% of the spacing, far above the tolerance, but they cancel out
        const layout = new ScriptedLayout((t) => (t % 2 ? 44 : 40), (t) => (t % 2 ? 0.05 : -0.05));
        layout.moveTolerance = 0.002;
        expect(iterationsToConverge(layout)).toBeLessThan(40);
        // Steady drift at the same speed isn't settled
        const drifting = new ScriptedLayout((t) => (t % 2 ? 44 : 40), () => 0.05);
        drifting.moveTolerance = 0.002;
        expect(iterationsToConverge(drifting)).toBe(Infinity);
    });

    it('is off by default, and forgets movement when woken', () => {
        const layout = new FRLayout(GraphGen.grid(3, 3));
        expect(layout.moveTolerance).toBe(0);
        layout.initialize();
        layout.advanceBy(5);
        expect(Number.isFinite(layout.lastMove)).toBe(true);
        layout.wake();
        expect(layout.lastMove).toBe(Infinity);
    });

    it('settles a Barnes-Hut layout well before its iteration limit', () => {
        const layout = new BHLayout(GraphGen.randomGeometric(400, 6, { seed: 3 }));
        layout.moveTolerance = 0.002;
        layout.initialize();
        layout.randomize();
        for (let i = 0; i < 3000 && !layout.advanceBy(1); i++);
        expect(layout.converged).toBe(true);
    });
});

describe('maximum displacement', () => {
    it('caps each move at spacing × ∛mass, times the setting', () => {
        // Two heavy nodes nearly on top of each other repel enormously
        const graph = new Graph({
            nodes: [
                { data: { id: 'a', mass: 200 }, position: { x: 0, y: 0 } },
                { data: { id: 'b', mass: 200 }, position: { x: 1, y: 0 } },
                { data: { id: 'c', mass: 1 }, position: { x: 50, y: 0 } },
            ],
            edges: [{ data: { id: 'ab', source: 'a', target: 'b' } }],
        });
        const free = new FRLayout(graph);
        const capped = new FRLayout(graph);
        capped.maxDisplacement = 2;
        const moves = (layout: FRLayout) => {
            layout.initialize();
            const before = layout.nodeList.map((n) => [n.r.x, n.r.y]);
            layout.advanceBy(1);
            return layout.nodeList.map((n, i) => Math.hypot(n.r.x - before[i][0], n.r.y - before[i][1]));
        };
        const uncapped = moves(free);
        const limited = moves(capped);
        expect(Math.max(...uncapped)).toBeGreaterThan(2 * 100 * Math.cbrt(200));
        limited.forEach((d, i) => expect(d).toBeLessThanOrEqual(2 * 100 * Math.cbrt(capped.nodeList[i].mass) + 1e-9));
    });

    it('rejects non-positive limits', () => {
        expect(() => (new FRLayout(GraphGen.grid(2, 2)).maxDisplacement = 0)).toThrow(RangeError);
    });
});
