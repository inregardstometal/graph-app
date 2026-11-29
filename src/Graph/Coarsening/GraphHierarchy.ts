/**
 * Graph coarsening data structures.
 *
 * A {@link GraphHierarchy} pairs a ground-truth graph, which is never
 * modified, with a forest of groups. A group's children are nodes of the
 * ground truth or other groups, so coarsening nests to any depth. The
 * visible graph is the forest's roots, projected by {@link GraphHierarchy.view}:
 * - ground-truth edges between two visible ground-truth nodes appear as they are
 * - edges inside a group are hidden (but kept, see {@link GraphHierarchy.internalEdges})
 * - every other edge is folded into one stand-in ("synthetic") edge per pair
 *   of visible endpoints, which lists the ground-truth edges it stands for
 *
 * The ground truth can always be rebuilt: ungrouping is lossless, and
 * {@link GraphHierarchy.flatten} returns to it in one step.
 */

/** A graph by node index: nodes are 0..ids.length-1, edges reference them by index */
export interface IndexedGraph {
    readonly ids: readonly string[];
    readonly edges: readonly IndexedGraphEdge[];
    /**
     * Mass of each node (e.g. when the graph is itself coarsened); all ones
     * when omitted. Groups' masses sum their members'.
     */
    readonly masses?: ArrayLike<number>;
}

export interface IndexedGraphEdge {
    readonly id: string;
    readonly source: number;
    readonly target: number;
    /** 1 when omitted; stand-in edges' weights sum their members' */
    readonly weight?: number;
}

/** One group: a compound node standing for its children */
export interface GroupRecord {
    readonly id: string;
    readonly label: string;
    /** Direct children, in order: ground-truth node ids or group ids */
    readonly children: readonly string[];
    /**
     * Where each child sat relative to the group's centre when the group was
     * formed (x of child i at 2i, y at 2i + 1), so ungrouping can lay the
     * children back out the way they were. Empty when unknown.
     */
    readonly offsets: readonly number[];
    /** What formed the group: 'manual', or a coarsening algorithm's id */
    readonly origin: string;
}

/**
 * A hierarchy as plain data (structured-cloneable), for sending between
 * threads and rebuilding with {@link GraphHierarchy.fromSpec}. Groups are in
 * creation order, so every group comes after its child groups.
 */
export interface HierarchySpec {
    readonly groups: readonly GroupRecord[];
}

export type CoarseNodeKind = 'node' | 'group';

/** A visible node of a coarsened graph */
export interface CoarseNode {
    readonly id: string;
    readonly kind: CoarseNodeKind;
    readonly label: string;
    /** Ground-truth nodes it stands for (1 for a ground-truth node) */
    readonly leafCount: number;
    /** Total mass of those nodes (equal to leafCount unless the ground truth has masses) */
    readonly mass: number;
    /** Levels of grouping below it (0 for a ground-truth node) */
    readonly height: number;
    /** Direct children (0 for a ground-truth node) */
    readonly childCount: number;
    /** Total weight of the ground-truth edges hidden inside it (their count, for unit weights) */
    readonly internalEdges: number;
}

/** A visible edge of a coarsened graph */
export interface CoarseEdge extends IndexedGraphEdge {
    /** Total weight of the ground-truth edges it stands for (their count, for unit weights) */
    readonly weight: number;
    readonly members: readonly string[];
    /** True for a stand-in edge; false for a ground-truth edge shown as is */
    readonly synthetic: boolean;
}

/** The visible graph of a hierarchy: its roots, and the edges between them */
export interface CoarseGraph extends IndexedGraph {
    readonly nodes: readonly CoarseNode[];
    readonly edges: readonly CoarseEdge[];
}

export interface GroupOptions {
    label?: string;
    /** See {@link GroupRecord.offsets} */
    offsets?: readonly number[];
    origin?: string;
}

/** Ids for stand-in edges; the separator can't be confused with a node id boundary */
const syntheticEdgeId = (a: string, b: string) => `~${a}␟${b}`;

export class HierarchyError extends Error {}

export class GraphHierarchy {
    readonly base: IndexedGraph;
    private readonly leafIndex = new Map<string, number>();
    private readonly groups = new Map<string, GroupRecord>();
    /** Child id → id of the group containing it */
    private readonly parents = new Map<string, string>();
    private nextGroup = 1;
    private cached: CoarseGraph | null = null;

