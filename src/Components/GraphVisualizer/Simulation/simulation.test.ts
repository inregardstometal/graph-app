import { GraphGen } from 'Graph';
import { BaseCoarsening, defaultCoarseningOptions, registerCoarseningAlgorithm, type CoarseningInput } from 'Graph';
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
        expect(events.find((e) => e.type === 'structure')).toMatchObject({ reason: 'load', shared: undefined });
        h.dispose();
    });

    it('shared transport: positions go to shared memory, frames carry only state', () => {
        const { h, events } = host('shared');
        load(h);
        const loaded = events.find((e) => e.type === 'structure');
        expect(loaded?.type === 'structure' && loaded.shared).toBeInstanceOf(SharedArrayBuffer);
        const frames = events.filter((e) => e.type === 'frame');
        expect(frames.every((f) => f.type === 'frame' && !f.positions)).toBe(true);
        const reader = new SharedPositions((loaded as unknown as { shared: SharedArrayBuffer }).shared);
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

describe('coarsening in the simulation', () => {
    const loadCore = () => {
        const { listener, metrics } = recorder();
        const core = new SimulationCore(listener);
        core.load(specOf(GraphGen.grid(3, 3)), params, quietMetrics, degree);
        return { core, metrics };
    };
    const ids = (core: SimulationCore) => core.viewSpec().ids;

    it('groups a selection into one node at its centre, with stand-in edges', () => {
        const { core } = loadCore();
        const before = new Float64Array(18);
        core.writePositions(before);
        const [a, b] = ids(core);
        const version = core.structureVersion;
        core.group([a, b], []);
        expect(core.structureVersion).toBe(version + 1);
        const view = core.viewSpec();
        expect(view.ids).toHaveLength(8);
        const g = core.lastChange.created[0];
        const i = view.ids.indexOf(g);
        expect(view.nodes[i]).toMatchObject({ kind: 'group', leafCount: 2, height: 1 });
        expect(view.edges.some((e) => e.synthetic)).toBe(true);
        const after = new Float64Array(16);
        core.writePositions(after);
        expect(after[2 * i]).toBeCloseTo((before[0] + before[2]) / 2);
        expect(after[2 * i + 1]).toBeCloseTo((before[1] + before[3]) / 2);
    });

    it('takes both ends of selected edges, and ignores selections that no longer exist', () => {
        const { core } = loadCore();
        const edge = core.viewSpec().edges[0];
        core.group([], [edge.id]);
        expect(core.viewSpec().ids).toHaveLength(8);
        const version = core.structureVersion;
        core.group(['nope', 'gone'], []);
        expect(core.structureVersion).toBe(version);
    });

    it('nests, ungroups, and flattens back to the ground truth', () => {
        const { core } = loadCore();
        const truth = core.viewSpec();
        const [a, b, c] = ids(core);
        core.group([a, b], []);
        const inner = core.lastChange.created[0];
        core.group([inner, c], []);
        const outer = core.lastChange.created[0];
        expect(core.hierarchySpec().groups).toHaveLength(2);
        expect(core.viewSpec().nodes[core.viewSpec().ids.indexOf(outer)].height).toBe(2);

        core.ungroup([outer]);
        expect(ids(core)).toContain(inner);
        core.flatten();
        expect(core.viewSpec()).toEqual(truth);
        expect(core.lastChange.reason).toBe('flatten');
    });

    it('keeps running through a regroup', () => {
        const { core } = loadCore();
        core.run('continuous');
        core.advance(5, Infinity);
        const [a, b] = ids(core);
        core.group([a, b], []);
        expect(core.mode).toBe('continuous');
        expect(core.advance(5, Infinity)).toBe(5);
    });

    it('restores groups and positions on load (e.g. switching transport)', () => {
        const { core } = loadCore();
        const [a, b] = ids(core);
        core.group([a, b], []);
        const positions = new Float64Array(16);
        core.writePositions(positions);
        const copy = new SimulationCore(recorder().listener);
        copy.load(specOf(GraphGen.grid(3, 3)), params, quietMetrics, degree, positions, core.hierarchySpec());
        expect(copy.viewSpec()).toEqual(core.viewSpec());
        const out = new Float64Array(16);
        copy.writePositions(out);
        expect(Array.from(out)).toEqual(Array.from(positions));
    });

    it('runs registered coarsening algorithms by id, over several levels', () => {
        class Halves extends BaseCoarsening {
            readonly id = 'test-halves';
            readonly label = 'Halves';
            readonly description = '';
            readonly relativeCost = 1;
            readonly defaults = defaultCoarseningOptions;
            protected partition({ graph }: CoarseningInput) {
                return graph.nodes.map((_, i) => i >> 1);
            }
        }
        registerCoarseningAlgorithm(new Halves());
        const { core } = loadCore();
        core.coarsen('test-halves', undefined, { maxLevels: 2 });
        // 9 → 5 → 3
        expect(ids(core)).toHaveLength(3);
        expect(core.lastChange.levels?.map((l) => l.nodesAfter)).toEqual([5, 3]);
        expect(() => core.coarsen('no-such-algorithm')).toThrow(/Unknown coarsening/);
    });
});

describe('SimulationHost structure events', () => {
    const shared = () => {
        const events: SimEvent[] = [];
        const h = new SimulationHost('shared', { post: (e) => events.push(e) }, 50);
        h.handle({ type: 'load', graph: specOf(), params, metrics: quietMetrics, scores: { coloring: 'squeeze', priorityCost: 'crossings' }, rate: 1e6 });
        return { h, events };
    };

    it('sends the new structure, with a new shared buffer, before anything computed on it', () => {
        const { h, events } = shared();
        const first = events.find((e) => e.type === 'structure');
        events.length = 0;
        const [a, b, c] = h.core.viewSpec().ids;
        h.handle({ type: 'group', nodes: [a, b, c], edges: [] });
        const types = events.map((e) => e.type);
        expect(types.indexOf('structure')).toBeLessThan(types.indexOf('scores'));
        const structure = events.find((e) => e.type === 'structure');
        if (structure?.type !== 'structure' || first?.type !== 'structure') throw new Error('expected structure events');
        expect(structure.reason).toBe('group');
        expect(structure.graph.ids).toHaveLength(23);
        expect(structure.positions).toHaveLength(46);
        expect(structure.shared).not.toBe(first.shared);
        expect(new SharedPositions(structure.shared!).nodeCount).toBe(23);
        // Scores are for the new graph
        const scores = events.find((e) => e.type === 'scores');
        expect(scores?.type === 'scores' && scores.scores?.heat).toHaveLength(23);
        h.dispose();
    });

    it('reports a failed command as an error event instead of throwing', () => {
        const { h, events } = shared();
        events.length = 0;
        h.handle({ type: 'coarsen', algorithm: 'no-such-algorithm' });
        expect(events.find((e) => e.type === 'error')).toMatchObject({ message: expect.stringMatching(/Unknown/) });
        expect(events.some((e) => e.type === 'structure')).toBe(false);
        h.dispose();
    });
});

describe('expanding groups', () => {
    it('dissolves a group and everything nested in it, leaving other groups alone', () => {
        const core = new SimulationCore(recorder().listener);
        core.load(specOf(GraphGen.grid(3, 3)), params, quietMetrics, degree);
        const [a, b, c, d, e] = core.viewSpec().ids;
        core.group([a, b], []);
        const inner = core.lastChange.created[0];
        core.group([inner, c], []);
        const outer = core.lastChange.created[0];
        core.group([d, e], []);
        core.expand([outer]);
        expect(core.viewSpec().ids).toEqual(expect.arrayContaining([a, b, c]));
        expect(core.hierarchySpec().groups).toHaveLength(1);
    });
});

describe('stability monitoring', () => {
    it('reports a well-behaved run as stable', () => {
        const core = new SimulationCore(recorder().listener);
        core.load(specOf(GraphGen.grid(8, 8)), params, quietMetrics, degree);
        core.shuffle();
        core.run('continuous');
        // The first iterations after a shuffle really are jumpy (and may be
        // flagged); once past them, the run stays green
        const levels: string[] = [];
        for (let i = 0; i < 20; i++) {
            core.advance(20, Infinity);
            levels.push(core.snapshot().stability.level);
        }
        expect(levels.slice(5)).toEqual(levels.slice(5).map(() => 'stable'));
    });

    it('flags a run that blows up, and stops it as diverged instead of crashing', () => {
        const core = new SimulationCore(recorder().listener);
        const wild: LayoutParams = { ...params, algorithm: 'fr', coolingFactor: 1, initStepSize: 20 };
        core.load(specOf(GraphGen.grid(6, 6)), wild, quietMetrics, degree);
        core.shuffle();
        core.run('continuous');
        core.advance(40, Infinity);
        expect(core.snapshot().stability).toMatchObject({ level: 'unstable', state: 'diverging' });
        for (let i = 0; i < 100 && core.mode !== 'idle'; i++) core.advance(50, Infinity);
        // Positions eventually stop being finite; the run stops
        if (core.mode === 'idle') expect(core.status).toBe('diverged');
    });

    it('starts over after a kick, so the jump isn’t counted as instability', () => {
        const core = new SimulationCore(recorder().listener);
        core.load(specOf(GraphGen.grid(8, 8)), params, quietMetrics, degree);
        core.run('continuous');
        core.advance(30, Infinity);
        core.kick();
        expect(core.snapshot().stability.level).toBe('unknown');
    });
});
