import { BHLayout } from '../BarnesHut/BHLayout';
import type { FRLayout } from '../FRLayout';
import { Graph } from '../../../Graphs';
import { Vec2D } from '../../../../Utils';
import type { LayoutMetric } from '../../../Metrics/Core/LayoutMetric';
import type { IndexedEdge, MetricInput } from '../../../Metrics/Core/MetricInput';
import { qualityMetric } from '../../../Metrics';
import { squeezeTargeting, type NodeTargeting } from './NodeTargeting';

/** How a trial perturbs the chosen region */
export type MonteCarloMove = 'jitter' | 'flip' | 'mixed';

export type MonteCarloPhase = 'settling' | 'trial' | 'done';

export type TrialOutcome = 'improved' | 'accepted' | 'rejected';

/**
 * Barnes-Hut layout with a Monte Carlo search on top ("basin hopping").
 *
 * Force directed layouts stop in the nearest local minimum of their energy,
 * which can be a poor layout (a folded grid, a twisted wheel). Rather than
 * kicking the whole graph, this layout repeatedly:
 * 1. lets the layout settle,
 * 2. scores it with a global objective (overall quality by default),
 * 3. picks a region where the layout looks stuck, using a cheap local signal
 *    (see {@link NodeTargeting}), and perturbs only that region: random
 *    jitter, or mirroring it, which can undo a fold in one move,
 * 4. lets the layout settle again and keeps the result if the objective
 *    improved; if not, keeps it anyway with probability `exp(Δ / T)`
 *    (Metropolis), otherwise restores the previous layout.
 *
 * The temperature T falls after every trial, so the search accepts fewer
 * worse layouts as it goes. It ends after `maxAttempts` trials, or after
 * `patience` trials in a row without a new best, and finishes on the best
 * layout seen.
 */
export class MonteCarloLayout extends BHLayout {
    /*
        SEARCH PARAMETERS
    */
    /** Global objective deciding whether a trial is kept */
    objective: LayoutMetric = qualityMetric;
    /** Chooses where to perturb */
    targeting: NodeTargeting = squeezeTargeting;
    move: MonteCarloMove = 'mixed';

    protected _maxAttempts = 40;
    get maxAttempts() {
        return this._maxAttempts;
    }
    set maxAttempts(val: number) {
        if (!(val >= 1)) throw new RangeError('maxAttempts must be at least 1');
        this._maxAttempts = Math.round(val);
    }

    /** Stop after this many trials in a row without a new best */
    protected _patience = 15;
    get patience() {
        return this._patience;
    }
    set patience(val: number) {
        if (!(val >= 1)) throw new RangeError('patience must be at least 1');
        this._patience = Math.round(val);
    }

    /** Region radius around the chosen node, in hops */
    protected _regionHops = 2;
    get regionHops() {
        return this._regionHops;
    }
    set regionHops(val: number) {
        if (!(val >= 0)) throw new RangeError('regionHops must be ≥ 0');
        this._regionHops = Math.round(val);
    }

    /** Regions are capped at this share of the nodes */
    protected _maxRegionFraction = 0.25;
    get maxRegionFraction() {
        return this._maxRegionFraction;
    }
    set maxRegionFraction(val: number) {
        if (!(val > 0 && val <= 1)) throw new RangeError('maxRegionFraction must be in (0, 1]');
        this._maxRegionFraction = val;
    }

    /** Jitter size, in multiples of spacing */
    protected _kickSize = 1.5;
    get kickSize() {
        return this._kickSize;
    }
    set kickSize(val: number) {
        if (!(val > 0)) throw new RangeError('kickSize must be greater than 0');
        this._kickSize = val;
    }

    /**
     * Starting temperature, in objective units. With overall quality (0 to
     * 1), 0.01 keeps a trial that loses 0.01 about a third of the time.
     */
    protected _initialTemperature = 0.01;
    get initialTemperature() {
        return this._initialTemperature;
    }
    set initialTemperature(val: number) {
        if (!(val >= 0)) throw new RangeError('initialTemperature must be ≥ 0');
        this._initialTemperature = val;
    }

    /** Temperature multiplier after each trial */
    protected _temperatureDecay = 0.9;
    get temperatureDecay() {
        return this._temperatureDecay;
    }
    set temperatureDecay(val: number) {
        if (!(val > 0 && val <= 1)) throw new RangeError('temperatureDecay must be in (0, 1]');
        this._temperatureDecay = val;
    }

    /** A trial is scored after this many iterations even if not yet converged */
    protected _trialIterations = 300;
    get trialIterations() {
        return this._trialIterations;
    }
    set trialIterations(val: number) {
        if (!(val >= 1)) throw new RangeError('trialIterations must be at least 1');
        this._trialIterations = Math.round(val);
    }

    /** Bias towards the highest priorities: weights are priority^sharpness */
    sharpness = 3;

