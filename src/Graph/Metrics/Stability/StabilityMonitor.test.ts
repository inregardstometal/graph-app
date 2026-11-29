import { GraphGen } from '../../GraphUtils';
import { BHLayout } from '../../Layouts/ForceDirected/BarnesHut/BHLayout';
import { SpringLayout } from '../../Layouts/ForceDirected/SpringLayout';
import type { IterativeLayout } from '../../Layouts/IterativeLayout';
import { StabilityMonitor } from './StabilityMonitor';

/** Feed a sequence of energies (and optional swing / traction totals per step) */
const feed = (energies: number[], swing?: (i: number) => [number, number]) => {
    const monitor = new StabilityMonitor();
    energies.forEach((e, i) => {
        const signals = swing ? { swing: [swing(i)[0]], traction: [swing(i)[1]] } : undefined;
        monitor.record(e, signals);
    });
    return monitor.assess();
};

const range = (n: number) => Array.from({ length: n }, (_, i) => i);

describe('StabilityMonitor', () => {
    it('waits for enough iterations before judging', () => {
        expect(feed([100, 90, 80]).level).toBe('unknown');
    });

    it('calls a steady descent stable and converging', () => {
        const r = feed(range(40).map((i) => 1e6 * Math.pow(0.9, i)));
        expect(r).toMatchObject({ level: 'stable', state: 'converging' });
        expect(r.oscillation).toBeCloseTo(0);
        expect(r.trend).toBeLessThan(0);
    });

    it('calls a flat noise floor settled, however jagged', () => {
        const r = feed(range(40).map((i) => 1000 * (1 + 0.001 * (i % 2))));
        expect(r).toMatchObject({ level: 'stable', state: 'settled' });
    });

    it('flags energy that zigzags without getting anywhere', () => {
        // Odd length: starts and ends at the same level, so no net trend
        const r = feed(range(41).map((i) => (i % 2 ? 1e5 : 1e4)));
        expect(r).toMatchObject({ level: 'unstable', state: 'oscillating' });
        expect(r.oscillation).toBeGreaterThan(0.95);
    });

    it('ignores bouncing while energy falls fast', () => {
        // Down a decade every ten steps, with a bounce every other step
        const r = feed(range(40).map((i) => Math.pow(10, 6 - i / 10) * (i % 2 ? 2 : 1)));
        expect(r.level).toBe('stable');
    });

    it('flags nodes reversing direction (high swing / traction)', () => {
        const falling = range(40).map((i) => 1e6 * Math.pow(0.97, i));
        expect(feed(falling, () => [3, 1])).toMatchObject({ level: 'unstable', state: 'oscillating' });
        expect(feed(falling, () => [1.1, 1]).level).toBe('unsettled');
        expect(feed(falling, () => [0.2, 1]).level).toBe('stable');
    });

    it('only warns about energy swings while nodes keep their course', () => {
        const r = feed(
            range(41).map((i) => (i % 2 ? 1e5 : 1e4)),
            () => [0.1, 1]
        );
        expect(r.level).toBe('unsettled');
    });

    it('flags divergence: rising energy, or energy that stops being finite', () => {
        expect(feed(range(40).map((i) => Math.pow(10, i / 5)))).toMatchObject({ level: 'unstable', state: 'diverging' });
        expect(feed([...range(20).map(() => 5), NaN])).toMatchObject({ level: 'unstable', state: 'diverging' });
    });

    it('starts over after a reset', () => {
        const monitor = new StabilityMonitor();
        range(40).forEach((i) => monitor.record(i % 2 ? 1e5 : 1e4));
        monitor.reset();
        expect(monitor.assess().level).toBe('unknown');
    });
});

describe('on real layouts', () => {
    const watch = (layout: IterativeLayout, iterations: number) => {
        const monitor = new StabilityMonitor();
        for (let i = 0; i < iterations; i++) {
            layout.advanceBy(1);
            if (layout.converged) layout.wake();
            monitor.record(layout.energy, layout.nodeSignals, layout.nodeList.map((n) => n.mass));
        }
        return monitor.assess();
    };

    it('sees a well-tuned Barnes–Hut run settle', () => {
        const layout = new BHLayout(GraphGen.grid(15, 15));
        layout.randomize();
        expect(watch(layout, 400).level).toBe('stable');
    });

    it('sees an overstepping spring embedder oscillate', () => {
        const layout = new SpringLayout(GraphGen.grid(10, 10));
        layout.stepSize = 2;
        layout.maxDisplacement = 5;
        layout.randomize();
        // Oscillating, or (when the overshoot compounds) diverging: red either way
        const report = watch(layout, 200);
        expect(report.level).toBe('unstable');
        expect(report.swingRatio).toBeGreaterThan(2);
    });

    it('sees an uncooled Barnes–Hut run blow up', () => {
        const layout = new BHLayout(GraphGen.grid(10, 10));
        layout.coolingFactor = 1;
        layout.initStepSize = 4;
        layout.randomize();
        expect(watch(layout, 60)).toMatchObject({ level: 'unstable', state: 'diverging' });
    });
});
