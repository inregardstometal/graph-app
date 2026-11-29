import { FRLayout } from '../FRLayout';
import { QuadTree, QuadCell } from './QuadTree';
import { Graph, FlatNode } from '../../../Graphs';

/**
 * Fruchterman-Reingold layout whose repulsive forces are approximated with the
 * Barnes-Hut algorithm.
 *
 * Exact repulsion compares every pair of nodes, which is O(n²) per iteration.
 * Barnes-Hut puts the nodes in a quadtree and treats any cell that is far
 * enough away (cell size / distance < theta) as one body sitting at its center
 * of mass, which brings each iteration down to O(n log n). Attractive (spring)
 * forces only act along edges, so they are computed exactly.
 *
 * Everything other than repulsion is inherited from {@link FRLayout}, so
 * setting `theta` to 0 gives exact Fruchterman-Reingold.
 */
export class BHLayout extends FRLayout {
    /**
     * Opening criterion for Barnes-Hut. A cell is approximated as a single
     * body when `cellSize / distance < theta`. Lower is more accurate and
     * slower; 0 disables approximation entirely. Yifan Hu suggests 1.2 for
     * graph layout.
     */
    protected _theta: number = 1.2;
    protected _theta_squared: number = this._theta * this._theta;
    get theta() {
        return this._theta;
    }
    set theta(val: number) {
        if (val < 0 || !Number.isFinite(val)) {
            throw new RangeError("theta must be a finite number >= 0");
        }
        this._theta = val;
        this._theta_squared = val * val;
    }

    /**
     * The quadtree built during the most recent iteration
     */
    protected _tree: QuadTree<FlatNode> | null = null;
    get tree() {
        return this._tree;
    }

    /** Traversal stack, reused across nodes and iterations */
    private stack: QuadCell<FlatNode>[] = [];

    constructor(graph: Graph) {
        super(graph);
    }

    public override initialize(): void {
        super.initialize();
        this._tree = null;
    }

    /**
     * Rebuild the quadtree from current positions, then approximate the
     * repulsive force on each node by walking it.
     */
    protected override accumulateRepulsiveForces(
        fx: Float64Array,
        fy: Float64Array
    ): void {
        const tree = new QuadTree<FlatNode>(this.nodes);
        this._tree = tree;

        const theta2 = this._theta_squared;
        const stack = this.stack;

        for (let i = 0; i < this.nodes.length; i++) {
            const node = this.nodes[i];
            const x = node.r.x;
            const y = node.r.y;

            stack.length = 0;
            stack.push(tree.root);

            while (stack.length > 0) {
                const cell = stack.pop()!;
                if (cell.mass === 0) {
                    continue;
                }

                if (cell.isLeaf) {
                    // Leaves usually hold one body; more only when coincident
                    // or at the depth limit
                    for (const body of cell.bodies) {
                        if (body !== node) {
                            this.repel(fx, fy, i, x - body.r.x, y - body.r.y, body.mass);
                        }
                    }
                    continue;
                }

                // A cell containing this node must always be opened, otherwise
                // the node would end up repelling itself through the aggregate.
                const dx = x - cell.comX;
                const dy = y - cell.comY;
                const size = cell.size;
                if (
                    !cell.contains(x, y) &&
                    size * size < theta2 * (dx * dx + dy * dy)
                ) {
                    this.repel(fx, fy, i, dx, dy, cell.mass);
                    continue;
                }

                for (const child of cell.children!) {
                    if (child) {
                        stack.push(child);
                    }
                }
            }
        }
    }

    /**
     * Add to node `i` the repulsion from a body of the given mass at
     * displacement `(dx, dy)`. Same force law as {@link FRLayout}: scaled by
     * both masses (a cell's mass is the sum of its bodies').
     */
    private repel(
        fx: Float64Array,
        fy: Float64Array,
        i: number,
        dx: number,
        dy: number,
        mass: number
    ): void {
        let dist = Math.sqrt(dx * dx + dy * dy);

        if (dist === 0) {
            // Coincident: push in a random direction so they can separate
            const angle = Math.random() * 2 * Math.PI;
            dx = Math.cos(angle);
            dy = Math.sin(angle);
            dist = 1;
        }

        const len = dist < this._minDist ? this._minDist : dist;
        const magnitude = (this._C * this._K_squared * this.mass[i] * mass) / (len * len);
        const scalar = magnitude / dist;
        this.grossForce[i] += magnitude;
        fx[i] += dx * scalar;
        fy[i] += dy * scalar;
    }
}
