import { BaseIterativeLayout } from '../IterativeLayout';
import { Graph } from '../../Graphs';
import { Vec2D } from '../../../Utils';

/** A symmetric positive semi-definite matrix, applied without being stored */
export interface SymmetricOperator {
    readonly size: number;
    /** out = M · x */
    apply(x: Float64Array, out: Float64Array): void;
}

/**
 * The generalized eigenproblem `A x = λ B x` whose smallest non-trivial
 * eigenvectors become the coordinates of one connected component.
 *
 * `A` must be a graph Laplacian (or behave like one): positive semi-definite,
 * with the constant vector as its only null vector on a connected graph.
 */
export interface SpectralProblem {
    /** A: e.g. the graph Laplacian */
    readonly stiffness: SymmetricOperator;
    /** The diagonal of B: all ones for a standard eigenproblem, degrees for Koren's */
    readonly mass: Float64Array;
}

/**
 * Laplacian `L = D − A` of a graph given as adjacency lists (one entry per
 * edge), weighted when `weights` (aligned with `adjacency`) is given: then
 * `A` holds edge weights and `D` the weighted degrees
 */
export function laplacianOperator(
    adjacency: readonly (readonly number[])[],
    weights?: readonly (readonly number[])[]
): SymmetricOperator {
    if (!weights) {
        return {
            size: adjacency.length,
            apply(x, out) {
                for (let i = 0; i < adjacency.length; i++) {
                    const neighbors = adjacency[i];
                    let sum = 0;
                    for (let k = 0; k < neighbors.length; k++) sum += x[neighbors[k]];
                    out[i] = neighbors.length * x[i] - sum;
                }
            },
        };
    }
    const degree = weightedDegrees(weights);
    return {
        size: adjacency.length,
        apply(x, out) {
            for (let i = 0; i < adjacency.length; i++) {
                const neighbors = adjacency[i];
                const w = weights[i];
                let sum = 0;
                for (let k = 0; k < neighbors.length; k++) sum += w[k] * x[neighbors[k]];
                out[i] = degree[i] * x[i] - sum;
            }
        },
    };
}

/** Sum of each node's edge weights */
export const weightedDegrees = (weights: readonly (readonly number[])[]) =>
    Float64Array.from(weights, (w) => w.reduce((sum, v) => sum + v, 0));

/**
 * One connected component as the eigenproblem sees it, in local indices.
 *
 * For a coarsened graph this is exactly the coarse (Galerkin) problem: with P
 * mapping original nodes to their groups, the coarse Laplacian `Pᵀ L P` is the
 * weighted Laplacian of the stand-in edges, and `Pᵀ P` is the diagonal of
 * node masses.
 */
export interface ComponentGraph {
    readonly adjacency: readonly (readonly number[])[];
    /** Aligned with `adjacency`: edge weights (all ones unless compound-aware) */
    readonly weights: readonly (readonly number[])[];
    /** Node masses (all ones unless compound-aware) */
    readonly mass: Float64Array;
}

/** One connected component, in local indices, and its eigenproblem state */
interface Component {
    /** Global node index of each local index */
    nodes: number[];
    adjacency: number[][];
    /** Null when there are too few nodes for an eigenproblem (1 or 2) */
    problem: SpectralProblem | null;
    /** Eigenvalue estimates for the two coordinate vectors */
    eigenvalues: [number, number];
    residual: number;
}

const dotB = (a: Float64Array, b: Float64Array, mass: Float64Array) => {
    let sum = 0;
    for (let i = 0; i < a.length; i++) sum += a[i] * mass[i] * b[i];
    return sum;
};

/**
 * Spectral layout: places nodes using eigenvectors of a matrix derived from
 * the graph, rather than by simulating forces. With the Laplacian, the
 * eigenvectors with the smallest non-zero eigenvalues minimize the total
 * squared edge length, `Σ ‖xᵢ − xⱼ‖²` over edges, subject to the drawing not
 * collapsing (the coordinates are kept orthonormal).
 *
 * Subclasses choose the eigenproblem ({@link buildProblem}). This class finds
 * its two smallest non-trivial eigenvectors by inverse subspace iteration:
 * each layout iteration solves `A Z = B X` (conjugate gradients) and
 * re-orthonormalizes Z. So the layout animates: every iteration is one
 * refinement of the eigenvectors, starting from the current positions, and a
 * kick visibly relaxes back.
 *
 * Disconnected graphs are laid out one connected component at a time, and
 * the components are packed side by side.
 *
 * Energy is the relative residual `‖A X − B X H‖ / ‖H‖` (H = Xᵀ A X): zero
 * exactly when X spans eigenvectors.
 */
export abstract class SpectralLayout extends BaseIterativeLayout {
    /**
     * Converged once the relative residual is below this. 1e-3 is already
     * visually exact; graphs whose small eigenvalues cluster together (e.g.
     * wagon wheels) take far longer to reach tighter tolerances.
     */
    protected _tolerance = 1e-3;
    get tolerance() {
        return this._tolerance;
    }
    set tolerance(val: number) {
        if (!(val > 0)) throw new RangeError('tolerance must be greater than 0');
        this._tolerance = val;
    }