    /*
        SEARCH STATE
    */
    protected _phase: MonteCarloPhase = 'settling';
    protected phaseIterations = 0;
    protected _attempts = 0;
    protected _accepted = 0;
    protected _improvements = 0;
    protected staleAttempts = 0;
    protected _temperature = this._initialTemperature;
    protected current: { positions: Float64Array; score: number } | null = null;
    protected best: { positions: Float64Array; score: number } | null = null;
    protected _region: number[] = [];
    protected _proposals = 0;
    protected _lastOutcome: TrialOutcome | null = null;
    protected readonly metricInput: MetricInput;

    get phase() {
        return this._phase;
    }
    get attempts() {
        return this._attempts;
    }
    get accepted() {
        return this._accepted;
    }
    get improvements() {
        return this._improvements;
    }
    get temperature() {
        return this._temperature;
    }
    get lastOutcome() {
        return this._lastOutcome;
    }
    /** Objective score of the layout being built on, and the best seen (higher is better) */
    get currentScore() {
        return this.current?.score ?? NaN;
    }
    get bestScore() {
        return this.best?.score ?? NaN;
    }
    /** Nodes perturbed by the trial in progress (empty otherwise) */
    get region(): readonly number[] {
        return this._region;
    }
    /** Increments with every new trial, so viewers can tell when the region changes */
    get proposals() {
        return this._proposals;
    }
    /** Each trial perturbs a region and resettles it: a fresh start for the dynamics */
    override get epoch(): number {
        return this._proposals;
    }

    /** Settling, plus every trial at its iteration cap */
    override get iterationBudget() {
        return this._maxIterations + this._maxAttempts * this._trialIterations;
    }

    override get details() {
        const fmt = (s: number) => (Number.isFinite(s) ? this.toObjective(s).toPrecision(3) : '—');
        return {
            Phase: this._phase === 'trial' ? `trial ${this._attempts + 1} / ${this._maxAttempts}` : this._phase,
            Kept: `${this._accepted} of ${this._attempts}`,
            [this.objective.name]: fmt(this.currentScore),
            Best: fmt(this.bestScore),
            Temperature: this._temperature.toPrecision(2),
        };
    }

    constructor(graph: Graph) {
        super(graph);
        const index = new Map(this.nodes.map((node, i) => [node.id, i]));
        const edges: IndexedEdge[] = [];
        for (const edge of this.flatGraph.edgeMap.values()) {
            const s = index.get(edge.source);
            const t = index.get(edge.target);
            if (s !== undefined && t !== undefined) edges.push([s, t]);
        }
        this.metricInput = { nodes: this.nodes, edges };
    }

    /** A user's kick starts the search over from the kicked layout */
    public override randomKick(magnitude?: number): void {
        super.randomKick(magnitude);
        this.resetSearch();
    }

    /** Waking a finished search starts another round from its best layout */
    public override wake(): void {
        super.wake();
        if (this._phase === 'done') this.resetSearch();
    }

    public override copyStateFrom(other: FRLayout): void {
        super.copyStateFrom(other);
        this.resetSearch();
    }

    protected override resetState(): void {
        super.resetState();
        this.resetSearch();
    }

    protected resetSearch(): void {
        this._phase = 'settling';
        this.phaseIterations = 0;
        this._attempts = 0;
        this._accepted = 0;
        this._improvements = 0;
        this.staleAttempts = 0;
        this._temperature = this._initialTemperature;
        this.current = null;
        this.best = null;
        this._region = [];
        this._lastOutcome = null;
    }

    protected override advance(): boolean {
        if (this._phase === 'done') {
            this._converged = true;
            return true;
        }
        const settled = super.advance();
        this.phaseIterations++;
        const cap = this._phase === 'trial' ? this._trialIterations : this._maxIterations;
        if (settled || this.phaseIterations >= cap) {
            this.onSettled();
        }
        // onSettled may have finished the search
        this._converged = (this._phase as MonteCarloPhase) === 'done';
        return this._converged;
    }

    /** Objective score oriented so that higher is better */
    protected score(): number {
        const { value } = this.objective.evaluate(this.metricInput);
        if (!Number.isFinite(value)) return 0;
        return this.objective.better === 'higher' ? value : -value;
    }

    protected toObjective(score: number): number {
        return this.objective.better === 'higher' ? score : -score;
    }

