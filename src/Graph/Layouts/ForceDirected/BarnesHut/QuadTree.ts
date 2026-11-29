import { Vec2D } from '../../../../Utils';

/**
 * Anything with a position can be stored in a QuadTree.
 */
export interface Body {
    r: Vec2D;
    /** Weight in the cell aggregates; 1 when omitted */
    mass?: number;
}

/**
 * A single square cell of a QuadTree.
 *
 * Every cell tracks the aggregate mass (sum of body masses) and center of mass of
 * everything beneath it, which is what Barnes-Hut uses to approximate distant
 * groups of bodies as a single point.
 *
 * A cell is either:
 *  - a leaf, holding zero or more bodies directly (more than one only when the
 *    bodies are coincident or the tree's depth limit has been reached), or
 *  - internal, holding up to four child quadrants.
 */
export class QuadCell<T extends Body> {
    /** x coordinate of this cell's center */
    public readonly cx: number;
    /** y coordinate of this cell's center */
    public readonly cy: number;
    /** half of this cell's side length */
    public readonly half: number;
    /** depth of this cell in the tree (root is 0) */
    public readonly depth: number;

    /** total mass of the bodies in this cell and its descendants (their count, for unit masses) */
    public mass = 0;
    /** x coordinate of the center of mass */
    public comX = 0;
    /** y coordinate of the center of mass */
    public comY = 0;

    /**
     * Child quadrants, indexed by {@link QuadCell.quadrant}. `null` for leaves.
     * Individual quadrants are created lazily, so entries may be undefined.
     */
    public children: (QuadCell<T> | undefined)[] | null = null;
    /** Bodies held directly by this cell. Always empty for internal cells. */
    public bodies: T[] = [];

    constructor(cx: number, cy: number, half: number, depth: number) {
        this.cx = cx;
        this.cy = cy;
        this.half = half;
        this.depth = depth;
    }

    /** Side length of this cell */
    get size(): number {
        return this.half * 2;
    }

    get isLeaf(): boolean {
        return this.children === null;
    }

    /**
     * Whether a point falls within this cell's bounds (inclusive).
     */
    public contains(x: number, y: number): boolean {
        return (
            Math.abs(x - this.cx) <= this.half &&
            Math.abs(y - this.cy) <= this.half
        );
    }

    /**
     * Index of the child quadrant a point belongs to.
     * Bit 0 is set for the east half, bit 1 for the south half (+y).
     */
    public quadrant(x: number, y: number): number {
        return (x >= this.cx ? 1 : 0) | (y >= this.cy ? 2 : 0);
    }

    /**
     * Get, creating if necessary, the child cell for a quadrant index.
     */
    public child(index: number): QuadCell<T> {
        const children = this.children!;
        let cell = children[index];
        if (!cell) {
            const q = this.half / 2;
            cell = new QuadCell<T>(
                this.cx + (index & 1 ? q : -q),
                this.cy + (index & 2 ? q : -q),
                q,
                this.depth + 1
            );
            children[index] = cell;
        }
        return cell;
    }

    /**
     * Fold a body's position into this cell's mass and center of mass.
     */
    public accumulate(x: number, y: number, mass: number = 1): void {
        const m = this.mass + mass;
        if (m <= 0) return;
        this.comX += ((x - this.comX) * mass) / m;
        this.comY += ((y - this.comY) * mass) / m;
        this.mass = m;
    }
}

/**
 * A region quadtree over a set of bodies, built for Barnes-Hut force
 * approximation.
 *
 * The tree is immutable in practice: positions change every physics iteration,
 * so it is cheaper and simpler to rebuild it from scratch (O(n log n)) than to
 * move bodies between cells.
 */
export class QuadTree<T extends Body> {
    /**
     * Default limit on tree depth. Cells at this depth stop subdividing and
     * bucket their bodies instead, which bounds recursion when bodies are
     * extremely close together.
     */
    public static readonly DEFAULT_MAX_DEPTH = 32;

