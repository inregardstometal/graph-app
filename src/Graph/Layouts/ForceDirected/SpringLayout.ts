import { ForceDirectedLayout } from './ForceDirectedLayout';
import { Graph } from '../../Graphs';
import { Vec2D } from '../../../Utils';

/**
 * Eades' spring embedder (1984), the original force directed layout.
 *
 * - Edges are springs with a logarithmic force law, `c1 · L · log(d / L)`,
 *   pulling when longer than the natural length L (= spacing) and pushing when
 *   shorter.
 * - Nodes that are *not* adjacent repel with `c3 · L³ / d²`. Adjacent nodes
 *   only feel their spring.
 * - Each iteration moves every node by `c4 · F` directly. There is no
 *   momentum and no cooling.
 *
 * Eades used c1 = 2, c3 = 1, c4 = 0.1 and a fixed 100 iterations. Here the
 * forces are scaled by L so the constants work at any spacing, each move is
 * capped at `maxDisplacement` (Eades' repulsion explodes for very close
 * nodes), and the run ends once energy stops changing, as in the other
 * layouts.
 *
 * Repulsion is O(n²) per iteration.
 */
export class SpringLayout extends ForceDirectedLayout {
    /** Spring strength (Eades' c1) */
    protected _attraction = 2;
    get attraction() {
        return this._attraction;
    }
    set attraction(val: number) {
        if (!(val > 0)) throw new RangeError('attraction must be greater than 0');
        this._attraction = val;
    }

    /** Repulsion strength (Eades' c3) */
    protected _repulsion = 1;
    get repulsion() {
        return this._repulsion;
    }
    set repulsion(val: number) {
        if (!(val > 0)) throw new RangeError('repulsion must be greater than 0');
        this._repulsion = val;
    }

    /** Fraction of the net force applied as movement each iteration (Eades' c4) */
    protected _step = 0.1;
    override get stepSize() {
        return this._step;
    }
    override set stepSize(val: number) {
        if (!(val > 0)) throw new RangeError('stepSize must be greater than 0');
        this._step = val;
    }

    /** Largest move per iteration, in multiples of spacing */
    protected _maxDisplacement = 1;
    get maxDisplacement() {
        return this._maxDisplacement;
    }
    set maxDisplacement(val: number) {
        if (!(val > 0)) throw new RangeError('maxDisplacement must be greater than 0');
        this._maxDisplacement = val;
    }

    override get spacing() {
        return this._spacing;
    }
    override set spacing(val: number) {
        if (!(val > 0)) throw new RangeError('spacing must be greater than 0');
        this._spacing = val;
    }

    /** Neighbor sets, to skip repulsion between adjacent nodes */
    protected adjacent: Set<number>[];

    constructor(graph: Graph) {
        super(graph);
        this.adjacent = this.neighbors.map((list) => new Set(list));
    }

    protected advance(): boolean {
        this.computeForces();
        const done = this.shouldEndLayout();
        this.updateEnergy();
        if (!done) this.updatePositions();
        this._iteration++;
        this._converged = done;
        return done;
    }

    protected accumulateForces(fx: Float64Array, fy: Float64Array): void {
        this.accumulateRepulsiveForces(fx, fy);
        this.accumulateSpringForces(fx, fy);
    }

    /** `c3 · L³ / d²` between every pair of non-adjacent nodes */
    protected accumulateRepulsiveForces(fx: Float64Array, fy: Float64Array): void {
        const nodes = this.nodes;
        const n = nodes.length;
        const L = this._spacing;
        const strength = this._repulsion * L * L * L;
        const minDist = this._minDist;
        const gross = this.grossForce;

        const mass = this.mass;

        for (let i = 0; i < n; i++) {
            const ri = nodes[i].r;
            const adjacent = this.adjacent[i];
            const mi = mass[i];
            for (let j = i + 1; j < n; j++) {
                if (adjacent.has(j)) continue;
                const rj = nodes[j].r;
                let dx = ri.x - rj.x;
                let dy = ri.y - rj.y;
                let dist = Math.sqrt(dx * dx + dy * dy);
                if (dist === 0) {
                    const angle = Math.random() * 2 * Math.PI;
                    dx = Math.cos(angle);
                    dy = Math.sin(angle);
                    dist = 1;
                }
                const len = dist < minDist ? minDist : dist;
                // Compound nodes repel like the nodes they hold
                const magnitude = (strength * mi * mass[j]) / (len * len);
                const scalar = magnitude / dist;
                gross[i] += magnitude;
                gross[j] += magnitude;
                fx[i] += dx * scalar;
                fy[i] += dy * scalar;
                fx[j] -= dx * scalar;
                fy[j] -= dy * scalar;
            }
        }
    }

    /**
     * `w · c1 · L · log(d / Lᵢⱼ)` along every edge: pulls when long, pushes
     * when short. The rest length `Lᵢⱼ = L · (√mᵢ + √mⱼ) / 2` grows with the
     * size of compound nodes (their extent grows like √mass), and a stand-in
     * edge of weight w pulls like w springs.
     */
    protected accumulateSpringForces(fx: Float64Array, fy: Float64Array): void {
        const nodes = this.nodes;
        const L = this._spacing;
        const minDist = Math.max(this._minDist, 1e-9);
        const gross = this.grossForce;

        const mass = this.mass;

        for (let i = 0; i < nodes.length; i++) {
            const ri = nodes[i].r;
            const neighbors = this.neighbors[i];
            const weights = this.neighborWeights[i];
            const ri_extent = Math.sqrt(mass[i]);
            for (let k = 0; k < neighbors.length; k++) {
                const j = neighbors[k];
                const rj = nodes[j].r;
                const dx = ri.x - rj.x;
                const dy = ri.y - rj.y;
                const dist = Math.sqrt(dx * dx + dy * dy);
                if (dist === 0) continue;
                const len = dist < minDist ? minDist : dist;
                const rest = (L * (ri_extent + Math.sqrt(mass[j]))) / 2;
                // Positive (pull towards j) when longer than the rest length
                const pull = weights[k] * this._attraction * L * Math.log(len / rest);
                const scalar = -pull / dist;
                gross[i] += Math.abs(pull);
                fx[i] += dx * scalar;
                fy[i] += dy * scalar;
            }
        }
    }

    /** Move each node by `c4 · F`, capped at `maxDisplacement × spacing` */
    protected updatePositions(): void {
        const cap = this._maxDisplacement * this._spacing;
        const step = this._step;
        let moved = 0;
        for (let i = 0; i < this.nodes.length; i++) {
            let dx = this.forceX[i] * step;
            let dy = this.forceY[i] * step;
            const move = Math.sqrt(dx * dx + dy * dy);
            if (move > cap) {
                dx *= cap / move;
                dy *= cap / move;
            }
            this.nodes[i].r.add(new Vec2D([dx, dy]));
            moved += Math.min(move, cap);
        }
        this.recordMove(moved);
    }
}
