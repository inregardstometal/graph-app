import Graph from 'graphology';
import Sigma from 'sigma';
import { sdfCircle, type FragmentLayer } from 'sigma/rendering';
import { colors } from '../../UI/theme';
import type { DisplayParams } from '../params';
import type { FocusTarget, GraphView, RendererKind, ScreenRect, ViewEvents, ViewGraph } from './GraphView';
import { ALWAYS_LABEL_GROUPS, pickColors } from './picking';
import { groupScale } from './nodeSizing';
import { levelOverlay } from './levelOverlay';

/** Graph attribute value meaning "use the static color" rather than the heat ramp */
const STATIC = -2;

const rgb = (hex: string): [number, number, number] => {
    const n = parseInt(hex.slice(1), 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

const mixHex = (a: string, b: string, t: number) => {
    const [ar, ag, ab] = rgb(a);
    const [br, bg, bb] = rgb(b);
    const c = (x: number, y: number) => Math.round((x + (y - x) * t) * 255);
    return `rgb(${c(ar, br)}, ${c(ag, bg)}, ${c(ab, bb)})`;
};

/**
 * Node fill computed on the GPU. Each node carries one float, `heat`:
 * - STATIC (−2): use the node's static color (degree, or single color)
 * - −1: the signal is undefined for this node (grey)
 * - [0, 1]: a position on the cold → mid → hot ramp
 */
const heatLayer = (): FragmentLayer => ({
    name: 'heat',
    uniforms: [
        { name: 'u_heatCold', type: 'vec3', value: rgb(colors.heatCold) },
        { name: 'u_heatMid', type: 'vec3', value: rgb(colors.heatMid) },
        { name: 'u_heatHot', type: 'vec3', value: rgb(colors.heatHot) },
        { name: 'u_heatNone', type: 'vec3', value: rgb(colors.heatNone) },
    ],
    attributes: [
        { name: 'heat', size: 1, type: WebGL2RenderingContext.FLOAT, source: 'heat' },
        { name: 'baseColor', size: 4, type: WebGL2RenderingContext.UNSIGNED_BYTE, normalized: true, source: 'color' },
    ],
    // language=GLSL
    glsl: /* glsl */ `
vec4 layer_heat(float v_heat, vec4 v_baseColor, vec3 u_heatCold, vec3 u_heatMid, vec3 u_heatHot, vec3 u_heatNone) {
  if (v_heat < -1.5) return v_baseColor;
  if (v_heat < 0.0) return vec4(u_heatNone, 1.0);
  vec3 c = v_heat <= 0.5
    ? mix(u_heatCold, u_heatMid, v_heat * 2.0)
    : mix(u_heatMid, u_heatHot, (v_heat - 0.5) * 2.0);
  return vec4(c, 1.0);
}
`,
});

interface NodeAttributes {
    x: number;
    y: number;
    label: string;
    degree: number;
    color: string;
    heat: number;
    /** A compound node standing for `leafCount` ground-truth nodes */
    group: boolean;
    leafCount: number;
    /** Drawn for a multilevel layout's coarse node of this many ground-truth nodes (0: not) */
    levelLeaves: number;
    /** Hidden while a multilevel layout's coarse level is shown */
    hidden: boolean;
}

interface EdgeAttributes {
    /** A stand-in for `weight` ground-truth edges hidden by grouping */
    synthetic: boolean;
    weight: number;
    hidden: boolean;
}

/** Drawn as a compound node: a group, or a coarse node of a multilevel layout */
const asGroup = (a: NodeAttributes) => a.group || a.levelLeaves > 0;
const leavesOf = (a: NodeAttributes) => (a.levelLeaves > 0 ? a.levelLeaves : a.leafCount);
/** Keys of the stand-in edges a coarse level adds (outside the edge id space) */
const LEVEL_EDGE = '__coarse-level__:';

interface NodeState {
    inRegion: boolean;
    isSelected: boolean;
    isPicked: boolean;
}

interface EdgeState {
    isPicked: boolean;
}

type NodeStyleState = NodeState & { isDragged: boolean; isHighlighted: boolean };
type EdgeStyleState = EdgeState & { isHighlighted: boolean };

/**
 * Sigma.js (v4) renderer: nodes and edges are instanced WebGL 2 draws, with
 * picking on the GPU and node fill from a custom fragment layer.
 *
 * Positions are graph attributes; sigma redraws on the next frame after they
 * change.
 */
export class SigmaView implements GraphView {
    readonly kind: RendererKind = 'sigma';
    private readonly graph = new Graph<NodeAttributes, EdgeAttributes>({ type: 'undirected', multi: true, allowSelfLoops: true });
    private readonly sigma: Sigma<NodeAttributes, EdgeAttributes>;
    private ids: readonly string[] = [];
    private indexById = new Map<string, number>();
    private edgeIds: readonly string[] = [];
    private edgeIndexById = new Map<string, number>();
    private degreeRange: [number, number] = [0, 0];
    private display: DisplayParams;
    private dragged: number | null = null;
    /** The focused node or edge, by key */
    private focused: { kind: 'node' | 'edge'; key: string } | null = null;
    private heatOn = false;
    /** Diameter of a plain node, in graph units */
    private nodeDiameter: number;
    private compoundAware = true;
    /** Few enough groups to always label them */
    private labelGroups = false;
    private groupsInGraph = 0;
    /** The graph as given, for drawing coarse levels over it */
    private view: Pick<ViewGraph, 'ids' | 'edges' | 'nodes'> = { ids: [], edges: [] };
    private levelEdges: string[] = [];
    private readonly pickedNodes = new Set<string>();
    private readonly pickedEdges = new Set<string>();
    /** Shift-drag selection box, in viewport pixels */
    private box: { x0: number; y0: number; x1: number; y1: number } | null = null;
    private readonly boxElement: HTMLDivElement;
    /** Set while `fit` moves the camera, so its moves aren't taken for the user's */
    private fitting = false;

    constructor(
        container: HTMLElement,
        private readonly events: ViewEvents,
        display: DisplayParams
    ) {
        this.display = display;
        this.nodeDiameter = display.nodeSize;
        // Styles read `this.display` when evaluated (arrow functions keep
        // `this`), so display changes only need a refresh
        this.sigma = new Sigma(this.graph, container, {
            primitives: {
                nodes: {
                    shapes: [sdfCircle()],
                    variables: { heat: { type: 'number', default: STATIC } },
                    layers: [heatLayer()],
                },
            },
            customNodeState: { inRegion: false, isSelected: false, isPicked: false },
            customEdgeState: { isPicked: false },
            styles: {
                nodes: {
                    x: { attribute: 'x' },
                    y: { attribute: 'y' },
                    heat: (a: NodeAttributes) => (this.heatOn ? a.heat : STATIC),
                    color: (a: NodeAttributes) => a.color,
                    // Sizes are radii in graph units, like cytoscape's diameters
                    visibility: (a: NodeAttributes) => (a.hidden ? 'hidden' : 'visible'),
                    size: (a: NodeAttributes) => {
                        const r = this.nodeDiameter / 2;
                        if (asGroup(a)) return r * groupScale(leavesOf(a), this.compoundAware);
                        // Hot nodes grow so hot spots stand out zoomed out
                        return this.heatOn && a.heat >= 0 ? r * (0.7 + 0.9 * a.heat) : r;
                    },
                    opacity: (_a: NodeAttributes, s: NodeStyleState, g: { hasHighlighted: boolean }) =>
                        g.hasHighlighted && !s.isHighlighted ? 0.25 : 1,
                    // A handful of groups are always labelled with how many
                    // nodes they hold; many follow the label setting, thinned
                    // out where they'd overlap
                    label: (a: NodeAttributes) =>
                        a.levelLeaves > 0 && (this.labelGroups || this.display.showLabels)
                            ? `${a.levelLeaves}`
                            : a.group && (this.labelGroups || this.display.showLabels)
                            ? `${a.label} · ${a.leafCount}`
                            : this.display.showLabels
                              ? a.label
                              : '',
                    labelColor: colors.muted,
                    labelVisibility: (a: NodeAttributes) =>
                        asGroup(a) && this.labelGroups ? 'visible' : this.display.showLabels ? 'auto' : 'hidden',
                    backdropVisibility: (a: NodeAttributes, s: NodeStyleState) =>
                        s.isSelected || s.isPicked || s.inRegion || s.isDragged || asGroup(a) ? 'visible' : 'hidden',
                    backdropColor: (_a: NodeAttributes, s: NodeStyleState) =>
                        s.isSelected
                            ? 'rgba(208, 124, 255, 0.45)'
                            : s.isPicked
                              ? pickColors.backdrop
                              : s.inRegion || s.isDragged
                                ? 'rgba(255, 179, 71, 0.6)'
                                : pickColors.groupRing,
                    // Padding is in screen pixels, whatever the node size
                    backdropPadding: (_a: NodeAttributes, s: NodeStyleState) => (s.isPicked ? 5 : 3.5),
                    backdropArea: 'node',
                    zIndex: (_a: NodeAttributes, s: NodeStyleState) => (s.isSelected ? 3 : s.isPicked ? 2 : s.inRegion ? 1 : 0),
                },
                edges: {
                    visibility: (a: EdgeAttributes) => (a.hidden ? 'hidden' : 'visible'),
                    color: (a: EdgeAttributes, s: EdgeStyleState) =>
                        s.isPicked ? pickColors.edge : s.isHighlighted ? colors.accent2 : a.synthetic ? pickColors.synthetic : colors.edge,
                    // Stand-in edges thicken with the number of edges they replace
                    size: (a: EdgeAttributes, s: EdgeStyleState) => {
                        const base = this.nodeDiameter / (s.isHighlighted || s.isPicked ? 7 : 12);
                        return a.synthetic ? base * (1 + Math.log2(a.weight)) : base;
                    },
                    opacity: (a: EdgeAttributes, s: EdgeStyleState, g: { hasHighlighted: boolean }) =>
                        s.isPicked
                            ? 1
                            : g.hasHighlighted
                              ? s.isHighlighted
                                  ? 0.95
                                  : Math.min(this.display.edgeOpacity, 0.06)
                              : a.synthetic
                                ? Math.min(1, this.display.edgeOpacity * 1.5)
                                : this.display.edgeOpacity,
                },
            },
            settings: {
                autoRescale: false,
                itemSizesReference: 'positions',
                // Sizes scale exactly with zoom, as in cytoscape (sigma's
                // default grows them more slowly than the zoom)
                zoomToSizeRatioFunction: (ratio: number) => ratio,
                enableNodeDrag: true,
                // Edges can be shift-clicked into a group selection
                enableEdgeEvents: true,
                renderLabels: true,
                hideEdgesOnMove: false,
                stagePadding: 0,
            },
        } as never);

        this.boxElement = document.createElement('div');
        Object.assign(this.boxElement.style, {
            position: 'absolute',
            display: 'none',
            pointerEvents: 'none',
            border: `1px dashed ${pickColors.edge}`,
            background: pickColors.boxFill,
            borderRadius: '3px',
            zIndex: '2',
        });
        container.appendChild(this.boxElement);
        this.bindEvents();
    }

    private bindEvents() {
        const { sigma, events } = this;
        sigma.on('nodeDragStart', ({ node }) => {
            const i = this.indexById.get(node);
            if (i === undefined) return;
            this.dragged = i;
            events.onDragStart(i);
        });
        sigma.on('nodeDrag', ({ node }) => {
            const i = this.indexById.get(node);
            if (i === undefined) return;
            const { x, y } = this.graph.getNodeAttributes(node);
            events.onDrag(i, x, y);
        });
        sigma.on('nodeDragEnd', ({ node }) => {
            const i = this.indexById.get(node);
            this.dragged = null;
            if (i !== undefined) events.onDragEnd(i);
        });
        // Sigma doesn't report clicks that end a drag (pan), so a click on
        // the stage is a deliberate click away
        sigma.on('clickNode', ({ node, event }) => {
            if (event.original.shiftKey) this.togglePicked('node', node);
            else this.select(node === this.focusedNode() ? null : node);
        });
        sigma.on('clickEdge', ({ edge, event }) => {
            if (event.original.shiftKey) this.togglePicked('edge', edge);
        });
        sigma.on('clickStage', ({ event }) => {
            if (!event.original.shiftKey) this.clickAway();
        });
        // Sigma reports a second click in quick succession as a double click
        // instead of a click (and zooms, which is turned off here). Treat it
        // as the click it replaces: shift-clicking several items quickly, or
        // clicking one node and then another, must not be lost. A second
        // plain click on the same node keeps it focused.
        sigma.on('doubleClickNode', ({ node, event, preventSigmaDefault }) => {
            preventSigmaDefault();
            if (event.original.shiftKey) this.togglePicked('node', node);
            else if (node !== this.focusedNode()) this.select(node);
        });
        sigma.on('doubleClickEdge', ({ edge, event, preventSigmaDefault }) => {
            preventSigmaDefault();
            if (event.original.shiftKey) this.togglePicked('edge', edge);
        });
        sigma.on('doubleClickStage', ({ event, preventSigmaDefault }) => {
            preventSigmaDefault();
            if (!event.original.shiftKey) this.clickAway();
        });
        sigma.on('resize', () => events.onResize());
        // Any camera move not made by fit is the user's: a pan, a wheel or
        // pinch zoom, or the inertia that carries on after a pan
        sigma.getCamera().on('updated', () => {
            if (!this.fitting) events.onUserViewportChange();
        });

        // Right-click menus
        const at = (event: { original: MouseEvent | TouchEvent }) => {
            const e = event.original as MouseEvent;
            return [e.clientX, e.clientY] as const;
        };
        sigma.on('rightClickNode', ({ node, event }) => {
            const i = this.indexById.get(node);
            if (i !== undefined) events.onContextMenu({ kind: 'node', index: i }, ...at(event));
        });
        sigma.on('rightClickEdge', ({ edge, event }) => {
            const i = this.edgeIndexById.get(edge);
            if (i !== undefined) events.onContextMenu({ kind: 'edge', index: i }, ...at(event));
        });
        sigma.on('rightClickStage', ({ event }) => events.onContextMenu({ kind: 'stage' }, ...at(event)));
        this.sigma.getContainer().addEventListener('contextmenu', (e) => e.preventDefault());

        // Shift-drag on the stage draws a selection box instead of panning
        sigma.on('downStage', ({ event }) => {
            if (!event.original.shiftKey) return;
            this.box = { x0: event.x, y0: event.y, x1: event.x, y1: event.y };
            this.drawBox();
        });
        sigma.on('moveBody', ({ event, preventSigmaDefault }) => {
            if (!this.box) return;
            preventSigmaDefault();
            this.box.x1 = event.x;
            this.box.y1 = event.y;
            this.drawBox();
        });
        sigma.getMouseCaptor().on('mouseup', () => this.finishBox());
    }

    private drawBox() {
        const { box, boxElement } = this;
        if (!box) {
            boxElement.style.display = 'none';
            return;
        }
        Object.assign(boxElement.style, {
            display: 'block',
            left: `${Math.min(box.x0, box.x1)}px`,
            top: `${Math.min(box.y0, box.y1)}px`,
            width: `${Math.abs(box.x1 - box.x0)}px`,
            height: `${Math.abs(box.y1 - box.y0)}px`,
        });
    }

    private finishBox() {
        const box = this.box;
        if (!box) return;
        this.box = null;
        this.drawBox();
        const [x1, x2] = [Math.min(box.x0, box.x1), Math.max(box.x0, box.x1)];
        const [y1, y2] = [Math.min(box.y0, box.y1), Math.max(box.y0, box.y1)];
        // A shift-click on the stage, not a drag
        if (x2 - x1 < 3 && y2 - y1 < 3) return;
        const inside: string[] = [];
        this.graph.forEachNode((node, { x, y }) => {
            const p = this.sigma.graphToViewport({ x, y });
            if (p.x >= x1 && p.x <= x2 && p.y >= y1 && p.y <= y2) inside.push(node);
        });
        if (inside.length === 0) return;
        for (const node of inside) this.pickedNodes.add(node);
        this.sigma.setNodesState(inside, { isPicked: true } as never);
        this.reportPicks();
    }

    private togglePicked(kind: 'node' | 'edge', key: string) {
        if (kind === 'node') {
            const on = !this.pickedNodes.has(key);
            if (on) this.pickedNodes.add(key);
            else this.pickedNodes.delete(key);
            this.sigma.setNodeState(key, { isPicked: on } as never);
        } else {
            const on = !this.pickedEdges.has(key);
            if (on) this.pickedEdges.add(key);
            else this.pickedEdges.delete(key);
            this.sigma.setEdgeState(key, { isPicked: on } as never);
        }
        this.reportPicks();
    }

    private reportPicks() {
        const nodes = [...this.pickedNodes].map((id) => this.indexById.get(id)).filter((i): i is number => i !== undefined);
        const edges = [...this.pickedEdges].map((id) => this.edgeIndexById.get(id)).filter((i): i is number => i !== undefined);
        this.events.onPickChange(nodes, edges);
    }

    setPicked(nodes: readonly number[], edges: readonly number[]): void {
        const { sigma, graph, edgeIds } = this;
        if (this.pickedNodes.size) sigma.setNodesState([...this.pickedNodes].filter((n) => graph.hasNode(n)), { isPicked: false } as never);
        if (this.pickedEdges.size) sigma.setEdgesState([...this.pickedEdges].filter((e) => graph.hasEdge(e)), { isPicked: false } as never);
        this.pickedNodes.clear();
        this.pickedEdges.clear();
        for (const i of nodes) if (this.ids[i] !== undefined) this.pickedNodes.add(this.ids[i]);
        for (const i of edges) if (edgeIds[i] !== undefined) this.pickedEdges.add(edgeIds[i]);
        if (this.pickedNodes.size) sigma.setNodesState([...this.pickedNodes], { isPicked: true } as never);
        if (this.pickedEdges.size) sigma.setEdgesState([...this.pickedEdges], { isPicked: true } as never);
    }

    private focusedNode() {
        return this.focused?.kind === 'node' ? this.focused.key : null;
    }

    /** A plain click on empty stage: clear focus and picks */
    private clickAway() {
        if (this.focused) this.select(null);
        if (this.pickedNodes.size + this.pickedEdges.size > 0) {
            this.setPicked([], []);
            this.reportPicks();
        }
    }

    /** Focus a node (or nothing) by clicking, and report it */
    private select(node: string | null) {
        this.focus(node === null ? null : { kind: 'node', key: node });
        this.events.onSelect(node === null ? null : (this.indexById.get(node) ?? null));
    }

    /**
     * Highlight a node's closed neighbourhood, or an edge and its ends;
     * everything else fades
     */
    private focus(target: { kind: 'node' | 'edge'; key: string } | null) {
        const { sigma, graph } = this;
        if (this.focused) {
            sigma.setNodesState(graph.nodes(), { isHighlighted: false, isSelected: false } as never);
            sigma.setEdgesState(graph.edges(), { isHighlighted: false } as never);
        }
        this.focused = target;
        if (target?.kind === 'node') {
            const node = target.key;
            sigma.setNodesState([node, ...graph.neighbors(node)], { isHighlighted: true } as never);
            sigma.setNodeState(node, { isSelected: true } as never);
            sigma.setEdgesState(graph.edges(node), { isHighlighted: true } as never);
        } else if (target?.kind === 'edge') {
            sigma.setNodesState(graph.extremities(target.key), { isHighlighted: true } as never);
            sigma.setEdgeState(target.key, { isHighlighted: true } as never);
        }
    }

    setFocus(target: FocusTarget | null): void {
        const key = target ? (target.kind === 'node' ? this.ids[target.index] : this.edgeIds[target.index]) : undefined;
        const exists = key !== undefined && (target!.kind === 'node' ? this.graph.hasNode(key) : this.graph.hasEdge(key));
        this.focus(exists ? { kind: target!.kind, key } : null);
    }

    setGraph(view: ViewGraph): void {
        // Refill the same graph rather than swapping in a new one: sigma
        // resets its hover, drag and picking state when the graph is cleared
        const { graph } = this;
        graph.clear();
        const { degrees } = view;
        this.degreeRange = degrees.length ? [Math.min(...degrees), Math.max(...degrees)] : [0, 0];
        view.ids.forEach((id, i) => {
            const meta = view.nodes?.[i];
            const group = meta?.kind === 'group';
            graph.addNode(id, {
                x: view.positions[2 * i],
                y: view.positions[2 * i + 1],
                label: meta?.label ?? id,
                degree: degrees[i],
                color: this.staticColor(degrees[i], group),
                heat: STATIC,
                group,
                leafCount: meta?.leafCount ?? 1,
                levelLeaves: 0,
                hidden: false,
            });
        });
        for (const edge of view.edges) {
            graph.addEdgeWithKey(edge.id, view.ids[edge.source], view.ids[edge.target], {
                synthetic: edge.synthetic ?? false,
                weight: edge.weight ?? 1,
                hidden: false,
            });
        }
        this.ids = view.ids;
        this.view = view;
        this.levelEdges = [];
        this.groupsInGraph = view.nodes?.filter((n) => n.kind === 'group').length ?? 0;
        this.labelGroups = this.groupsInGraph <= ALWAYS_LABEL_GROUPS;
        this.indexById = new Map(view.ids.map((id, i) => [id, i]));
        this.edgeIds = view.edges.map((e) => e.id);
        this.edgeIndexById = new Map(view.edges.map((e, i) => [e.id, i]));
        this.dragged = null;
        this.focused = null;
        this.heatOn = false;
        this.pickedNodes.clear();
        this.pickedEdges.clear();
        this.box = null;
        this.drawBox();
        // Index the new nodes now: later position updates assume they exist
        this.sigma.refresh();
    }

    setLevelGroups(groupOf: Int32Array | null): void {
        const { graph, view } = this;
        for (const key of this.levelEdges) if (graph.hasEdge(key)) graph.dropEdge(key);
        this.levelEdges = [];
        const overlay = groupOf && groupOf.length === view.ids.length ? levelOverlay(view, groupOf) : null;

        let i = 0;
        graph.updateEachNodeAttributes(
            (_key, attributes) => {
                attributes.levelLeaves = overlay ? overlay.leafCount[i] : 0;
                attributes.hidden = overlay ? overlay.nodeHidden[i] === 1 : false;
                attributes.color = this.staticColor(attributes.degree, asGroup(attributes));
                i++;
                return attributes;
            },
            { attributes: ['levelLeaves', 'hidden', 'color'] }
        );
        const edgeIndex = this.edgeIndexById;
        graph.updateEachEdgeAttributes(
            (key, attributes) => {
                const e = edgeIndex.get(key);
                attributes.hidden = overlay !== null && e !== undefined && overlay.edgeHidden[e] === 1;
                return attributes;
            },
            { attributes: ['hidden'] }
        );
        overlay?.standIns.forEach(({ source, target, weight }, k) => {
            const key = `${LEVEL_EDGE}${k}`;
            graph.addEdgeWithKey(key, view.ids[source], view.ids[target], { synthetic: true, weight, hidden: false });
            this.levelEdges.push(key);
        });
        this.labelGroups = (overlay ? overlay.groupCount : this.groupsInGraph) <= ALWAYS_LABEL_GROUPS;
        this.sigma.refresh();
    }

    private staticColor(degree: number, group: boolean): string {
        if (group) return pickColors.group;
        const [lo, hi] = this.degreeRange;
        if (this.display.colorBy !== 'degree' || hi <= lo) return colors.accent;
        return mixHex(colors.nodeLow, colors.nodeHigh, (degree - lo) / (hi - lo));
    }

    setPositions(xy: Float64Array): void {
        const dragged = this.dragged;
        let i = 0;
        this.graph.updateEachNodeAttributes(
            (_key, attributes) => {
                if (i !== dragged) {
                    attributes.x = xy[2 * i];
                    attributes.y = xy[2 * i + 1];
                }
                i++;
                return attributes;
            },
            { attributes: ['x', 'y'] }
        );
    }

    nodePosition(index: number) {
        const id = this.ids[index];
        if (id === undefined || !this.graph.hasNode(id)) return null;
        const { x, y } = this.graph.getNodeAttributes(id);
        return { x, y };
    }

    setDisplay(display: DisplayParams): void {
        this.display = display;
        this.graph.updateEachNodeAttributes(
            (_key, attributes) => {
                attributes.color = this.staticColor(attributes.degree, asGroup(attributes));
                return attributes;
            },
            { attributes: ['color'] }
        );
        this.sigma.refresh();
    }

    setNodeSize(size: number, compoundAware: boolean): void {
        if (size === this.nodeDiameter && compoundAware === this.compoundAware) return;
        this.nodeDiameter = size;
        this.compoundAware = compoundAware;
        this.sigma.refresh();
    }

    setHeat(heat: Float64Array | null): void {
        this.heatOn = heat !== null;
        let i = 0;
        this.graph.updateEachNodeAttributes(
            (_key, attributes) => {
                const h = heat ? heat[i] : STATIC;
                attributes.heat = heat ? (Number.isNaN(h) ? -1 : h) : STATIC;
                i++;
                return attributes;
            },
            { attributes: ['heat'] }
        );
    }

    setRegion(indices: readonly number[]): void {
        const { sigma, graph } = this;
        sigma.setNodesState(graph.nodes(), { inRegion: false } as never);
        if (indices.length > 0) {
            sigma.setNodesState(
                indices.map((i) => this.ids[i]).filter((id) => id !== undefined),
                { inRegion: true } as never
            );
        }
    }

    fit(area: ScreenRect, maxZoom: number): void {
        const { sigma, graph } = this;
        if (graph.order === 0) return;
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        graph.forEachNode((_key, { x, y }) => {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
        });
        // Leave room for node radii, as cytoscape's bounding box does
        const r = this.nodeDiameter / 2;
        minX -= r;
        maxX += r;
        minY -= r;
        maxY += r;

        const camera = sigma.getCamera();
        const state = camera.getState();
        // Pixels per graph unit at the current camera
        const o = sigma.graphToViewport({ x: 0, y: 0 });
        const u = sigma.graphToViewport({ x: 1, y: 0 });
        const pxPerUnit = Math.hypot(u.x - o.x, u.y - o.y);
        if (!(pxPerUnit > 0)) return;

        const width = Math.max(maxX - minX, 1);
        const height = Math.max(maxY - minY, 1);
        const targetPxPerUnit = Math.min(
            maxZoom,
            (area.x2 - area.x1) / width,
            (area.y2 - area.y1) / height
        );
        const zoomed = { ...state, ratio: (state.ratio * pxPerUnit) / targetPxPerUnit };

        // Then pan so the bounding box centre lands on the area's centre
        const centre = sigma.graphToViewport({ x: (minX + maxX) / 2, y: (minY + maxY) / 2 }, { cameraState: zoomed });
        const target = { x: (area.x1 + area.x2) / 2, y: (area.y1 + area.y2) / 2 };
        const a = sigma.viewportToFramedGraph(centre, { cameraState: zoomed });
        const b = sigma.viewportToFramedGraph(target, { cameraState: zoomed });
        this.fitting = true;
        try {
            camera.setState({ ...zoomed, x: zoomed.x + a.x - b.x, y: zoomed.y + a.y - b.y });
        } finally {
            this.fitting = false;
        }
    }

    size() {
        const { width, height } = this.sigma.getDimensions();
        return { width, height };
    }

    destroy(): void {
        this.sigma.kill();
        this.boxElement.remove();
    }

    /** For debugging in the console */
    get core() {
        return this.sigma;
    }
}