    public readonly root: QuadCell<T>;
    public readonly maxDepth: number;

    private _size = 0;
    /** Number of bodies in the tree */
    get size(): number {
        return this._size;
    }

    /**
     * Build a tree containing every given body. The root cell is the smallest
     * square (with a little padding) bounding all of them.
     */
    constructor(
        bodies: Iterable<T>,
        maxDepth: number = QuadTree.DEFAULT_MAX_DEPTH
    ) {
        this.maxDepth = maxDepth;

        const list = Array.from(bodies);
        this.root = QuadTree.boundingCell<T>(list);

        for (const body of list) {
            this.insert(body);
        }
    }

    /**
     * Insert a body into the tree. The body must lie within the root's bounds.
     */
    public insert(body: T): void {
        const { x, y } = body.r;

        if (!Number.isFinite(x) || !Number.isFinite(y)) {
            throw new RangeError(
                `Cannot insert body with non-finite position (${x}, ${y})`
            );
        }
        if (!this.root.contains(x, y)) {
            throw new RangeError(
                `Body at (${x}, ${y}) lies outside the tree's bounds`
            );
        }

        this._size++;
        const mass = body.mass ?? 1;
        let cell = this.root;

        while (true) {
            cell.accumulate(x, y, mass);

            if (!cell.isLeaf) {
                cell = cell.child(cell.quadrant(x, y));
                continue;
            }

            // Empty leaf, depth limit reached, or same position as the bodies
            // already here: store the body in this leaf. Splitting would never
            // separate coincident bodies.
            if (
                cell.bodies.length === 0 ||
                cell.depth >= this.maxDepth ||
                QuadTree.coincident(cell.bodies[0].r, body.r)
            ) {
                cell.bodies.push(body);
                return;
            }

            // Occupied leaf: split it and push its bodies down one level. They
            // are already counted in this cell's mass, so only the new child
            // cells accumulate them.
            const displaced = cell.bodies;
            cell.bodies = [];
            cell.children = [undefined, undefined, undefined, undefined];
            for (const other of displaced) {
                const child = cell.child(cell.quadrant(other.r.x, other.r.y));
                child.accumulate(other.r.x, other.r.y, other.mass ?? 1);
                child.bodies.push(other);
            }

            // Loop again on this (now internal) cell to place the new body.
            // Its mass was already accumulated above, so step straight into
            // the child.
            cell = cell.child(cell.quadrant(x, y));
        }
    }

    /**
     * Depth-first, pre-order traversal of the tree. Return `false` from the
     * visitor to skip a cell's children.
     */
    public visit(visitor: (cell: QuadCell<T>) => boolean | void): void {
        const stack: QuadCell<T>[] = [this.root];
        while (stack.length > 0) {
            const cell = stack.pop()!;
            if (visitor(cell) === false || !cell.children) {
                continue;
            }
            for (const child of cell.children) {
                if (child) {
                    stack.push(child);
                }
            }
        }
    }

    private static coincident(a: Vec2D, b: Vec2D): boolean {
        return a.x === b.x && a.y === b.y;
    }

    /**
     * Smallest padded square cell that contains every body.
     */
    private static boundingCell<T extends Body>(bodies: T[]): QuadCell<T> {
        if (bodies.length === 0) {
            return new QuadCell<T>(0, 0, 1, 0);
        }

        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (const { r } of bodies) {
            if (r.x < minX) minX = r.x;
            if (r.y < minY) minY = r.y;
            if (r.x > maxX) maxX = r.x;
            if (r.y > maxY) maxY = r.y;
        }

        // Pad so bodies on the boundary are comfortably inside, and so that a
        // single point (or all-coincident points) still gets a non-zero cell.
        const half = Math.max(maxX - minX, maxY - minY, 1) / 2 * 1.01;
        return new QuadCell<T>((minX + maxX) / 2, (minY + maxY) / 2, half, 0);
    }
}
