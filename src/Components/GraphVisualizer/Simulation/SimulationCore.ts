import {
    CompoundQualityMetric,
    Graph,
    GraphHierarchy,
    ManualGrouping,
    MonteCarloLayout,
    MultilevelLayout,
    MultilevelCoarsener,
    defaultMultilevelOptions,
    flattenPositioned,
    getCoarseningAlgorithm,
    layoutMetrics,
    positionArrayOf,
    positionMapOf,
    qualityMetric,
    ungroupPositioned,
    StabilityMonitor,
    unknownStability,
    type CoarseningLevel,
    type HierarchySpec,
    type IndexedEdge,
    type IterativeLayout,
    type MetricResult,
    type MultilevelOptions,
    type PositionMap,
} from 'Graph';
import { Vec2D } from 'Utils';
import { createLayout, applyLayoutParams, layoutMatches, switchLayout, type LayoutParams } from '../params';
import { dueMetricIds, liveMetricIds, qualityFor, type MetricSettings } from '../Panel/metricSchedule';
import { computeNodeScores, isDynamicColoring, type NodeScores } from '../Styling/nodeColoring';
import type {
    GraphSpec,
    MetricRecord,
    MetricRecords,
    RunMode,
    ScoreRequest,
    SimMode,
    SimSnapshot,
    SimStatus,
    StructureReason,
    ViewSpec,
} from './protocol';

/** Values kept for each metric's history chart */
export const METRIC_HISTORY = 120;
/** Node scores refresh at most this often, and less often if computing them is slow */
const SCORE_MIN_INTERVAL_MS = 150;
const SCORE_COST_MULTIPLIER = 8;

/** Results the core produces as it goes, besides positions and snapshots */
export interface CoreListener {
    metrics(records: MetricRecords): void;
    scores(scores: NodeScores | null): void;
}

/** The last change to the visible graph */
export interface StructureChange {
    reason: StructureReason;
    /** Groups it created */
    created: string[];
    levels?: CoarseningLevel[];
}

/** Work done since the counters were last reset */
export interface CoreCounters {
    iterations: number;
    layoutMs: number;
    metricsMs: number;
    scoresMs: number;
}

/**
 * The simulation itself, with no notion of threads, timers or messages: a
 * layout plus everything that runs alongside it (run modes and stopping
 * rules, live metrics on their schedules, node scores, dragged nodes).
 *
 * Everything is synchronous. Something else decides when to call
 * {@link advance} and how to get results to the UI; see SimulationHost.
 */
export class SimulationCore {
    private layout: IterativeLayout | null = null;
    /** The visible graph, as the layout sees it */
    private graph: Graph | null = null;
    /** Ground truth plus groups; the visible graph is its view */
    private hierarchy: GraphHierarchy | null = null;
    private _structureVersion = 0;
    private _lastChange: StructureChange = { reason: 'load', created: [] };
    private edges: IndexedEdge[] = [];
    private params: LayoutParams | null = null;
    private metricSettings: MetricSettings | null = null;
    private scoreRequest: ScoreRequest | null = null;
    private records: Record<string, MetricRecord> = {};
    private hadScores = false;

    private _mode: SimMode = 'idle';
    private _status: SimStatus = 'idle';
    /** Iteration the current run started at, for the iteration budget */
    private runStart = 0;
    /** Dragged nodes, pinned where the pointer has them */
    private grabbed = new Map<number, { x: number; y: number }>();

    /** Bumped whenever positions change; snapVersion marks jumps not to animate */
    private _version = 0;
    private _snapVersion = 0;

    /** Watches every iteration for oscillation and divergence */
    private readonly stability = new StabilityMonitor();
    private stabilityEpoch = -1;
    private masses: Float64Array = new Float64Array(0);

    private lastScoreAt = -Infinity;
    private lastScoreMs = 0;

    readonly counters: CoreCounters = { iterations: 0, layoutMs: 0, metricsMs: 0, scoresMs: 0 };

    constructor(private readonly listener: CoreListener) {}

    get mode() {
        return this._mode;
    }
    get status() {
        return this._status;
    }
    get version() {
        return this._version;
    }
    get snapVersion() {
        return this._snapVersion;
    }
    get nodeCount() {
        return this.layout?.nodeList.length ?? 0;
    }
    get loaded() {
        return this.layout !== null;
    }
    /** Bumped whenever the visible graph changes (load, grouping) */
    get structureVersion() {
        return this._structureVersion;
    }
    /** A multilevel layout's current coarse level: each visible node's coarse node, or null */
    get levelGroups(): Int32Array | null {
        return this.layout instanceof MultilevelLayout ? this.layout.levelGroups : null;
    }
    get lastChange(): Readonly<StructureChange> {
        return this._lastChange;
    }

