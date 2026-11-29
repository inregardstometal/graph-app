import type { CoarseningLevel, CoarseNodeKind, HierarchySpec, MetricResult, MultilevelOptions, StabilityReport } from 'Graph';
import type { LayoutParams } from '../params';
import type { MetricSettings } from '../Panel/metricSchedule';
import type { NodeColoring, NodeScores, PriorityCost } from '../Styling/nodeColoring';

/**
 * Messages between the UI and the simulation, wherever the simulation runs.
 * Everything here is plain data (structured-cloneable), so the same messages
 * work in-process and across a worker boundary.
 */

/** Where the simulation runs, and how positions reach the renderer */
export type Transport =
    /** Same thread as the UI; the renderer reads positions straight from the layout */
    | 'main'
    /** A worker; positions are copied into messages */
    | 'message'
    /** A worker; positions live in a SharedArrayBuffer both threads can read */
    | 'shared';

export type RunMode = 'running' | 'continuous' | 'solving';
export type SimMode = 'idle' | RunMode;
/** What the HUD shows: the mode, or why the last run stopped */
export type SimStatus = SimMode | 'converged' | 'limit' | 'diverged';

/** A graph by node index: nodes are 0..ids.length-1 in this order everywhere */
export interface GraphSpec {
    readonly ids: readonly string[];
    readonly edges: readonly { readonly id: string; readonly source: number; readonly target: number }[];
}

/**
 * The visible (possibly coarsened) graph, as the renderer draws it: node and
 * edge order match the positions everywhere
 */
export interface ViewSpec {
    readonly ids: readonly string[];
    readonly nodes: readonly {
        readonly kind: CoarseNodeKind;
        readonly label: string;
        /** Ground-truth nodes it stands for */
        readonly leafCount: number;
        /** Levels of grouping below it */
        readonly height: number;
    }[];
    readonly edges: readonly {
        readonly id: string;
        readonly source: number;
        readonly target: number;
        /** Ground-truth edges it stands for */
        readonly weight: number;
        /** A stand-in for edges hidden by grouping */
        readonly synthetic: boolean;
    }[];
}

/** Why the visible graph changed */
export type StructureReason = 'load' | 'group' | 'ungroup' | 'flatten' | 'coarsen';

/** The dynamic node coloring the simulation should compute scores for */
export interface ScoreRequest {
    readonly coloring: NodeColoring;
    readonly priorityCost: PriorityCost;
}

/** The latest result for a metric, plus its recent values */
export interface MetricRecord {
    result: MetricResult;
    /** Layout iteration the result was computed at */
    iteration: number;
    history: number[];
}

export type MetricRecords = Readonly<Record<string, MetricRecord>>;

export type SimCommand =
    | {
          type: 'load';
          graph: GraphSpec;
          params: LayoutParams;
          metrics: MetricSettings;
          scores: ScoreRequest;
          /** Target iterations per second when running (not solving) */
          rate: number;
          /**
           * Start from these positions (x at 2i, y at 2i + 1, for the visible
           * graph once `hierarchy` is applied) rather than a grid
           */
          positions?: Float64Array;
          /** Groups to restore over the ground truth `graph` */
          hierarchy?: HierarchySpec;
      }
    | { type: 'params'; params: LayoutParams }
    | { type: 'metricSettings'; settings: MetricSettings }
    | { type: 'scores'; request: ScoreRequest }
    | { type: 'rate'; iterationsPerSecond: number }
    | { type: 'run'; mode: RunMode }
    | { type: 'pause' }
    | { type: 'step' }
    | { type: 'kick' }
    | { type: 'reset' }
    | { type: 'shuffle' }
    | { type: 'reheat' }
    /** Pin a node where the pointer has it */
    | { type: 'drag'; index: number; x: number; y: number }
    | { type: 'release'; index: number }
    /** Compute these metrics now (all when omitted) */
    | { type: 'computeMetrics'; ids?: readonly string[] }
    /**
     * Coalesce a selection into one compound node: the given visible nodes
     * plus both ends of the given visible edges (by id, so a selection made
     * against an older structure can't hit the wrong nodes)
     */
    | { type: 'group'; nodes: readonly string[]; edges: readonly string[]; label?: string }
    /** Dissolve visible groups one level */
    | { type: 'ungroup'; ids: readonly string[] }
    /** Dissolve visible groups and every group inside them */
    | { type: 'expand'; ids: readonly string[] }
    /** Back to the ground-truth topology */
    | { type: 'flatten' }
    /** Run a registered coarsening algorithm, possibly over several levels */
    | {
          type: 'coarsen';
          algorithm: string;
          options?: Readonly<Record<string, unknown>>;
          levels?: Partial<MultilevelOptions>;
      };

/** Small, frequent state for the HUD (positions travel separately) */
export interface SimSnapshot {
    mode: SimMode;
    status: SimStatus;
    iteration: number;
    energy: number;
    stepSize: number;
    stale: number;
    stalePatience: number;
    details: Readonly<Record<string, number | string>>;
    /** Nodes a Monte Carlo trial is perturbing, and a key that changes with each trial */
    region: readonly number[];
    regionKey: string;
    /** How well-behaved the run's dynamics are, from every iteration */
    stability: StabilityReport;
}

/**
 * Cost of the simulation, measured where it runs and independent of the
 * frame rate: how much work it got through, not how often it was drawn.
 */
export interface SimPerf {
    /** Length of the measurement window */
    windowMs: number;
    iterations: number;
    iterationsPerSecond: number;
    /** Layout time per iteration */
    msPerIteration: number;
    /** Share of the window the simulation spent computing (layout, metrics, scores) */
    busy: number;
    /** Time spent on metrics and node scores in the window */
    metricsMs: number;
    scoresMs: number;
    /** Time spent handing positions to the UI (copying, posting, shared writes) */
    publishMs: number;
    publishes: number;
    /** Target iterations per second (Infinity when solving) */
    targetRate: number;
    transport: Transport;
}

export type SimEvent =
    | {
          /**
           * The visible graph changed (a load, or coarsening). Comes before any
           * frame, metrics or scores for the new structure.
           */
          type: 'structure';
          reason: StructureReason;
          /** Increments with each structure; matches the core's structureVersion */
          structureVersion: number;
          graph: ViewSpec;
          hierarchy: HierarchySpec;
          /** Where the visible nodes start */
          positions: Float64Array;
          /** Groups this change created (to highlight them) */
          created: readonly string[];
          /** Coarsening: what each level did */
          levels?: readonly CoarseningLevel[];
          /** Shared transport: positions are published here from now on */
          shared?: SharedArrayBuffer;
      }
    | {
          type: 'frame';
          snapshot: SimSnapshot;
          /** Message transport: the latest positions, with their version */
          positions?: Float64Array;
          version?: number;
          /** Version of the last discontinuity (kick, reset): draw it without gliding */
          snapVersion?: number;
      }
    | {
          /**
           * A multilevel layout moved to another level. While coarse, each
           * visible node's coarse node (by index), to draw the level the way
           * groups are drawn; null on the graph itself.
           */
          type: 'levelGroups';
          structureVersion: number;
          groupOf: Int32Array | null;
      }
    | { type: 'metrics'; records: MetricRecords }
    | { type: 'scores'; scores: NodeScores | null }
    | { type: 'perf'; perf: SimPerf }
    | { type: 'error'; message: string };
