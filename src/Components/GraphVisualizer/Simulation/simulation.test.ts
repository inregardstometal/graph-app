import { GraphGen } from 'Graph';
import { defaultLayoutParams, type LayoutParams } from '../params';
import { defaultMetricSettings, type MetricSettings } from '../Panel/metricSchedule';
import { SimulationCore, type CoreListener } from './SimulationCore';
import { SimulationHost } from './SimulationHost';
import { SimulationLoop } from './SimulationLoop';
import { SharedPositions } from './SharedPositions';
import type { GraphSpec, ScoreRequest, SimEvent, Transport } from './protocol';

const specOf = (graph = GraphGen.grid(5, 5)): GraphSpec => {
    const ids = graph.nodes.map((n) => n.data.id);
    const index = new Map(ids.map((id, i) => [id, i]));
    return {
        ids,
        edges: graph.edges.map(({ data }) => ({ id: data.id, source: index.get(data.source)!, target: index.get(data.target)! })),
    };
};

const params: LayoutParams = { ...defaultLayoutParams, minIterations: 20, maxIterations: 2000 };
const quietMetrics: MetricSettings = { ...defaultMetricSettings, live: false };
const degree: ScoreRequest = { coloring: 'degree', priorityCost: 'crossings' };

const recorder = () => {
    const metrics: unknown[] = [];
    const scores: unknown[] = [];
    const listener: CoreListener = { metrics: (r) => metrics.push(r), scores: (s) => scores.push(s) };
    return { listener, metrics, scores };
};

const runToEnd = (core: SimulationCore) => {
    for (let i = 0; i < 1000 && core.mode !== 'idle'; i++) core.advance(50, Infinity);
};

describe('SimulationCore', () => {
    it('runs a layout until it converges, then stops on its own', () => {
        const core = new SimulationCore(recorder().listener);
        core.load(specOf(), params, quietMetrics, degree);
        core.run('running');
        runToEnd(core);
        expect(core.mode).toBe('idle');
        expect(core.status).toBe('converged');
        expect(core.snapshot().iteration).toBeGreaterThan(20);
    });

    it('stops at the iteration budget when it cannot converge', () => {
        const core = new SimulationCore(recorder().listener);
        core.load(specOf(), { ...params, minIterations: 1000, maxIterations: 50 }, quietMetrics, degree);
        core.run('running');
        runToEnd(core);
        expect(core.status).toBe('limit');
        expect(core.snapshot().iteration).toBe(50);
    });

    it('keeps going in continuous mode, past convergence and the budget', () => {
        const core = new SimulationCore(recorder().listener);
        core.load(specOf(), { ...params, maxIterations: 50 }, quietMetrics, degree);
        core.run('continuous');
        // A batch ends early when the layout converges; it is woken for the next
        for (let i = 0; i < 40; i++) core.advance(50, Infinity);
        expect(core.mode).toBe('continuous');
        expect(core.snapshot().iteration).toBeGreaterThan(200);
    });

    it('respects the deadline it is given', () => {
        const core = new SimulationCore(recorder().listener);
        core.load(specOf(GraphGen.grid(30, 30)), params, quietMetrics, degree);
        core.run('continuous');
        // A deadline already past still runs one iteration, and no more
        expect(core.advance(1000, performance.now() - 1)).toBe(1);
    });

    it('starts from given positions, and pins dragged nodes', () => {
        const spec = specOf();
        const positions = new Float64Array(spec.ids.length * 2).map((_, i) => i);
        const core = new SimulationCore(recorder().listener);
        core.load(spec, params, quietMetrics, degree, positions);
        const out = new Float64Array(positions.length);
        core.writePositions(out);
        expect(Array.from(out)).toEqual(Array.from(positions));

        core.drag(3, 999, -999);
        core.run('continuous');
        core.advance(20, Infinity);
        core.writePositions(out);
        expect([out[6], out[7]]).toEqual([999, -999]);
        core.release(3);
        core.advance(20, Infinity);
        core.writePositions(out);
        expect(out[6]).not.toBe(999);
    });

    it('marks jumps (kick, reset, load) with a snap version, but not ordinary iterations', () => {
        const core = new SimulationCore(recorder().listener);
        core.load(specOf(), { ...params, restartOnKick: false }, quietMetrics, degree);
        const loaded = core.snapVersion;
        core.run('continuous');
        core.advance(5, Infinity);
        expect(core.version).toBeGreaterThan(loaded);
        expect(core.snapVersion).toBe(loaded);
        core.kick();
        expect(core.snapVersion).toBe(core.version);
    });

    it('computes live metrics on their schedules, plus the overall quality', () => {
        const { listener, metrics } = recorder();
        const core = new SimulationCore(listener);
        const live: MetricSettings = { ...defaultMetricSettings, live: true, mode: 'advanced', intervals: { 'edge-crossings': 10, 'edge-length-variation': 10, stress: 1000, 'neighbourhood-preservation': 1000 } };
        core.load(specOf(), params, live, degree);
        core.run('continuous');
        core.advance(1, Infinity);
        const first = metrics.at(-1) as Record<string, { iteration: number }>;
        expect(Object.keys(first)).toEqual(expect.arrayContaining(['edge-crossings', 'stress', 'quality']));
        core.advance(12, Infinity);
        const later = metrics.at(-1) as Record<string, { iteration: number }>;
        // Cheap metrics recomputed, the expensive one not yet
        expect(later['edge-crossings'].iteration).toBe(13);
        expect(later.stress.iteration).toBe(1);
    });

    it('sends node scores for dynamic colorings, and null when going back to static', () => {
        const { listener, scores } = recorder();
        const core = new SimulationCore(listener);
        core.load(specOf(), params, quietMetrics, degree);
        expect(scores).toHaveLength(0);
        core.setScoreRequest({ coloring: 'squeeze', priorityCost: 'crossings' });
        expect((scores.at(-1) as { heat: Float64Array }).heat).toHaveLength(25);
        core.setScoreRequest(degree);
        expect(scores.at(-1)).toBeNull();
    });

    it('switches algorithm mid-run, keeping positions', () => {
        const core = new SimulationCore(recorder().listener);
        core.load(specOf(), params, quietMetrics, degree);
        core.run('continuous');
        core.advance(30, Infinity);
        const before = new Float64Array(50);
        core.writePositions(before);
        core.setParams({ ...params, algorithm: 'spectral' });
        const after = new Float64Array(50);
        core.writePositions(after);
        expect(Array.from(after)).toEqual(Array.from(before));
        core.advance(5, Infinity);
        expect(core.snapshot().stepSize).toBeNaN();
    });
});