    resetCounters(): void {
        this.counters.iterations = 0;
        this.counters.layoutMs = 0;
        this.counters.metricsMs = 0;
        this.counters.scoresMs = 0;
    }

    /*
        SETUP
    */
    /**
     * Load a ground-truth graph, optionally with groups over it and starting
     * positions for the resulting visible graph
     */
    load(
        spec: GraphSpec,
        params: LayoutParams,
        metrics: MetricSettings,
        scores: ScoreRequest,
        positions?: Float64Array,
        hierarchy?: HierarchySpec
    ) {
        this.params = params;
        this.metricSettings = metrics;
        this.scoreRequest = scores;
        try {
            this.hierarchy = new GraphHierarchy(spec, hierarchy);
        } catch {
            // Groups that don't fit this graph: start from the ground truth
            this.hierarchy = new GraphHierarchy(spec);
        }
        this.layout = null;
        this._mode = 'idle';
        this._status = 'idle';
        this.rebuild({ reason: 'load', created: [] }, positions);
    }

    /**
     * Build a layout for the hierarchy's current view, starting from the given
     * positions (a grid when there are none). A run in progress carries on.
     */
    private rebuild(change: StructureChange, positions?: Float64Array) {
        const hierarchy = this.hierarchy;
        const params = this.params;
        if (!hierarchy || !params) return;
        const view = hierarchy.view();
        // Nodes in view order, so index i is the same node on both sides.
        // Groups carry their size and stand-in edges their weight, for layouts
        // that account for them.
        this.graph = new Graph({
            nodes: view.nodes.map((n) => ({ data: { id: n.id, mass: n.leafCount } })),
            edges: view.edges.map((e) => ({
                data: { id: e.id, source: view.ids[e.source], target: view.ids[e.target], weight: e.weight },
            })),
        });
        this.edges = view.edges.map((e) => [e.source, e.target] as IndexedEdge);

        const previous = this.layout;
        const layout = createLayout(this.graph, params);
        layout.initialize();
        if (positions && positions.length === layout.nodeList.length * 2) {
            layout.nodeList.forEach((node, i) => {
                node.r = new Vec2D([positions[2 * i], positions[2 * i + 1]]);
            });
            layout.adoptPositions();
            // Carry on gently from where the previous structure was
            if (previous) layout.warmStartFrom(previous);
        }
        this.layout = layout;
        this.watch(layout);
        this.runStart = 0;
        this.configureObjective();

        this.records = {};
        this.grabbed.clear();
        this._structureVersion++;
        this._lastChange = change;
        this.snap();
        if (this.metricSettings?.live && change.reason !== 'load') {
            this.computeMetrics(liveMetricIds(this.metricSettings));
        } else {
            this.listener.metrics(this.records);
        }
        this.refreshScores();
    }

    /*
        COARSENING
    */
    /** The visible graph, for the renderer */
    viewSpec(): ViewSpec {
        const view = this.hierarchy?.view();
        if (!view) return { ids: [], nodes: [], edges: [] };
        return {
            ids: view.ids,
            nodes: view.nodes.map(({ kind, label, leafCount, height }) => ({ kind, label, leafCount, height })),
            edges: view.edges.map(({ id, source, target, weight, synthetic }) => ({ id, source, target, weight, synthetic })),
        };
    }

    hierarchySpec(): HierarchySpec {
        return this.hierarchy?.toSpec() ?? { groups: [] };
    }

    /**
     * Edit the hierarchy, then rebuild if the visible graph changed. The edit
     * gets current positions by id, and places the nodes it adds or uncovers.
     */
    private restructure(
        reason: StructureReason,
        edit: (hierarchy: GraphHierarchy, positions: PositionMap) => Omit<StructureChange, 'reason'> | null
    ) {
        const hierarchy = this.hierarchy;
        if (!hierarchy || !this.layout) return;
        const before = hierarchy.view();
        const xy = new Float64Array(before.ids.length * 2);
        this.writePositions(xy);
        const positions = positionMapOf(before.ids, xy);
        const change = edit(hierarchy, positions);
        if (!change) return;
        this.rebuild({ reason, ...change }, positionArrayOf(hierarchy.view().ids, positions));
    }

