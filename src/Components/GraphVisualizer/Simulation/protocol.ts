import type { MetricResult } from 'Graph';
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
export type SimStatus = SimMode | 'converged' | 'limit';

/** A graph by node index: nodes are 0..ids.length-1 in this order everywhere */
export interface GraphSpec {
    readonly ids: readonly string[];
    readonly edges: readonly { readonly id: string; readonly source: number; readonly target: number }[];
}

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
          /** Start from these positions (x at 2i, y at 2i + 1) rather than a grid */
          positions?: Float64Array;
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
    | { type: 'computeMetrics'; ids?: readonly string[] };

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
          type: 'loaded';
          nodeCount: number;
          /** Shared transport: positions are published here */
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
    | { type: 'metrics'; records: MetricRecords }
    | { type: 'scores'; scores: NodeScores | null }
    | { type: 'perf'; perf: SimPerf }
    | { type: 'error'; message: string };
