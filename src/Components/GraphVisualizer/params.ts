import {
    BHLayout,
    DegreeNormalizedLayout,
    EdgeCrossingsMetric,
    ForceDirectedLayout,
    FRLayout,
    GraphGen,
    LaplacianLayout,
    MonteCarloLayout,
    SpectralLayout,
    SpringLayout,
    metricTargeting,
    randomTargeting,
    squeezeTargeting,
    type Graph,
    type IterativeLayout,
    type MonteCarloMove,
    type NodeTargeting,
} from 'Graph';
import type { ParamSpec } from '../UI/controls';
import type { NodeColoring, PriorityCost } from './Styling/nodeColoring';
import type { RendererKind } from './Rendering/GraphView';

export type Algorithm = 'bh' | 'fr' | 'mc' | 'spring' | 'spectral';

export type SpectralKind = 'koren' | 'hall';

export type TargetingKind = 'squeeze' | 'crossings' | 'random';

export type GraphType = 'weakSparse' | 'grid' | 'dandelion' | 'wagonWheel' | 'dense';

export interface LayoutParams {
    algorithm: Algorithm;
    theta: number;

    /** Monte Carlo search */
    mcAttempts: number;
    mcPatience: number;
    mcRegionHops: number;
    mcKickSize: number;
    mcTemperature: number;
    mcTrialIterations: number;
    mcTargeting: TargetingKind;
    mcMove: MonteCarloMove;

    /** Eades' spring embedder (its repulsion is C) */
    springAttraction: number;
    springStep: number;

    spectralKind: SpectralKind;
    spectralTolerance: number;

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
    kickStrength: number;
    /** Start a run (until converged) when the graph is kicked while paused */
    restartOnKick: boolean;
}

export interface DisplayParams {
    renderer: RendererKind;
    nodeSize: number;
    edgeOpacity: number;
    showLabels: boolean;
    colorBy: NodeColoring;
    /** Quality cost that kick priority combines with motion */
    priorityCost: PriorityCost;
    autoFit: boolean;
}

const fixed = (digits: number) => (v: number) => v.toFixed(digits);
const smart = (v: number) =>
    v === 0 ? '0' : Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 1 ? v.toFixed(2) : v.toPrecision(2);

export const layoutSpecs: Record<
    Exclude<keyof LayoutParams, 'algorithm' | 'restartOnKick' | 'mcTargeting' | 'mcMove' | 'spectralKind'>,
    ParamSpec
> = {
    mcAttempts: {
        label: 'Trials',
        min: 1,
        max: 300,
        step: 1,
        log: true,
        hint: 'Maximum number of perturb-and-resettle trials in one search.',
        format: fixed(0),
    },
    mcPatience: {
        label: 'Patience',
        min: 1,
        max: 100,
        step: 1,
        log: true,
        hint: 'Stop after this many trials in a row without a new best layout.',
        format: fixed(0),
    },
    mcRegionHops: {
        label: 'Region radius',
        min: 0,
        max: 6,
        step: 1,
        hint: 'Each trial perturbs the chosen node and everything within this many hops (capped at a quarter of the graph).',
        format: (v) => `${v.toFixed(0)} hop${v === 1 ? '' : 's'}`,
    },
    mcKickSize: {
        label: 'Jitter size',
        min: 0.1,
        max: 10,
        log: true,
        hint: 'How far jitter moves can throw nodes, in multiples of spacing.',
        format: (v) => `${v.toPrecision(2)}×`,
    },
    mcTemperature: {
        label: 'Temperature',
        min: 0,
        max: 0.1,
        step: 0.001,
        hint: 'How willing the search is to keep a worse layout, in overall-quality units. A trial that loses Δ is kept with probability exp(−Δ / T). Falls by 10% after each trial. 0 keeps only improvements.',
        format: fixed(3),
    },
    mcTrialIterations: {
        label: 'Trial length cap',
        min: 20,
        max: 2000,
        step: 1,
        log: true,
        hint: 'A trial is scored once it converges, or after this many iterations.',
        format: fixed(0),
    },
    springAttraction: {
        label: 'Spring strength (c₁)',
        min: 0.1,
        max: 10,
        log: true,
        hint: 'Eades’ logarithmic spring: c₁ · L · log(d / L) along each edge.',
        format: smart,
    },
    springStep: {
        label: 'Step (c₄)',
        min: 0.005,
        max: 0.5,
        log: true,
        hint: 'Fraction of the net force applied as movement each iteration. Eades used 0.1.',
        format: smart,
    },
    spectralTolerance: {
        label: 'Tolerance',
        min: 1e-8,
        max: 0.1,
        log: true,
        hint: 'Converged once the eigenvector residual falls below this. 1e-3 already looks exact.',
        format: (v) => v.toExponential(0),
    },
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
        hint: 'How many physics iterations run per animation frame at 1× playback speed.',
        format: fixed(0),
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
    mcAttempts: 40,
    mcPatience: 15,
    mcRegionHops: 2,
    mcKickSize: 1.5,
    mcTemperature: 0.01,
    mcTrialIterations: 300,
    mcTargeting: 'squeeze',
    mcMove: 'mixed',
    springAttraction: 2,
    springStep: 0.1,
    spectralKind: 'koren',
    spectralTolerance: 1e-3,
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
    kickStrength: 5,
    restartOnKick: true,
};