    /** Coalesce the selected visible nodes, plus both ends of the selected edges, into one group */
    group(nodeIds: readonly string[], edgeIds: readonly string[], label?: string): void {
        this.restructure('group', (hierarchy, positions) => {
            const view = hierarchy.view();
            const nodeIndex = new Map(view.ids.map((id, i) => [id, i]));
            const edgeIndex = new Map(view.edges.map((e, i) => [e.id, i]));
            const nodes = nodeIds.map((id) => nodeIndex.get(id)).filter((i): i is number => i !== undefined);
            const edges = edgeIds.map((id) => edgeIndex.get(id)).filter((i): i is number => i !== undefined);
            const levels = new MultilevelCoarsener(new ManualGrouping(), { maxLevels: 1, minNodes: 1, minReduction: 0 }).run(
                hierarchy,
                positions,
                { nodes, edges, name: label }
            );
            return levels.length ? { created: levels.flatMap((l) => l.groups) } : null;
        });
    }

    /** Dissolve visible groups one level, laying their children back out around them */
    ungroup(ids: readonly string[]): void {
        this.restructure('ungroup', (hierarchy, positions) => {
            const targets = ids.filter((id) => hierarchy.isGroup(id) && hierarchy.isRoot(id));
            for (const id of targets) ungroupPositioned(hierarchy, id, positions, this.params?.spacing);
            return targets.length ? { created: [] } : null;
        });
    }

    /** Dissolve visible groups and every group nested inside them */
    expand(ids: readonly string[]): void {
        this.restructure('ungroup', (hierarchy, positions) => {
            let frontier = ids.filter((id) => hierarchy.isGroup(id) && hierarchy.isRoot(id));
            if (frontier.length === 0) return null;
            while (frontier.length > 0) {
                const next: string[] = [];
                for (const id of frontier) {
                    for (const child of ungroupPositioned(hierarchy, id, positions, this.params?.spacing)) {
                        if (hierarchy.isGroup(child)) next.push(child);
                    }
                }
                frontier = next;
            }
            return { created: [] };
        });
    }

    /** Back to the ground-truth topology */
    flatten(): void {
        this.restructure('flatten', (hierarchy, positions) => {
            if (hierarchy.isFlat) return null;
            flattenPositioned(hierarchy, positions, this.params?.spacing);
            return { created: [] };
        });
    }

    /** Run a registered coarsening algorithm over one or more levels */
    coarsen(algorithmId: string, options?: Readonly<Record<string, unknown>>, levels?: Partial<MultilevelOptions>): void {
        const algorithm = getCoarseningAlgorithm(algorithmId);
        if (!algorithm) throw new Error(`Unknown coarsening algorithm: ${algorithmId}`);
        this.restructure('coarsen', (hierarchy, positions) => {
            const done = new MultilevelCoarsener(algorithm, { ...defaultMultilevelOptions, ...levels }).run(
                hierarchy,
                positions,
                options
            );
            return done.length ? { created: done.flatMap((l) => l.groups), levels: done } : null;
        });
    }

    setParams(params: LayoutParams): void {
        this.params = params;
        const layout = this.layout;
        if (!layout || !this.graph) return;
        if (!layoutMatches(layout, params)) {
            // Switch algorithm mid-run, carrying positions (and state, where
            // the algorithms share it) across
            this.layout = switchLayout(layout, this.graph, params);
            this.watch(this.layout);
            this.configureObjective();
            this.layout.wake();
            return;
        }
        applyLayoutParams(layout, params);
        // A parameter change can un-converge the layout
        layout.wake();
    }

    setMetricSettings(settings: MetricSettings): void {
        const previous = this.metricSettings;
        this.metricSettings = settings;
        this.configureObjective();
        if (settings.live && !previous?.live) {
            // Show values straight away when live updates are switched on
            this.computeMetrics(liveMetricIds(settings));
        } else if (previous && (settings.weights !== previous.weights || settings.excluded !== previous.excluded)) {
            // Reweigh the quality from the results already computed
            this.withQuality(false);
            this.listener.metrics({ ...this.records });
        }
    }

    setScoreRequest(request: ScoreRequest): void {
        this.scoreRequest = request;
        this.refreshScores();
    }

    /** Monte Carlo optimizes the overall quality as configured in the metrics panel */
    private configureObjective() {
        if (this.layout instanceof MonteCarloLayout && this.metricSettings) {
            this.layout.objective = qualityFor(this.metricSettings);
        }
    }

    /*
        ACTIONS
    */
    run(mode: RunMode): void {
        if (!this.layout) return;
        this._mode = mode;
        this._status = mode;
        this.runStart = this.layout.iteration;
        this.layout.wake();
    }