    override get spacing() {
        return this._spacing;
    }
    override set spacing(val: number) {
        if (!(val > 0)) throw new RangeError('spacing must be greater than 0');
        this._spacing = val;
    }

    protected components: Component[] = [];
    protected _energy = 0;
    protected _cgIterations = 0;

    get energy() {
        return this._energy;
    }

    override get details() {
        const main = this.components.find((c) => c.problem);
        return {
            Components: this.components.length,
            ...(main && { 'λ₂, λ₃': `${main.eigenvalues[0].toPrecision(3)}, ${main.eigenvalues[1].toPrecision(3)}` }),
            'CG iterations': this._cgIterations,
        };
    }

    constructor(graph: Graph) {
        super(graph);
    }

    /** Build the eigenproblem for one connected component */
    protected abstract buildProblem(component: ComponentGraph): SpectralProblem;

    /** Masses or weights changed (compound awareness toggled): rebuild the eigenproblems */
    protected override onWeightsChanged(): void {
        this.components = [];
    }

    /** Components are built lazily: subclass fields aren't set up during super() */
    protected ensureComponents(): void {
        if (this.components.length > 0 || this.nodes.length === 0) return;
        const seen = new Uint8Array(this.nodes.length);
        for (let start = 0; start < this.nodes.length; start++) {
            if (seen[start]) continue;
            const nodes = [start];
            seen[start] = 1;
            for (let k = 0; k < nodes.length; k++) {
                for (const j of this.neighbors[nodes[k]]) {
                    if (!seen[j]) {
                        seen[j] = 1;
                        nodes.push(j);
                    }
                }
            }
            const local = new Map(nodes.map((g, l) => [g, l]));
            const adjacency = nodes.map((g) => this.neighbors[g].map((j) => local.get(j)!));
            const graph: ComponentGraph = {
                adjacency,
                weights: nodes.map((g) => this.neighborWeights[g]),
                mass: Float64Array.from(nodes, (g) => this.mass[g]),
            };
            this.components.push({
                nodes,
                adjacency,
                problem: nodes.length >= 3 ? this.buildProblem(graph) : null,
                eigenvalues: [0, 0],
                residual: 0,
            });
        }
        // Largest first, for packing
        this.components.sort((a, b) => b.nodes.length - a.nodes.length);
    }

    protected override resetState(): void {
        super.resetState();
        this._energy = 0;
        this._cgIterations = 0;
    }

    protected advance(): boolean {
        this.ensureComponents();
        const coords: Float64Array[][] = [];
        let worst = 0;
        this._cgIterations = 0;
        for (const component of this.components) {
            const xy = component.problem ? this.refine(component) : this.smallComponent(component);
            worst = Math.max(worst, component.residual);
            coords.push(xy);
        }
        this.place(coords);

        this._energy = worst;
        this._iteration++;
        this._converged = worst < this._tolerance;
        return this._converged;
    }

    /** One inverse subspace iteration, starting from the component's current positions */
    protected refine(component: Component): Float64Array[] {
        const { stiffness, mass } = component.problem!;
        const n = component.nodes.length;

        // Current positions as the starting subspace
        const X = [new Float64Array(n), new Float64Array(n)];
        component.nodes.forEach((g, l) => {
            X[0][l] = this.nodes[g].r.x;
            X[1][l] = this.nodes[g].r.y;
        });
        this.orthonormalize(X, mass);

        // Z = A⁺ B X, then orthonormalize again
        const Z = X.map((x) => {
            const b = new Float64Array(n);
            for (let i = 0; i < n; i++) b[i] = mass[i] * x[i];
            return this.solve(stiffness, b);
        });
        this.orthonormalize(Z, mass);

        // Residual R = A Z − B Z H, with H = Zᵀ A Z
        const AZ = Z.map((z) => {
            const out = new Float64Array(n);
            stiffness.apply(z, out);
            return out;
        });
        const h00 = dotB(Z[0], AZ[0], ones(n)), h01 = dotB(Z[0], AZ[1], ones(n)), h11 = dotB(Z[1], AZ[1], ones(n));
        let r2 = 0;
        for (let i = 0; i < n; i++) {
            const r0 = AZ[0][i] - mass[i] * (Z[0][i] * h00 + Z[1][i] * h01);
            const r1 = AZ[1][i] - mass[i] * (Z[0][i] * h01 + Z[1][i] * h11);
            r2 += r0 * r0 + r1 * r1;
        }
        const hNorm2 = h00 * h00 + 2 * h01 * h01 + h11 * h11;
        component.residual = hNorm2 > 0 ? Math.sqrt(r2 / hNorm2) : 0;

        // Eigenvalues of the 2×2 H, for display
        const mid = (h00 + h11) / 2;
        const rad = Math.sqrt(((h00 - h11) / 2) ** 2 + h01 * h01);
        component.eigenvalues = [mid - rad, mid + rad];
        return Z;
    }

