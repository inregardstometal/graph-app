import { MonteCarloLayout } from './MonteCarloLayout';
import { randomTargeting, squeezeTargeting, metricTargeting, type TargetingContext } from './NodeTargeting';
import { BHLayout } from '../BarnesHut/BHLayout';
import { GraphGen } from '../../../GraphUtils';
import { BaseLayoutMetric, type MetricResult } from '../../../Metrics/Core/LayoutMetric';
import { indexEdges, type MetricInput } from '../../../Metrics/Core/MetricInput';
import { EdgeCrossingsMetric } from '../../../Metrics/Quality/EdgeCrossings';

/** Objective that scores each evaluation lower than the last, recording the first positions */
class WorseEveryTime extends BaseLayoutMetric {
    readonly id = 'worse';
    readonly name = 'Worse every time';
    readonly description = '';
    readonly better = 'higher' as const;
    readonly complexity = 'O(1)';
    readonly relativeCost = 0;
    calls = 0;
    firstPositions: [number, number][] = [];
    protected compute(input: MetricInput): Omit<MetricResult, 'elapsedMs'> {
        if (this.calls === 0) this.firstPositions = input.nodes.map((n) => [n.r.x, n.r.y]);
        return { value: -this.calls++, normalized: null, details: {} };
    }
}

const quick = (layout: MonteCarloLayout) => {
    layout.minIterations = 50;
    layout.maxIterations = 500;
    layout.trialIterations = 80;
    layout.maxAttempts = 6;
    layout.patience = 6;
    return layout;
};

describe('MonteCarloLayout', () => {
    it('finishes after its attempts, converged, on its best layout', () => {
        const layout = quick(new MonteCarloLayout(GraphGen.grid(6, 6)));
        layout.randomize();
        const converged = layout.advanceBy(layout.iterationBudget);
        expect(converged).toBe(true);
        expect(layout.phase).toBe('done');
        expect(layout.attempts).toBeLessThanOrEqual(6);
        expect(layout.bestScore).toBeGreaterThanOrEqual(layout.currentScore);
        expect(layout.region).toHaveLength(0);
        // Done stays done until woken
        expect(layout.advanceBy(10)).toBe(true);
    });

    it('rejects worse trials at zero temperature and restores the layout exactly', () => {
        const layout = quick(new MonteCarloLayout(GraphGen.grid(5, 5)));
        const objective = new WorseEveryTime();
        layout.objective = objective;
        layout.initialTemperature = 0;
        layout.randomize();
        layout.advanceBy(layout.iterationBudget);
        expect(layout.accepted).toBe(0);
        expect(layout.lastOutcome).toBe('rejected');
        expect(layout.attempts).toBe(6);
        // Ends on the first settled layout, exactly
        layout.nodeList.forEach((node, i) => {
            expect(node.r.x).toBe(objective.firstPositions[i][0]);
            expect(node.r.y).toBe(objective.firstPositions[i][1]);
        });
    });

    it('keeps a worse trial sometimes when the temperature is high', () => {
        const layout = quick(new MonteCarloLayout(GraphGen.grid(4, 4)));
        layout.objective = new WorseEveryTime();
        // Each trial loses 1: exp(−1 / 1e6) ≈ 1, so practically always kept
        layout.initialTemperature = 1e6;
        layout.temperatureDecay = 1;
        layout.randomize();
        layout.advanceBy(layout.iterationBudget);
        expect(layout.accepted).toBeGreaterThan(0);
        expect(layout.lastOutcome).toBe('accepted');
    });

    it('stops early when patience runs out', () => {
        const layout = quick(new MonteCarloLayout(GraphGen.grid(4, 4)));
        layout.objective = new WorseEveryTime();
        layout.initialTemperature = 0;
        layout.maxAttempts = 50;
        layout.patience = 3;
        layout.randomize();
        layout.advanceBy(layout.iterationBudget);
        expect(layout.attempts).toBe(3);
    });

    it('perturbs a connected region within the hop limit and size cap', () => {
        const layout = quick(new MonteCarloLayout(GraphGen.grid(10, 10)));
        layout.regionHops = 1;
        layout.randomize();
        while (layout.phase !== 'trial') layout.advanceBy(1);
        // Grid: a node and its (up to 4) neighbours
        expect(layout.region.length).toBeGreaterThan(0);
        expect(layout.region.length).toBeLessThanOrEqual(5);

        layout.regionHops = 50;
        layout.maxRegionFraction = 0.1;
        const internals = layout as unknown as { regionAround(seed: number): number[] };
        expect(internals.regionAround(0)).toHaveLength(10);
    });

    it('starts a new search after a kick, or when a finished search is woken', () => {
        const layout = quick(new MonteCarloLayout(GraphGen.grid(4, 4)));
        layout.randomize();
        layout.advanceBy(layout.iterationBudget);
        expect(layout.phase).toBe('done');
        layout.wake();
        expect(layout.phase).toBe('settling');
        expect(layout.attempts).toBe(0);
        layout.advanceBy(layout.iterationBudget);
        layout.randomKick();
        expect(layout.phase).toBe('settling');
    });

    it('takes state from a Barnes-Hut layout and budgets for its trials', () => {
        const graph = GraphGen.grid(4, 4);
        const bh = new BHLayout(graph);
        bh.advanceBy(30);
        const layout = new MonteCarloLayout(graph);
        layout.copyStateFrom(bh);
        expect(layout.iteration).toBe(30);
        expect(layout.phase).toBe('settling');
        expect(layout.iterationBudget).toBe(layout.maxIterations + layout.maxAttempts * layout.trialIterations);
        expect(Object.keys(layout.details)).toContain('Phase');
    });
});

describe('node targeting', () => {
    const context = (): TargetingContext => {
        const layout = new BHLayout(GraphGen.weakSparse(30));
        layout.advanceBy(50);
        const nodes = layout.nodeList;
        const edges = indexEdges(
            nodes.map((n) => n.id),
            layout.snapshot().edges.map((e) => e.data)
        );
        return { input: { nodes, edges }, signals: layout.nodeSignals, adjacency: nodes.map(() => []) };
    };

    it('every strategy gives one finite priority per node', () => {
        const ctx = context();
        for (const targeting of [squeezeTargeting, randomTargeting, metricTargeting(new EdgeCrossingsMetric())]) {
            const p = targeting.priorities(ctx);
            expect(p).toHaveLength(30);
            for (const v of p) expect(Number.isFinite(v)).toBe(true);
        }
        expect(new Set(randomTargeting.priorities(ctx)).size).toBe(1);
    });

    it('squeeze ranks the most balanced (cancelled) nodes highest', () => {
        const ctx = context();
        const p = squeezeTargeting.priorities(ctx);
        const top = p.indexOf(Math.max(...p));
        expect(ctx.signals.balance[top]).toBe(Math.min(...ctx.signals.balance));
    });
});