    protected onSettled(): void {
        const score = this.score();

        if (this._phase === 'settling') {
            this.current = { positions: this.capturePositions(), score };
            this.best = { positions: this.current.positions.slice(), score };
            this.propose();
            return;
        }

        // A trial has settled: keep it, or go back
        const current = this.current!;
        this._attempts++;
        const delta = score - current.score;
        const keep =
            delta >= 0 || (this._temperature > 0 && Math.random() < Math.exp(delta / this._temperature));
        if (keep) {
            this.current = { positions: this.capturePositions(), score };
            this._accepted++;
            this._lastOutcome = delta > 0 ? 'improved' : 'accepted';
        } else {
            this.restorePositions(current.positions);
            this._lastOutcome = 'rejected';
        }

        if (this.current!.score > this.best!.score) {
            this.best = { positions: this.current!.positions.slice(), score: this.current!.score };
            this._improvements++;
            this.staleAttempts = 0;
        } else {
            this.staleAttempts++;
        }
        this._temperature *= this._temperatureDecay;

        if (this._attempts >= this._maxAttempts || this.staleAttempts >= this._patience) {
            this.finish();
        } else {
            this.propose();
        }
    }

    /** End the search on the best layout seen */
    protected finish(): void {
        this.restorePositions(this.best!.positions);
        this.current = { positions: this.best!.positions.slice(), score: this.best!.score };
        this._region = [];
        this._phase = 'done';
    }

    /** Perturb one region and let the layout settle from there */
    protected propose(): void {
        const priorities = this.targeting.priorities({
            input: this.metricInput,
            signals: this.signals,
            adjacency: this.neighbors,
        });
        const seed = this.pickWeighted(priorities);
        const region = this.regionAround(seed);
        const move =
            this.move === 'mixed' ? (region.length > 2 && Math.random() < 0.5 ? 'flip' : 'jitter') : this.move;
        if (move === 'flip' && region.length > 1) this.flip(region);
        else this.jitter(region);

        // Start the trial from rest, at full step size
        for (const node of this.nodes) node.v = new Vec2D();
        this._step_size = this._initStepSize;
        this._region = region;
        this._proposals++;
        this._phase = 'trial';
        this.phaseIterations = 0;
        // FR's wake: clears staleness and convergence without touching the search
        this._stale = 0;
        this._progress = 0;
        this._converged = false;
    }

    /** Index chosen with probability ∝ priority^sharpness (uniform if all zero) */
    protected pickWeighted(priorities: Float64Array): number {
        const n = priorities.length;
        const weights = new Float64Array(n);
        let total = 0;
        for (let i = 0; i < n; i++) {
            const p = priorities[i];
            weights[i] = Number.isFinite(p) && p > 0 ? p ** this.sharpness : 0;
            total += weights[i];
        }
        if (!(total > 0)) return Math.floor(Math.random() * n);
        let r = Math.random() * total;
        for (let i = 0; i < n; i++) {
            r -= weights[i];
            if (r <= 0) return i;
        }
        return n - 1;
    }

    /** Nodes within `regionHops` of the seed, nearest first, capped in size */
    protected regionAround(seed: number): number[] {
        const cap = Math.max(1, Math.floor(this._maxRegionFraction * this.nodes.length));
        const depth = new Map([[seed, 0]]);
        const region = [seed];
        for (let k = 0; k < region.length && region.length < cap; k++) {
            const d = depth.get(region[k])!;
            if (d >= this._regionHops) continue;
            for (const j of this.neighbors[region[k]]) {
                if (!depth.has(j)) {
                    depth.set(j, d + 1);
                    region.push(j);
                    if (region.length >= cap) break;
                }
            }
        }
        return region;
    }

    protected jitter(region: readonly number[]): void {
        const m = this._kickSize * this._spacing;
        for (const i of region) {
            this.nodes[i].r.add(new Vec2D([(Math.random() - 0.5) * m, (Math.random() - 0.5) * m]));
        }
    }

    /** Mirror the region across a random line through its centroid */
    protected flip(region: readonly number[]): void {
        let cx = 0, cy = 0;
        for (const i of region) {
            cx += this.nodes[i].r.x;
            cy += this.nodes[i].r.y;
        }
        cx /= region.length;
        cy /= region.length;
        const angle = Math.random() * Math.PI;
        const c = Math.cos(2 * angle), s = Math.sin(2 * angle);
        for (const i of region) {
            const dx = this.nodes[i].r.x - cx, dy = this.nodes[i].r.y - cy;
            this.nodes[i].r = new Vec2D([cx + c * dx + s * dy, cy + s * dx - c * dy]);
        }
    }

    protected capturePositions(): Float64Array {
        const out = new Float64Array(this.nodes.length * 2);
        this.nodes.forEach((node, i) => {
            out[2 * i] = node.r.x;
            out[2 * i + 1] = node.r.y;
        });
        return out;
    }

    /**
     * Put nodes back, at rest, and recompute forces there so targeting sees
     * signals for these positions rather than the abandoned trial's. Forces
     * are computed twice so swing and traction compare like with like.
     */
    protected restorePositions(positions: Float64Array): void {
        this.nodes.forEach((node, i) => {
            node.r = new Vec2D([positions[2 * i], positions[2 * i + 1]]);
            node.v = new Vec2D();
        });
        this.computeForces();
        this.computeForces();
        this._energy = 0;
    }
}
