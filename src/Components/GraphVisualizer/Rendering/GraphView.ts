import type { DisplayParams } from '../params';

/** Available renderers */
export type RendererKind = 'sigma' | 'cytoscape' | 'cytoscape-webgl';

/** What kind of node, for drawing compound (grouped) nodes differently */
export interface ViewNode {
    readonly kind: 'node' | 'group';
    readonly label: string;
    /** Ground-truth nodes it stands for (1 for a plain node) */
    readonly leafCount: number;
    /** Levels of grouping below it (0 for a plain node) */
    readonly height?: number;
}

export interface ViewEdge {
    readonly id: string;
    readonly source: number;
    readonly target: number;
    /** Ground-truth edges it stands for (1 when omitted) */
    readonly weight?: number;
    /** A stand-in for edges hidden inside groups */
    readonly synthetic?: boolean;
}

/** A graph as the renderer sees it: nodes by index, in layout order */
export interface ViewGraph {
    readonly ids: readonly string[];
    readonly edges: readonly ViewEdge[];
    readonly degrees: readonly number[];
    /** Initial positions: x of node i at 2i, y at 2i + 1 */
    readonly positions: Float64Array;
    /** Per-node kind and size; all plain nodes when omitted */
    readonly nodes?: readonly ViewNode[];
}

/** A node or edge to focus: highlighted with its neighbourhood (a node) or its ends (an edge) */
export interface FocusTarget {
    kind: 'node' | 'edge';
    index: number;
}

/** What a right-click landed on */
export type ContextTarget = { kind: 'node'; index: number } | { kind: 'edge'; index: number } | { kind: 'stage' };

/** What the renderer reports back */
export interface ViewEvents {
    onDragStart(index: number): void;
    /** A dragged node moved to (x, y) in graph coordinates */
    onDrag(index: number, x: number, y: number): void;
    onDragEnd(index: number): void;
    /**
     * A node was focused by clicking it, or focus cleared (null): by clicking
     * the focused node again, or clicking empty stage
     */
    onSelect(index: number | null): void;
    /**
     * The picked set changed: nodes and edges gathered for grouping, by
     * shift-click (toggle) or shift-drag (box) on the stage, or cleared by
     * clicking empty stage
     */
    onPickChange(nodes: readonly number[], edges: readonly number[]): void;
    /** A right-click, at (clientX, clientY); the browser's own menu is suppressed */
    onContextMenu(target: ContextTarget, clientX: number, clientY: number): void;
    /** You panned or zoomed the view (not `fit`, or anything else done from code) */
    onUserViewportChange(): void;
    onResize(): void;
}

/** A rectangle on screen, in CSS pixels from the container's top left */
export interface ScreenRect {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
}

/**
 * Draws a graph whose positions come from elsewhere (the layout), and
 * handles the interaction that is a renderer's business: pan, zoom, picking,
 * dragging, selection highlighting, and gathering nodes and edges to group
 * (shift-click toggles one, shift-drag on the stage boxes several). A plain
 * click on empty stage clears both focus and picks. Double-clicks never zoom.
 *
 * Everything the visualizer needs goes through here, so renderers can be
 * swapped (and compared) without touching the simulation code.
 */
export interface GraphView {
    readonly kind: RendererKind;

    /** Replace the graph. Clears selection, heat and region. */
    setGraph(graph: ViewGraph): void;
    /**
     * Move every node: x of node i at 2i, y at 2i + 1. A node being dragged
     * stays where the pointer has it.
     */
    setPositions(xy: Float64Array): void;
    /** Where node i is drawn, e.g. to read back a dragged node */
    nodePosition(index: number): { x: number; y: number } | null;

    /** Labels, edge opacity, and degree or single coloring */
    setDisplay(display: DisplayParams): void;
    /**
     * Diameter of a plain node in graph units (sizes scale with zoom). Compound
     * nodes are drawn bigger by `groupScale(leafCount, compoundAware)`.
     */
    setNodeSize(size: number, compoundAware: boolean): void;
    /**
     * Per-node heat in [0, 1] (NaN where undefined) for dynamic colorings,
     * or null to go back to the display's static coloring
     */
    setHeat(heat: Float64Array | null): void;
    /** Outline these nodes (the region a Monte Carlo trial is perturbing) */
    setRegion(indices: readonly number[]): void;
    /**
     * Draw a multilevel layout's coarse level over the graph, the way groups
     * are drawn: `groupOf[i]` is node i's coarse node. Each coarse node is
     * drawn by its lowest-indexed member as a compound node; the rest are
     * hidden, and edges between coarse nodes become stand-ins. Null goes back
     * to the graph as it is. `setGraph` clears it.
     */
    setLevelGroups(groupOf: Int32Array | null): void;
    /** Focus a node or edge from code, or clear focus (null); doesn't report back */
    setFocus(target: FocusTarget | null): void;
    /** Replace the picked nodes and edges (e.g. clear them after grouping); doesn't report back */
    setPicked(nodes: readonly number[], edges: readonly number[]): void;

    /** Zoom and pan so every node fits in the given part of the screen */
    fit(area: ScreenRect, maxZoom: number): void;
    size(): { width: number; height: number };
    destroy(): void;
}