describe('SharedPositions', () => {
    it('round-trips positions with their versions', () => {
        const shared = SharedPositions.create(3);
        shared.write((t) => t.set([1, 2, 3, 4, 5, 6]), 7, 5);
        const reader = new SharedPositions(shared.buffer);
        const out = new Float64Array(6);
        expect(reader.read(out)).toEqual({ version: 7, snapVersion: 5 });
        expect(Array.from(out)).toEqual([1, 2, 3, 4, 5, 6]);
        expect(reader.nodeCount).toBe(3);
        expect(reader.peekVersion()).toBe(7);
    });

    it('refuses to read in the middle of a write', () => {
        const shared = SharedPositions.create(1);
        shared.write((t) => {
            // A reader on another thread would see an odd sequence number here
            expect(new SharedPositions(shared.buffer).read(new Float64Array(2))).toBeNull();
            t.set([1, 1]);
        }, 1, 0);
        expect(shared.read(new Float64Array(2))).not.toBeNull();
    });
});

describe('SimulationLoop', () => {
    it('runs at roughly the target rate, on its own schedule', async () => {
        let iterations = 0;
        let active = true;
        const loop = new SimulationLoop(
            {
                active: () => active,
                advance: (max) => {
                    iterations += max;
                    return max;
                },
                afterTick: () => {},
            },
            8
        );
        loop.rate = 200;
        loop.wake();
        await new Promise((r) => setTimeout(r, 300));
        active = false;
        loop.dispose();
        // 200/s for 0.3 s ≈ 60 (timers are coarse, so allow a wide margin)
        expect(iterations).toBeGreaterThan(30);
        expect(iterations).toBeLessThan(90);
    });

    it('caps the backlog when the work cannot keep up', async () => {
        const batches: number[] = [];
        let active = true;
        const loop = new SimulationLoop(
            {
                active: () => active,
                advance: (max) => {
                    batches.push(max);
                    const end = performance.now() + 20;
                    while (performance.now() < end);
                    return 1;
                },
                afterTick: () => {},
            },
            8
        );
        loop.rate = 1000;
        loop.wake();
        await new Promise((r) => setTimeout(r, 200));
        active = false;
        loop.dispose();
        // Never asked for more than 0.25 s worth (250 iterations at 1000/s)
        expect(Math.max(...batches)).toBeLessThanOrEqual(250);
    });
});

describe('SimulationHost', () => {
    const host = (transport: Transport) => {
        const events: SimEvent[] = [];
        const h = new SimulationHost(transport, { post: (e) => events.push(e) }, 50);
        return { h, events };
    };
    const load = (h: SimulationHost) =>
        h.handle({ type: 'load', graph: specOf(), params, metrics: quietMetrics, scores: degree, rate: 1e6 });

    it('message transport: positions travel in frame events', () => {
        const { h, events } = host('message');
        load(h);
        const frame = events.find((e) => e.type === 'frame');
        expect(frame?.type === 'frame' && frame.positions?.length).toBe(50);
        expect(events.find((e) => e.type === 'loaded')).toMatchObject({ nodeCount: 25, shared: undefined });
        h.dispose();
    });

    it('shared transport: positions go to shared memory, frames carry only state', () => {
        const { h, events } = host('shared');
        load(h);
        const loaded = events.find((e) => e.type === 'loaded');
        expect(loaded?.type === 'loaded' && loaded.shared).toBeInstanceOf(SharedArrayBuffer);
        const frames = events.filter((e) => e.type === 'frame');
        expect(frames.every((f) => f.type === 'frame' && !f.positions)).toBe(true);
        const reader = new SharedPositions((loaded as { shared: SharedArrayBuffer }).shared);
        const out = new Float64Array(50);
        expect(reader.read(out)?.version).toBe(h.core.version);
        h.dispose();
    });

    it('reflects every command in a frame straight away', () => {
        const { h, events } = host('main');
        load(h);
        events.length = 0;
        h.handle({ type: 'run', mode: 'running' });
        const frame = events.find((e) => e.type === 'frame');
        expect(frame?.type === 'frame' && frame.snapshot.mode).toBe('running');
        h.handle({ type: 'pause' });
        h.dispose();
    });

    it('runs on its own and reports performance independent of frames', async () => {
        const { h, events } = host('shared');
        load(h);
        h.handle({ type: 'run', mode: 'continuous' });
        await new Promise((r) => setTimeout(r, 650));
        h.handle({ type: 'pause' });
        const perf = events.find((e) => e.type === 'perf');
        expect(perf?.type).toBe('perf');
        if (perf?.type === 'perf') {
            expect(perf.perf.iterations).toBeGreaterThan(0);
            expect(perf.perf.msPerIteration).toBeGreaterThan(0);
            expect(perf.perf.transport).toBe('shared');
        }
        h.dispose();
    });
});
