import type { DisplayParams } from '../params';

/** Available renderers */
export type RendererKind = 'sigma' | 'cytoscape' | 'cytoscape-webgl';

/** A graph as the renderer sees it: nodes by index, in layout order */
export interface ViewGraph {
    readonly ids: readonly string[];
    readonly edges: readonly { readonly id: string; readonly source: number; readonly target: number }[];
    readonly degrees: readonly number[];
    /** Initial positions: x of node i at 2i, y at 2i + 1 */
    readonly positions: Float64Array;
}

/** What the renderer reports back */
export interface ViewEvents {
    onDragStart(index: number): void;
    /** A dragged node moved to (x, y) in graph coordinates */
    onDrag(index: number, x: number, y: number): void;
    onDragEnd(index: number): void;
    /** A node was selected, or the selection cleared (null) */
    onSelect(index: number | null): void;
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
 * dragging and selection highlighting.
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

    /** Sizes, labels, edge opacity, and degree or single coloring */
    setDisplay(display: DisplayParams): void;
    /**
     * Per-node heat in [0, 1] (NaN where undefined) for dynamic colorings,
     * or null to go back to the display's static coloring
     */
    setHeat(heat: Float64Array | null): void;
    /** Outline these nodes (the region a Monte Carlo trial is perturbing) */
    setRegion(indices: readonly number[]): void;

    /** Zoom and pan so every node fits in the given part of the screen */
    fit(area: ScreenRect, maxZoom: number): void;
    size(): { width: number; height: number };
    destroy(): void;
}
