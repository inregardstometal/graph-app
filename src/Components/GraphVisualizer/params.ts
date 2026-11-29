import { BHLayout, FRLayout, GraphGen, type Graph } from 'Graph';
import type { NodeColoring, PriorityCost } from './nodeColoring';

export type Algorithm = 'fr' | 'bh';

export type GraphType = 'weakSparse' | 'grid' | 'dandelion' | 'wagonWheel' | 'dense';

export interface LayoutParams {
    algorithm: Algorithm;
    theta: number;

    C: number;
    spacing: number;
    minDist: number;

    initStepSize: number;
    coolingFactor: number;
    heatingPatience: number;

    staleThreshold: number;
    stalePatience: number;
    minIterations: number;
    maxIterations: number;

    stepsPerFrame: number;
    frameDelay: number;
    kickStrength: number;
    /** Start a run (until converged) when the graph is kicked while paused */
    restartOnKick: boolean;
}

export interface DisplayParams {
    nodeSize: number;
    edgeOpacity: number;
    showLabels: boolean;
    colorBy: NodeColoring;
    /** Quality cost that kick priority combines with motion */
    priorityCost: PriorityCost;
    autoFit: boolean;
}

/** Numeric slider definition */
export interface ParamSpec {
    label: string;
    min: number;
    max: number;
    step?: number;
    /** Map the slider logarithmically, for values spanning orders of magnitude */
    log?: boolean;
    hint: string;
    format?: (v: number) => string;
}

const fixed = (digits: number) => (v: number) => v.toFixed(digits);
const smart = (v: number) =>
    v === 0 ? '0' : Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 1 ? v.toFixed(2) : v.toPrecision(2);

export const layoutSpecs: Record<
    Exclude<keyof LayoutParams, 'algorithm' | 'restartOnKick'>,
    ParamSpec
> = {
    theta: {
        label: 'Theta (θ)',
        min: 0,
        max: 2,
        step: 0.05,
        hint: 'Barnes-Hut opening criterion. Lower is more accurate but slower; 0 is exact.',
        format: fixed(2),
    },
    C: {
        label: 'Repulsion (C)',
        min: 0.05,
        max: 50,
        log: true,
        hint: 'Relative strength of repulsion vs. attraction. Higher spreads clusters apart.',
        format: smart,
    },
    spacing: {
        label: 'Spacing',
        min: 10,
        max: 400,
        step: 1,
        hint: 'Ideal distance between connected nodes. Also sets the initial grid spacing.',
        format: fixed(0),
    },
    minDist: {
        label: 'Min distance',
        min: 0,
        max: 50,
        step: 0.5,
        hint: 'Distances are floored at this value so near-coincident nodes don’t explode apart.',
        format: fixed(1),
    },
    initStepSize: {
        label: 'Initial step',
        min: 0.01,
        max: 10,
        log: true,
        hint: 'Step size after a reset, kick, or reheat.',
        format: smart,
    },
    coolingFactor: {
        label: 'Cooling factor',
        min: 0.5,
        max: 1,
        step: 0.005,
        hint: 'Step size is multiplied by this whenever energy rises, and divided by it after a run of improvements.',
        format: fixed(3),
    },
    heatingPatience: {
        label: 'Heating patience',
        min: 1,
        max: 30,
        step: 1,
        hint: 'Consecutive energy improvements needed before the step size grows again.',
        format: fixed(0),
    },
    staleThreshold: {
        label: 'Stale threshold',
        min: 0.001,
        max: 0.25,
        log: true,
        hint: 'An iteration is stale when energy changes by less than this fraction.',
        format: (v) => `${(v * 100).toPrecision(2)}%`,
    },
    stalePatience: {
        label: 'Stale patience',
        min: 1,
        max: 100,
        step: 1,
        hint: 'Consecutive stale iterations before the layout counts as converged.',
        format: fixed(0),
    },
    minIterations: {
        label: 'Min iterations',
        min: 3,
        max: 2000,
        step: 1,
        log: true,
        hint: 'Never converge before this many iterations.',
        format: fixed(0),
    },
    maxIterations: {
        label: 'Max iterations',
        min: 50,
        max: 20000,
        step: 1,
        log: true,
        hint: 'Run (until converged) and Solve stop after this many iterations, converged or not. Continuous runs ignore it.',
        format: fixed(0),
    },
    stepsPerFrame: {
        label: 'Iterations / frame',
        min: 1,
        max: 50,
        step: 1,
        hint: 'How many physics iterations run per animation frame.',
        format: fixed(0),
    },
    frameDelay: {
        label: 'Frame delay',
        min: 0,
        max: 500,
        step: 10,
        hint: 'Slow motion: minimum time between frames.',
        format: (v) => `${v.toFixed(0)} ms`,
    },
    kickStrength: {
        label: 'Kick strength',
        min: 0.1,
        max: 20,
        log: true,
        hint: 'Size of a random kick, in multiples of spacing.',
        format: (v) => `${v.toPrecision(2)}×`,
    },
};