export const defaultDisplayParams: DisplayParams = {
    renderer: 'sigma',
    nodeSize: 14,
    edgeOpacity: 0.45,
    showLabels: false,
    colorBy: 'degree',
    // Located crossing tangles best in tests; local stress did no better than random
    priorityCost: 'crossings',
    autoFit: true,
};

const crossingsTargeting = metricTargeting(new EdgeCrossingsMetric());

export const targetingOf: Record<TargetingKind, NodeTargeting> = {
    squeeze: squeezeTargeting,
    crossings: crossingsTargeting,
    random: randomTargeting,
};

/** Push every applicable layout parameter onto a layout instance */
export function applyLayoutParams(layout: IterativeLayout, p: LayoutParams): void {
    layout.spacing = p.spacing;
    layout.maxIterations = p.maxIterations;
    if (layout instanceof ForceDirectedLayout) {
        layout.minDist = p.minDist;
        layout.staleThreshold = p.staleThreshold;
        layout.maxStaleIterations = p.stalePatience;
        layout.minIterations = p.minIterations;
    }
    if (layout instanceof FRLayout) {
        layout.C = p.C;
        layout.initStepSize = p.initStepSize;
        layout.coolingFactor = p.coolingFactor;
        layout.maxCoolingExponent = p.heatingPatience;
    }
    if (layout instanceof BHLayout) {
        layout.theta = p.theta;
    }
    if (layout instanceof MonteCarloLayout) {
        layout.maxAttempts = p.mcAttempts;
        layout.patience = p.mcPatience;
        layout.regionHops = p.mcRegionHops;
        layout.kickSize = p.mcKickSize;
        layout.initialTemperature = p.mcTemperature;
        layout.trialIterations = p.mcTrialIterations;
        layout.targeting = targetingOf[p.mcTargeting];
        layout.move = p.mcMove;
    }
    if (layout instanceof SpringLayout) {
        layout.repulsion = p.C;
        layout.attraction = p.springAttraction;
        layout.stepSize = p.springStep;
    }
    if (layout instanceof SpectralLayout) {
        layout.tolerance = p.spectralTolerance;
    }
}

/** Which algorithm a layout instance runs */
export function algorithmOf(layout: IterativeLayout): Algorithm {
    if (layout instanceof MonteCarloLayout) return 'mc';
    if (layout instanceof BHLayout) return 'bh';
    if (layout instanceof FRLayout) return 'fr';
    if (layout instanceof SpringLayout) return 'spring';
    return 'spectral';
}

/** Whether a layout instance already runs what the parameters ask for */
export function layoutMatches(layout: IterativeLayout, p: LayoutParams): boolean {
    if (algorithmOf(layout) !== p.algorithm) return false;
    return p.algorithm !== 'spectral' || (layout instanceof DegreeNormalizedLayout) === (p.spectralKind === 'koren');
}

export function createLayout(graph: Graph, p: LayoutParams): IterativeLayout {
    const layout = (() => {
        switch (p.algorithm) {
            case 'fr':
                return new FRLayout(graph);
            case 'mc':
                return new MonteCarloLayout(graph);
            case 'spring':
                return new SpringLayout(graph);
            case 'spectral':
                return p.spectralKind === 'koren' ? new DegreeNormalizedLayout(graph) : new LaplacianLayout(graph);
            case 'bh':
            default:
                return new BHLayout(graph);
        }
    })();
    applyLayoutParams(layout, p);
    return layout;
}

/**
 * Move to a new layout instance mid-run. Within the Fruchterman-Reingold
 * family (exact, Barnes-Hut, Monte Carlo) all simulation state carries over;
 * otherwise positions do.
 */
export function switchLayout(current: IterativeLayout, graph: Graph, p: LayoutParams): IterativeLayout {
    const next = createLayout(graph, p);
    if (next instanceof FRLayout && current instanceof FRLayout) next.copyStateFrom(current);
    else next.copyPositionsFrom(current);
    return next;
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