    constructor(base: IndexedGraph, spec?: HierarchySpec) {
        this.base = base;
        base.ids.forEach((id, i) => {
            if (this.leafIndex.has(id)) throw new HierarchyError(`Duplicate node id ${id}`);
            this.leafIndex.set(id, i);
        });
        for (const group of spec?.groups ?? []) {
            this.addGroup(group.id, group.children, group);
        }
    }

    static fromSpec(base: IndexedGraph, spec: HierarchySpec): GraphHierarchy {
        return new GraphHierarchy(base, spec);
    }

    /** Groups in creation order (children before parents) */
    toSpec(): HierarchySpec {
        return { groups: Array.from(this.groups.values()) };
    }

    /*
        QUERIES
    */
    get groupCount(): number {
        return this.groups.size;
    }
    /** Whether the visible graph is the ground truth */
    get isFlat(): boolean {
        return this.groups.size === 0;
    }
    /** Levels of grouping in the deepest group (0 when flat) */
    get depth(): number {
        let depth = 0;
        for (const node of this.view().nodes) depth = Math.max(depth, node.height);
        return depth;
    }

    isGroup(id: string): boolean {
        return this.groups.has(id);
    }
    isLeaf(id: string): boolean {
        return this.leafIndex.has(id);
    }
    has(id: string): boolean {
        return this.isLeaf(id) || this.isGroup(id);
    }
    getGroup(id: string): GroupRecord | undefined {
        return this.groups.get(id);
    }
    parentOf(id: string): string | undefined {
        return this.parents.get(id);
    }
    /** Whether a node or group is visible (not inside a group) */
    isRoot(id: string): boolean {
        return this.has(id) && !this.parents.has(id);
    }

    /** The visible node that contains `id` (itself if visible) */
    rootOf(id: string): string {
        if (!this.has(id)) throw new HierarchyError(`Unknown node ${id}`);
        let current = id;
        for (let parent = this.parents.get(current); parent !== undefined; parent = this.parents.get(current)) {
            current = parent;
        }
        return current;
    }

    /** Groups from `id`'s parent up to its root */
    ancestorsOf(id: string): string[] {
        const result: string[] = [];
        for (let parent = this.parents.get(id); parent !== undefined; parent = this.parents.get(parent)) {
            result.push(parent);
        }
        return result;
    }

    /** Ground-truth node ids under `id` (just `id` for a ground-truth node) */
    leavesOf(id: string): string[] {
        if (this.isLeaf(id)) return [id];
        const group = this.groups.get(id);
        if (!group) throw new HierarchyError(`Unknown node ${id}`);
        const result: string[] = [];
        const stack = [...group.children].reverse();
        while (stack.length > 0) {
            const next = stack.pop()!;
            const child = this.groups.get(next);
            if (child) {
                for (let i = child.children.length - 1; i >= 0; i--) stack.push(child.children[i]);
            } else {
                result.push(next);
            }
        }
        return result;
    }

    /** Ground-truth edges with both ends under group `id`: the topology it hides */
    internalEdges(id: string): string[] {
        const inside = new Set(this.leavesOf(id));
        return this.base.edges
            .filter((e) => inside.has(this.base.ids[e.source]) && inside.has(this.base.ids[e.target]))
            .map((e) => e.id);
    }

    heightOf(id: string): number {
        const group = this.groups.get(id);
        if (!group) return 0;
        let height = 0;
        for (const child of group.children) height = Math.max(height, this.heightOf(child));
        return height + 1;
    }

    /*
        EDITING
    */
    /**
     * Coalesce visible nodes into a new group, which becomes visible in their
     * place. Members may themselves be groups (that's how coarsening nests).
     * @returns the new group's id
     */
    group(members: readonly string[], options: GroupOptions = {}): string {
        const unique = Array.from(new Set(members));
        if (unique.length < 2) throw new HierarchyError('A group needs at least two members');
        for (const id of unique) {
            if (!this.has(id)) throw new HierarchyError(`Unknown node ${id}`);
            if (this.parents.has(id)) throw new HierarchyError(`${id} is already inside a group`);
        }
        const id = this.freshGroupId();
        this.addGroup(id, unique, options);
        return id;
    }

