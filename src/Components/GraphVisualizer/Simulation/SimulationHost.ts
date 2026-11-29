import { SimulationCore } from './SimulationCore';
import { SimulationLoop } from './SimulationLoop';
import { SharedPositions } from './SharedPositions';
import type { SimCommand, SimEvent, SimSnapshot, Transport } from './protocol';

/** Where the host sends events: the worker's postMessage, or a direct callback */
export interface HostPort {
    post(event: SimEvent, transfer?: Transferable[]): void;
}

/** HUD snapshots at most this often (state changes go out at once) */
const FRAME_INTERVAL_MS = 33;
/** Message transport: positions at most this often (no display needs more) */
const POSITIONS_INTERVAL_MS = 8;
/** Performance reports while running */
const PERF_INTERVAL_MS = 500;

/**
 * Runs a SimulationCore behind a command/event interface, independent of
 * where it lives. It owns the scheduling loop and decides how positions
 * reach the UI:
 * - `main`: not at all; the UI reads them from the core directly
 * - `message`: copied into a transferable array inside frame events
 * - `shared`: written into a SharedArrayBuffer after every tick
 *
 * Neither the core nor the layouts know about any of this.
 */
export class SimulationHost {
    readonly core: SimulationCore;
    readonly loop: SimulationLoop;
    private shared: SharedPositions | null = null;

    private lastFrameAt = -Infinity;
    private lastPositionsAt = -Infinity;
    private lastSnapshot: SimSnapshot | null = null;
    private publishedVersion = -1;
    private publishedStructure = 0;
    /** The multilevel level last shown (undefined: not yet told about this structure) */
    private publishedGroups: Int32Array | null | undefined = undefined;
    /**
     * While a command is handled, core events wait here, so they reach the UI
     * after the structure they belong to
     */
    private held: SimEvent[] | null = null;

    private perfStart = performance.now();
    private publishMs = 0;
    private publishes = 0;
    private wasActive = false;
    /** Playback rate for running and continuous modes (solving ignores it) */
    private userRate = 120;

    constructor(
        readonly transport: Transport,
        private readonly port: HostPort,
        tickBudgetMs: number
    ) {
        this.core = new SimulationCore({
            metrics: (records) => this.emit({ type: 'metrics', records }),
            scores: (scores) => this.emit({ type: 'scores', scores }),
        });
        this.loop = new SimulationLoop(
            {
                active: () => this.core.mode !== 'idle',
                advance: (max, deadline) => this.core.advance(max, deadline),
                afterTick: () => this.publish(false),
            },
            tickBudgetMs
        );
    }

    private emit(event: SimEvent) {
        if (this.held) this.held.push(event);
        else this.port.post(event);
    }

    handle(command: SimCommand): void {
        this.held = [];
        try {
            this.apply(command);
        } catch (error) {
            this.held.push({ type: 'error', message: error instanceof Error ? error.message : String(error) });
        } finally {
            if (this.core.structureVersion !== this.publishedStructure) this.publishStructure();
            const held = this.held;
            this.held = null;
            for (const event of held) this.port.post(event);
        }
        const { core } = this;
        // Solving runs flat out; the other modes at the playback rate
        const rate = core.mode === 'solving' ? Infinity : this.userRate;
        if (this.loop.rate !== rate) this.loop.rate = rate;
        if (core.mode !== 'idle') this.loop.wake();
        // Reflect the command in the UI straight away
        this.publish(true);
    }

    /** Hand the UI a new visible graph: its shape, starting positions, and where positions go from now on */
    private publishStructure() {
        const { core } = this;
        this.publishedStructure = core.structureVersion;
        this.shared = this.transport === 'shared' ? SharedPositions.create(core.nodeCount) : null;
        this.publishedVersion = -1;
        this.publishedGroups = undefined;
        const positions = new Float64Array(core.nodeCount * 2);
        core.writePositions(positions);
        const change = core.lastChange;
        this.port.post(
            {
                type: 'structure',
                reason: change.reason,
                structureVersion: core.structureVersion,
                graph: core.viewSpec(),
                hierarchy: core.hierarchySpec(),
                positions,
                created: change.created,
                levels: change.levels,
                shared: this.shared?.buffer,
            },
            [positions.buffer]
        );
    }