export const displaySpecs: Record<
    'nodeSize' | 'edgeOpacity',
    ParamSpec
> = {
    nodeSize: {
        label: 'Node size',
        min: 3,
        max: 40,
        step: 1,
        hint: 'Rendered node diameter.',
        format: (v) => `${v.toFixed(0)} px`,
    },
    edgeOpacity: {
        label: 'Edge opacity',
        min: 0.05,
        max: 1,
        step: 0.05,
        hint: 'Opacity of edges.',
        format: (v) => `${Math.round(v * 100)}%`,
    },
};

export const defaultLayoutParams: LayoutParams = {
    algorithm: 'bh',
    theta: 1.2,
    C: 1,
    spacing: 100,
    minDist: 2.5,
    initStepSize: 1,
    coolingFactor: 0.9,
    // Lower than FRLayout's default of 5: lets the step size recover sooner,
    // which noticeably improves layouts of disconnected graphs
    heatingPatience: 2,
    staleThreshold: 0.02,
    stalePatience: 10,
    // FRLayout defaults to 3, which can stop a live run within a few frames
    minIterations: 300,
    maxIterations: 3000,
    stepsPerFrame: 2,
    frameDelay: 0,
    kickStrength: 5,
    restartOnKick: true,
};

export const defaultDisplayParams: DisplayParams = {
    nodeSize: 14,
    edgeOpacity: 0.45,
    showLabels: false,
    colorBy: 'degree',
    // Located crossing tangles best in tests; local stress did no better than random
    priorityCost: 'crossings',
    autoFit: true,
};

/** Push every layout parameter onto a layout instance */
export function applyLayoutParams(layout: FRLayout, p: LayoutParams): void {
    layout.C = p.C;
    layout.spacing = p.spacing;
    layout.minDist = p.minDist;
    layout.initStepSize = p.initStepSize;
    layout.coolingFactor = p.coolingFactor;
    layout.maxCoolingExponent = p.heatingPatience;
    layout.staleThreshold = p.staleThreshold;
    layout.maxStaleIterations = p.stalePatience;
    layout.minIterations = p.minIterations;
    layout.maxIterations = p.maxIterations;
    if (layout instanceof BHLayout) {
        layout.theta = p.theta;
    }
}

export function createLayout(graph: Graph, p: LayoutParams): FRLayout {
    const layout = p.algorithm === 'bh' ? new BHLayout(graph) : new FRLayout(graph);
    applyLayoutParams(layout, p);
    return layout;
}

export const graphTypes: { value: GraphType; label: string; maxNodes: number }[] = [
    { value: 'weakSparse', label: 'Sparse random', maxNodes: 3000 },
    { value: 'grid', label: 'Grid', maxNodes: 3000 },
    { value: 'dandelion', label: 'Dandelion', maxNodes: 400 },
    { value: 'wagonWheel', label: 'Wagon wheel', maxNodes: 400 },
    { value: 'dense', label: 'Complete', maxNodes: 60 },
];

export function generateGraph(type: GraphType, nodes: number): Graph {
    switch (type) {
        case 'weakSparse':
            return GraphGen.weakSparse(nodes);
        case 'dense':
            return GraphGen.dense(nodes);
        case 'dandelion':
            return GraphGen.dandelion(nodes, 100);
        case 'wagonWheel':
            return GraphGen.wagonWheel(nodes, 100);
        case 'grid':
        default: {
            const side = Math.max(1, Math.round(Math.sqrt(nodes)));
            return GraphGen.grid(side, side);
        }
    }
}