    /**
     * Dissolve a visible group, making its children visible again
     * @returns the children
     */
    ungroup(id: string): readonly string[] {
        const group = this.groups.get(id);
        if (!group) throw new HierarchyError(`${id} is not a group`);
        if (this.parents.has(id)) throw new HierarchyError(`${id} is inside another group`);
        for (const child of group.children) this.parents.delete(child);
        this.groups.delete(id);
        this.cached = null;
        return group.children;
    }

    /** Dissolve every group: back to the ground truth */
    flatten(): void {
        this.groups.clear();
        this.parents.clear();
        this.cached = null;
    }

    private freshGroupId(): string {
        let id: string;
        do {
            id = `group:${this.nextGroup++}`;
        } while (this.has(id));
        return id;
    }

    private addGroup(id: string, children: readonly string[], options: GroupOptions) {
        if (this.has(id)) throw new HierarchyError(`Duplicate id ${id}`);
        for (const child of children) {
            if (!this.has(child)) throw new HierarchyError(`Unknown node ${child}`);
            if (this.parents.has(child)) throw new HierarchyError(`${child} is already inside a group`);
        }
        const offsets = options.offsets && options.offsets.length === children.length * 2 ? [...options.offsets] : [];
        this.groups.set(id, {
            id,
            label: options.label ?? id.replace(/^group:/, 'Group '),
            children: [...children],
            offsets,
            origin: options.origin ?? 'manual',
        });
        for (const child of children) this.parents.set(child, id);
        // Keep generated ids clear of ids restored from a spec
        const n = /^group:(\d+)$/.exec(id);
        if (n) this.nextGroup = Math.max(this.nextGroup, Number(n[1]) + 1);
        this.cached = null;
    }

    /*
        PROJECTION
    */
    /**
     * The visible graph. Nodes are ordered by their first ground-truth node,
     * so a flat hierarchy's view lists nodes and edges exactly as the ground
     * truth does. Cached until the next edit.
     */
    view(): CoarseGraph {
        if (this.cached) return this.cached;
        const { base } = this;

        // Visible representative of each ground-truth node
        const rootIds = base.ids.map((id) => this.rootOf(id));
        const ids: string[] = [];
        const index = new Map<string, number>();
        for (const root of rootIds) {
            if (index.has(root)) continue;
            index.set(root, ids.length);
            ids.push(root);
        }

        const internal = new Float64Array(ids.length);
        const mass = new Float64Array(ids.length);
        base.ids.forEach((_, i) => (mass[index.get(rootIds[i])!] += base.masses?.[i] ?? 1));
        const edges: CoarseEdge[] = [];
        const folded = new Map<string, { source: number; target: number; members: string[]; weight: number }>();
        for (const edge of base.edges) {
            const w = edge.weight ?? 1;
            const a = rootIds[edge.source];
            const b = rootIds[edge.target];
            const sourceVisible = a === base.ids[edge.source];
            const targetVisible = b === base.ids[edge.target];
            if (sourceVisible && targetVisible) {
                // Untouched by grouping (self-loops included)
                edges.push({
                    id: edge.id,
                    source: index.get(a)!,
                    target: index.get(b)!,
                    weight: w,
                    members: [edge.id],
                    synthetic: false,
                });
                continue;
            }
            if (a === b) {
                // Inside a group
                internal[index.get(a)!] += w;
                continue;
            }
            const [s, t] = index.get(a)! <= index.get(b)! ? [a, b] : [b, a];
            const key = syntheticEdgeId(s, t);
            const entry = folded.get(key);
            if (entry) {
                entry.members.push(edge.id);
                entry.weight += w;
            } else {
                folded.set(key, { source: index.get(s)!, target: index.get(t)!, members: [edge.id], weight: w });
            }
        }
        for (const [id, { source, target, members, weight }] of folded) {
            edges.push({ id, source, target, weight, members, synthetic: true });
        }

        const nodes: CoarseNode[] = ids.map((id, i) => {
            const group = this.groups.get(id);
            if (!group) return { id, kind: 'node', label: id, leafCount: 1, mass: mass[i], height: 0, childCount: 0, internalEdges: 0 };
            return {
                id,
                kind: 'group',
                label: group.label,
                leafCount: this.leavesOf(id).length,
                mass: mass[i],
                height: this.heightOf(id),
                childCount: group.children.length,
                internalEdges: internal[i],
            };
        });

        this.cached = { ids, nodes, edges };
        return this.cached;
    }
}
