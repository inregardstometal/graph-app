import Graph from 'graphology';
import Sigma from 'sigma';
import { sdfCircle, type FragmentLayer } from 'sigma/rendering';
import { colors } from '../../UI/theme';
import type { DisplayParams } from '../params';
import type { GraphView, RendererKind, ScreenRect, ViewEvents, ViewGraph } from './GraphView';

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
}

interface NodeState {
    inRegion: boolean;
    isSelected: boolean;
}

/**
 * Sigma.js (v4) renderer: nodes and edges are instanced WebGL 2 draws, with
 * picking on the GPU and node fill from a custom fragment layer.
 *
 * Positions are graph attributes; sigma redraws on the next frame after they
 * change.
 */
export class SigmaView implements GraphView {
    readonly kind: RendererKind = 'sigma';
    private readonly graph = new Graph<NodeAttributes>({ type: 'undirected', multi: true, allowSelfLoops: true });
    private readonly sigma: Sigma<NodeAttributes>;
    private ids: readonly string[] = [];
    private indexById = new Map<string, number>();
    private degreeRange: [number, number] = [0, 0];
    private display: DisplayParams;
    private dragged: number | null = null;
    private selected: string | null = null;
    private heatOn = false;

    constructor(
        container: HTMLElement,
        private readonly events: ViewEvents,
        display: DisplayParams
    ) {
        this.display = display;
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
            customNodeState: { inRegion: false, isSelected: false },
            styles: {
                nodes: {
                    x: { attribute: 'x' },
                    y: { attribute: 'y' },
                    heat: (a: NodeAttributes) => (this.heatOn ? a.heat : STATIC),
                    color: (a: NodeAttributes) => a.color,
                    // Sizes are radii in graph units, like cytoscape's diameters
                    size: (a: NodeAttributes) => {
                        const r = this.display.nodeSize / 2;
                        // Hot nodes grow so hot spots stand out zoomed out
                        return this.heatOn && a.heat >= 0 ? r * (0.7 + 0.9 * a.heat) : r;
                    },
                    opacity: (_a: NodeAttributes, s: NodeState & { isHighlighted: boolean }, g: { hasHighlighted: boolean }) =>
                        g.hasHighlighted && !s.isHighlighted ? 0.25 : 1,
                    label: (a: NodeAttributes) => (this.display.showLabels ? a.label : ''),
                    labelColor: colors.muted,
                    labelVisibility: () => (this.display.showLabels ? 'auto' : 'hidden'),
                    backdropVisibility: (_a: NodeAttributes, s: NodeState & { isDragged: boolean }) =>
                        s.isSelected || s.inRegion || s.isDragged ? 'visible' : 'hidden',
                    backdropColor: (_a: NodeAttributes, s: NodeState) =>
                        s.isSelected ? 'rgba(208, 124, 255, 0.45)' : 'rgba(255, 179, 71, 0.6)',
                    backdropPadding: () => Math.max(3, this.display.nodeSize * 0.35),
                    backdropArea: 'node',
                    zIndex: (_a: NodeAttributes, s: NodeState) => (s.isSelected ? 2 : s.inRegion ? 1 : 0),
                },
                edges: {
                    color: (_a, s: { isHighlighted: boolean }) => (s.isHighlighted ? colors.accent2 : colors.edge),
                    size: (_a, s: { isHighlighted: boolean }) =>
                        Math.max(0.75, this.display.nodeSize / (s.isHighlighted ? 7 : 12)),
                    opacity: (_a, s: { isHighlighted: boolean }, g: { hasHighlighted: boolean }) =>
                        g.hasHighlighted
                            ? s.isHighlighted
                                ? 0.95
                                : Math.min(this.display.edgeOpacity, 0.06)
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
                renderLabels: display.showLabels,
                hideEdgesOnMove: false,
                stagePadding: 0,
            },
        } as never);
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
        sigma.on('clickNode', ({ node }) => this.select(node === this.selected ? null : node));
        sigma.on('clickStage', () => this.select(null));
        sigma.on('resize', () => events.onResize());
    }

    /** Highlight a node's closed neighbourhood; everything else fades */
    private select(node: string | null) {
        const { sigma, graph } = this;
        if (this.selected) {
            sigma.setNodesState(graph.nodes(), { isHighlighted: false, isSelected: false } as never);
            sigma.setEdgesState(graph.edges(), { isHighlighted: false });
        }
        this.selected = node;
        if (node) {
            sigma.setNodesState([node, ...graph.neighbors(node)], { isHighlighted: true } as never);
            sigma.setNodeState(node, { isSelected: true } as never);
            sigma.setEdgesState(graph.edges(node), { isHighlighted: true });
        }
        this.events.onSelect(node === null ? null : (this.indexById.get(node) ?? null));
    }

    setGraph(view: ViewGraph): void {
        // Refill the same graph rather than swapping in a new one: sigma
        // resets its hover, drag and picking state when the graph is cleared
        const { graph } = this;
        graph.clear();
        const { degrees } = view;
        this.degreeRange = degrees.length ? [Math.min(...degrees), Math.max(...degrees)] : [0, 0];
        view.ids.forEach((id, i) => {
            graph.addNode(id, {
                x: view.positions[2 * i],
                y: view.positions[2 * i + 1],
                label: id,
                degree: degrees[i],
                color: this.staticColor(degrees[i]),
                heat: STATIC,
            });
        });
        for (const edge of view.edges) {
            graph.addEdgeWithKey(edge.id, view.ids[edge.source], view.ids[edge.target]);
        }
        this.ids = view.ids;
        this.indexById = new Map(view.ids.map((id, i) => [id, i]));
        this.dragged = null;
        this.selected = null;
        this.heatOn = false;
        // Index the new nodes now: later position updates assume they exist
        this.sigma.refresh();
    }

    private staticColor(degree: number): string {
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
                attributes.color = this.staticColor(attributes.degree);
                return attributes;
            },
            { attributes: ['color'] }
        );
        this.sigma.setSetting('renderLabels', display.showLabels);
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
        const r = this.display.nodeSize / 2;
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
        camera.setState({ ...zoomed, x: zoomed.x + a.x - b.x, y: zoomed.y + a.y - b.y });
    }

    size() {
        const { width, height } = this.sigma.getDimensions();
        return { width, height };
    }

    destroy(): void {
        this.sigma.kill();
    }

    /** For debugging in the console */
    get core() {
        return this.sigma;
    }
}