    private apply(command: SimCommand): void {
        const { core } = this;
        switch (command.type) {
            case 'load':
                this.userRate = command.rate;
                core.load(command.graph, command.params, command.metrics, command.scores, command.positions, command.hierarchy);
                break;
            case 'group':
                core.group(command.nodes, command.edges, command.label);
                break;
            case 'ungroup':
                core.ungroup(command.ids);
                break;
            case 'expand':
                core.expand(command.ids);
                break;
            case 'flatten':
                core.flatten();
                break;
            case 'coarsen':
                core.coarsen(command.algorithm, command.options, command.levels);
                break;
            case 'params':
                core.setParams(command.params);
                break;
            case 'metricSettings':
                core.setMetricSettings(command.settings);
                break;
            case 'scores':
                core.setScoreRequest(command.request);
                break;
            case 'rate':
                this.userRate = command.iterationsPerSecond;
                break;
            case 'run':
                core.run(command.mode);
                break;
            case 'pause':
                core.pause();
                break;
            case 'step':
                core.step();
                break;
            case 'kick':
                core.kick();
                break;
            case 'reset':
                core.reset();
                break;
            case 'shuffle':
                core.shuffle();
                break;
            case 'reheat':
                core.reheat();
                break;
            case 'drag':
                core.drag(command.index, command.x, command.y);
                break;
            case 'release':
                core.release(command.index);
                break;
            case 'computeMetrics':
                core.computeMetrics(command.ids);
                break;
        }
    }

    /** Hand positions and state to the UI, as often as the transport warrants */
    private publish(force: boolean) {
        const { core } = this;
        if (!core.loaded) return;
        const now = performance.now();
        const changed = core.version !== this.publishedVersion;

        // Positions
        let positions: Float64Array | undefined;
        if (changed) {
            const start = performance.now();
            if (this.transport === 'shared' && this.shared) {
                this.shared.write((target) => core.writePositions(target), core.version, core.snapVersion);
                this.publishedVersion = core.version;
                this.publishes++;
            } else if (this.transport === 'message' && (force || now - this.lastPositionsAt >= POSITIONS_INTERVAL_MS)) {
                positions = new Float64Array(core.nodeCount * 2);
                core.writePositions(positions);
                this.publishedVersion = core.version;
                this.lastPositionsAt = now;
                this.publishes++;
            } else if (this.transport === 'main') {
                // The UI reads positions from the core itself
                this.publishedVersion = core.version;
            }
            this.publishMs += performance.now() - start;
        }

        // A multilevel layout's current level, whenever it changes
        const groups = core.levelGroups;
        if (groups !== this.publishedGroups) {
            this.publishedGroups = groups;
            const groupOf = groups ? groups.slice() : null;
            this.port.post(
                { type: 'levelGroups', structureVersion: core.structureVersion, groupOf },
                groupOf ? [groupOf.buffer] : undefined
            );
        }

        // HUD state: on any change of mode or status, otherwise throttled
        const snapshot = core.snapshot();
        const stateChanged =
            !this.lastSnapshot ||
            snapshot.mode !== this.lastSnapshot.mode ||
            snapshot.status !== this.lastSnapshot.status ||
            snapshot.regionKey !== this.lastSnapshot.regionKey;
        if (positions || force || stateChanged || now - this.lastFrameAt >= FRAME_INTERVAL_MS) {
            const start = performance.now();
            this.port.post(
                {
                    type: 'frame',
                    snapshot,
                    positions,
                    version: positions ? core.version : undefined,
                    snapVersion: positions ? core.snapVersion : undefined,
                },
                positions ? [positions.buffer] : undefined
            );
            this.publishMs += performance.now() - start;
            this.lastFrameAt = now;
            this.lastSnapshot = snapshot;
        }

        this.reportPerf(now);
    }

    /** Framerate-independent cost of the simulation, every half second while it runs */
    private reportPerf(now: number) {
        const active = this.core.mode !== 'idle';
        const elapsed = now - this.perfStart;
        // Report while running, plus once when a run ends
        if (!active && !this.wasActive) {
            this.resetPerf(now);
            return;
        }
        if (active && elapsed < PERF_INTERVAL_MS) return;
        this.wasActive = active;

        const c = this.core.counters;
        this.port.post({
            type: 'perf',
            perf: {
                windowMs: elapsed,
                iterations: c.iterations,
                iterationsPerSecond: elapsed > 0 ? (c.iterations * 1000) / elapsed : 0,
                msPerIteration: c.iterations > 0 ? c.layoutMs / c.iterations : 0,
                busy: elapsed > 0 ? Math.min(1, this.loop.busyMs / elapsed) : 0,
                metricsMs: c.metricsMs,
                scoresMs: c.scoresMs,
                publishMs: this.publishMs,
                publishes: this.publishes,
                targetRate: this.core.mode === 'solving' ? Infinity : this.loop.rate,
                transport: this.transport,
            },
        });
        this.resetPerf(now);
    }

    private resetPerf(now: number) {
        this.core.resetCounters();
        this.loop.busyMs = 0;
        this.publishMs = 0;
        this.publishes = 0;
        this.perfStart = now;
    }

    dispose(): void {
        this.loop.dispose();
    }
}