    pause(): void {
        this._mode = 'idle';
        this._status = 'idle';
    }

    step(): void {
        const layout = this.layout;
        if (!layout) return;
        this.pause();
        layout.wake();
        this.counters.iterations += layout.advanceWithin(1, Infinity).iterations;
        this.counters.layoutMs += layout.timing.lastBatchMs;
        this.pinGrabbed();
        this._version++;
        this.refreshScores();
    }

    /** Random kick. Restarts a paused run if the parameters say so. */
    kick(): void {
        const layout = this.layout;
        if (!layout || !this.params) return;
        // Also wakes the layout and resets its step size, so a run in
        // progress carries on from the kicked positions
        layout.randomKick(this.params.kickStrength * layout.spacing);
        this.snap();
        this.refreshScores();
        if (this._mode === 'idle' && this.params.restartOnKick) this.run('running');
    }

    reset(): void {
        this.layout?.initialize();
        this.pause();
        this.snap();
        this.refreshScores();
    }

    shuffle(): void {
        this.layout?.randomize();
        this.snap();
        this.refreshScores();
    }

    reheat(): void {
        this.layout?.reheat();
    }

    drag(index: number, x: number, y: number): void {
        this.grabbed.set(index, { x, y });
        this.pinGrabbed();
        this._version++;
    }

    release(index: number): void {
        this.grabbed.delete(index);
        this.layout?.wake();
        this.refreshScores();
    }

    /*
        RUNNING
    */
    /**
     * Run up to `maxIterations` iterations, stopping at `deadline`
     * (performance.now() time), then do whatever is due: live metrics, node
     * scores, stopping rules.
     * @returns the number of iterations run
     */
    advance(maxIterations: number, deadline: number): number {
        const layout = this.layout;
        if (!layout || this._mode === 'idle' || maxIterations <= 0) return 0;

        // Running and solving stop at the layout's iteration budget
        const bounded = this._mode !== 'continuous';
        const left = bounded ? layout.iterationBudget - (layout.iteration - this.runStart) : Infinity;
        let batch: { iterations: number; converged: boolean };
        try {
            batch = layout.advanceWithin(Math.max(0, Math.min(maxIterations, left)), Math.max(0, deadline - performance.now()));
        } catch {
            // Positions blew up (non-finite): stop rather than crash
            this.stability.record(NaN);
            this._mode = 'idle';
            this._status = 'diverged';
            return 0;
        }
        const { iterations, converged } = batch;
        this.counters.iterations += iterations;
        this.counters.layoutMs += layout.timing.lastBatchMs;

        if (iterations > 0) {
            this.pinGrabbed();
            this._version++;
            this.runLiveMetrics();
            this.maybeRefreshScores();
        }

        if (this._mode === 'continuous') {
            if (converged) layout.wake();
        } else if (converged) {
            this.stop('converged');
        } else if (layout.iteration - this.runStart >= layout.iterationBudget) {
            this.stop('limit');
        }
        return iterations;
    }

    private stop(status: SimStatus) {
        this._mode = 'idle';
        this._status = status;
        // One final measurement of where the layout came to rest
        if (this.metricSettings?.live) this.computeMetrics(liveMetricIds(this.metricSettings));
        this.refreshScores();
    }

    /** Hold dragged nodes where the pointer has them */
    private pinGrabbed() {
        const nodes = this.layout?.nodeList;
        if (!nodes) return;
        for (const [i, { x, y }] of this.grabbed) {
            const node = nodes[i];
            if (!node) continue;
            node.r = new Vec2D([x, y]);
            node.v = new Vec2D();
        }
    }

    private snap() {
        this._version++;
        this._snapVersion = this._version;
        // A jump in positions isn't instability
        this.stability.reset();
    }

    /** Feed every iteration of a layout to the stability monitor */
    private watch(layout: IterativeLayout) {
        this.stability.reset();
        this.stabilityEpoch = layout.epoch;
        this.masses = Float64Array.from(layout.nodeList, (n) => n.mass);
        layout.onIteration = () => {
            if (layout.epoch !== this.stabilityEpoch) {
                this.stabilityEpoch = layout.epoch;
                this.stability.reset();
                this.masses = Float64Array.from(layout.nodeList, (n) => n.mass);
            }
            const signals = layout.nodeSignals;
            this.stability.record(layout.energy, signals && signals.swing.length === this.masses.length ? signals : null, this.masses);
        };
    }