    /** Fixed coordinates for components too small for an eigenproblem */
    protected smallComponent(component: Component): Float64Array[] {
        component.residual = 0;
        const n = component.nodes.length;
        // One node: a point. Two: an edge of unit length (scaled to spacing later).
        return [Float64Array.from({ length: n }, (_, i) => i), new Float64Array(n)];
    }

    /**
     * Make the vectors B-orthonormal, and B-orthogonal to the constant
     * vector (the trivial eigenvector). A vector that collapses (e.g. all
     * nodes in a line) is replaced with a random one.
     */
    protected orthonormalize(vectors: Float64Array[], mass: Float64Array): void {
        const n = mass.length;
        let totalMass = 0;
        for (let i = 0; i < n; i++) totalMass += mass[i];

        for (let k = 0; k < vectors.length; k++) {
            const v = vectors[k];
            for (let attempt = 0; attempt < 3; attempt++) {
                // Remove the B-weighted mean (projection on the constant vector)
                const mean = dotB(v, ones(n), mass) / totalMass;
                for (let i = 0; i < n; i++) v[i] -= mean;
                for (let p = 0; p < k; p++) {
                    const proj = dotB(vectors[p], v, mass);
                    for (let i = 0; i < n; i++) v[i] -= proj * vectors[p][i];
                }
                const norm = Math.sqrt(dotB(v, v, mass));
                if (norm > 1e-12) {
                    for (let i = 0; i < n; i++) v[i] /= norm;
                    break;
                }
                for (let i = 0; i < n; i++) v[i] = Math.random() - 0.5;
            }
        }
    }

    /**
     * Solve `A z = b` by conjugate gradients, for `b` orthogonal to the
     * constant vector (so a solution exists). Iterates are kept orthogonal
     * to it too, which pins down the solution.
     */
    protected solve(A: SymmetricOperator, b: Float64Array): Float64Array {
        const n = b.length;
        const z = new Float64Array(n);
        const r = Float64Array.from(b);
        const project = (v: Float64Array) => {
            let mean = 0;
            for (let i = 0; i < n; i++) mean += v[i];
            mean /= n;
            for (let i = 0; i < n; i++) v[i] -= mean;
        };
        project(r);
        const p = Float64Array.from(r);
        const Ap = new Float64Array(n);
        let rr = dotB(r, r, ones(n));
        const stop = rr * 1e-20;
        const maxIterations = Math.min(4 * n + 50, 5000);

        for (let it = 0; it < maxIterations && rr > stop; it++) {
            A.apply(p, Ap);
            const pAp = dotB(p, Ap, ones(n));
            if (!(pAp > 0)) break;
            const alpha = rr / pAp;
            for (let i = 0; i < n; i++) {
                z[i] += alpha * p[i];
                r[i] -= alpha * Ap[i];
            }
            project(r);
            const next = dotB(r, r, ones(n));
            const beta = next / rr;
            rr = next;
            for (let i = 0; i < n; i++) p[i] = r[i] + beta * p[i];
            this._cgIterations++;
        }
        return z;
    }

    /**
     * Scale each component so its mean edge length is the spacing, then pack
     * the components in rows, largest first
     */
    protected place(coords: Float64Array[][]): void {
        const gap = this._spacing;
        const boxes = this.components.map((component, c) => {
            const [x, y] = coords[c];
            let length = 0;
            let edges = 0;
            component.adjacency.forEach((neighbors, i) => {
                for (const j of neighbors) {
                    if (j > i) {
                        length += Math.hypot(x[i] - x[j], y[i] - y[j]);
                        edges++;
                    }
                }
            });
            const scale = edges > 0 && length > 0 ? (this._spacing * edges) / length : this._spacing;
            let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
            for (let i = 0; i < x.length; i++) {
                x[i] *= scale;
                y[i] *= scale;
                minX = Math.min(minX, x[i]);
                maxX = Math.max(maxX, x[i]);
                minY = Math.min(minY, y[i]);
                maxY = Math.max(maxY, y[i]);
            }
            return { minX, minY, width: maxX - minX, height: maxY - minY };
        });

        const area = boxes.reduce((sum, b) => sum + (b.width + gap) * (b.height + gap), 0);
        const rowWidth = Math.max(boxes[0]?.width ?? 0, Math.sqrt(area) * 1.2);
        let cursorX = 0, cursorY = 0, rowHeight = 0;

        boxes.forEach((box, c) => {
            if (cursorX > 0 && cursorX + box.width > rowWidth) {
                cursorX = 0;
                cursorY += rowHeight + gap;
                rowHeight = 0;
            }
            const [x, y] = coords[c];
            this.components[c].nodes.forEach((g, l) => {
                this.nodes[g].r = new Vec2D([cursorX + x[l] - box.minX, cursorY + y[l] - box.minY]);
            });
            cursorX += box.width + gap;
            rowHeight = Math.max(rowHeight, box.height);
        });
    }
}

const onesCache = new Map<number, Float64Array>();
/** A shared all-ones vector of length n (read only) */
function ones(n: number): Float64Array {
    let v = onesCache.get(n);
    if (!v) {
        v = new Float64Array(n).fill(1);
        if (onesCache.size > 32) onesCache.clear();
        onesCache.set(n, v);
    }
    return v;
}