    /*
        METRICS AND SCORES
    */
    private runLiveMetrics() {
        const settings = this.metricSettings;
        const layout = this.layout;
        if (!settings?.live || !layout) return;
        const last: Record<string, number | undefined> = {};
        for (const metric of layoutMetrics) last[metric.id] = this.records[metric.id]?.iteration;
        const due = dueMetricIds(settings, last, layout.iteration);
        if (due.length > 0) this.computeMetrics(due);
    }

    /** Evaluate the given metrics (all by default) on the current positions */
    computeMetrics(ids?: readonly string[]): void {
        const layout = this.layout;
        if (!layout) return;
        const start = performance.now();
        // The layout's live nodes satisfy the metric input directly
        const input = { nodes: layout.nodeList, edges: this.edges };
        for (const metric of layoutMetrics) {
            if (ids !== undefined && !ids.includes(metric.id)) continue;
            const result = metric.evaluate(input);
            const previous = this.records[metric.id]?.history ?? [];
            this.records[metric.id] = {
                result,
                iteration: layout.iteration,
                history: [...previous.slice(-(METRIC_HISTORY - 1)), result.value],
            };
        }
        this.withQuality(true);
        this.counters.metricsMs += performance.now() - start;
        this.listener.metrics({ ...this.records });
    }

    /**
     * Recombine the overall quality from the latest result of each metric
     * (computed on their own schedules), appending to its history if asked
     */
    private withQuality(append: boolean) {
        const settings = this.metricSettings;
        if (!settings) return;
        const results: Record<string, MetricResult | undefined> = {};
        for (const metric of layoutMetrics) results[metric.id] = this.records[metric.id]?.result;
        const combined = qualityFor(settings).combine(results);
        if (!combined) {
            delete this.records[qualityMetric.id];
            return;
        }
        const result = CompoundQualityMetric.toResult(combined);
        const history = this.records[qualityMetric.id]?.history ?? [];
        this.records[qualityMetric.id] = {
            result,
            iteration: this.layout?.iteration ?? 0,
            history: append
                ? [...history.slice(-(METRIC_HISTORY - 1)), result.value]
                : history.length > 0
                  ? [...history.slice(0, -1), result.value]
                  : [result.value],
        };
    }

    /** Recompute per-node scores for the requested coloring */
    refreshScores(): void {
        const layout = this.layout;
        const request = this.scoreRequest;
        if (!layout || !request) return;
        if (!isDynamicColoring(request.coloring)) {
            if (this.hadScores) this.listener.scores(null);
            this.hadScores = false;
            return;
        }
        const scores = computeNodeScores(request.coloring, request.priorityCost, layout, {
            nodes: layout.nodeList,
            edges: this.edges,
        });
        this.lastScoreAt = performance.now();
        this.lastScoreMs = scores?.elapsedMs ?? 0;
        this.counters.scoresMs += this.lastScoreMs;
        this.hadScores = scores !== null;
        this.listener.scores(scores);
    }

    /** Refresh node scores if the coloring is dynamic and the throttle allows */
    private maybeRefreshScores() {
        if (!this.scoreRequest || !isDynamicColoring(this.scoreRequest.coloring)) return;
        const wait = Math.max(SCORE_MIN_INTERVAL_MS, this.lastScoreMs * SCORE_COST_MULTIPLIER);
        if (performance.now() - this.lastScoreAt >= wait) this.refreshScores();
    }

    /*
        OUTPUT
    */
    snapshot(): SimSnapshot {
        const layout = this.layout;
        const region = layout instanceof MonteCarloLayout ? [...layout.region] : [];
        return {
            mode: this._mode,
            status: this._status,
            iteration: layout?.iteration ?? 0,
            energy: layout?.energy ?? 0,
            stepSize: layout?.stepSize ?? NaN,
            stale: layout?.staleIterations ?? 0,
            stalePatience: layout?.maxStaleIterations ?? 0,
            details: layout ? { ...layout.details } : {},
            region,
            regionKey: layout instanceof MonteCarloLayout ? `${layout.proposals}:${region.length}` : '',
            stability: layout ? this.stability.assess() : unknownStability,
        };
    }

    /** Copy positions into `target` (x at 2i, y at 2i + 1) */
    writePositions(target: Float64Array): void {
        const nodes = this.layout?.nodeList;
        if (!nodes) return;
        const n = Math.min(nodes.length, target.length >> 1);
        for (let i = 0; i < n; i++) {
            target[2 * i] = nodes[i].r.x;
            target[2 * i + 1] = nodes[i].r.y;
        }
    }
}
