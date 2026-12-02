import cytoscape from 'cytoscape';
import { buildStylesheet } from '../Styling/graphStyle';
import type { DisplayParams } from '../params';
import type { FocusTarget, GraphView, RendererKind, ScreenRect, ViewEvents, ViewGraph } from './GraphView';
import { ALWAYS_LABEL_GROUPS } from './picking';
import { groupScale } from './nodeSizing';
import { levelOverlay } from './levelOverlay';

/**
 * Cytoscape.js renderer: canvas 2D, or its experimental WebGL mode (nodes are
 * drawn to a texture atlas with canvas, then batched on the GPU).
 */
export class CytoscapeView implements GraphView {
    readonly kind: RendererKind;
    private readonly cy: cytoscape.Core;
    /** Cytoscape nodes aligned by index with the layout's nodes */
    private nodes: cytoscape.NodeSingular[] = [];
    private indexById = new Map<string, number>();
    private degreeRange: [number, number] = [0, 0];
    private display: DisplayParams;
    private grabbed = new Set<number>();
    /** Diameter of a plain node, in graph units */
    private nodeDiameter: number;
    private compoundAware = true;
    private edges: cytoscape.EdgeSingular[] = [];
    /** The graph as given, for drawing coarse levels over it */
    private view: Pick<ViewGraph, 'ids' | 'edges' | 'nodes'> = { ids: [], edges: [] };
    private labelGroups = false;
    private edgeIndexById = new Map<string, number>();
    /** The focused node or edge */
    private focused: cytoscape.SingularElementArgument | null = null;
    /** Nodes inside a selection box, reported once the box closes */
    private boxed: number[] = [];

    constructor(
        container: HTMLElement,
        private readonly events: ViewEvents,
        display: DisplayParams,
        webgl: boolean
    ) {
        this.kind = webgl ? 'cytoscape-webgl' : 'cytoscape';
        this.display = display;
        this.nodeDiameter = display.nodeSize;
        this.cy = cytoscape({
            container,
            layout: { name: 'preset' },
            minZoom: 0.02,
            maxZoom: 6,
            // Shift-drag on the background boxes nodes into the picked set.
            // Selection state itself is unused (focus and picks are classes),
            // so the box only reports what it covers.
            boxSelectionEnabled: true,
            selectionType: 'additive',
            autounselectify: true,
            webgl,
        });
        this.bindEvents();
    }

    private indexOf(node: cytoscape.NodeSingular) {
        return this.indexById.get(node.id());
    }

    private bindEvents() {
        const { cy, events } = this;
        cy.on('grab', 'node', (e) => {
            const i = this.indexOf(e.target);
            if (i === undefined) return;
            this.grabbed.add(i);
            events.onDragStart(i);
        });
        cy.on('drag', 'node', (e) => {
            const i = this.indexOf(e.target);
            if (i === undefined) return;
            const { x, y } = e.target.position();
            events.onDrag(i, x, y);
        });
        cy.on('free', 'node', (e) => {
            const i = this.indexOf(e.target);
            if (i === undefined) return;
            this.grabbed.delete(i);
            events.onDragEnd(i);
        });
        cy.on('resize', () => events.onResize());
        // Cytoscape reports the user's own pans and zooms as such
        cy.on('dragpan scrollzoom pinchzoom', () => events.onUserViewportChange());

        // Tapping a node focuses it (highlighting its neighborhood); shift-tap
        // toggles nodes and edges in the picked set instead
        cy.on('tap', 'node', (e) => {
            const shift = (e.originalEvent as MouseEvent | undefined)?.shiftKey;
            if (shift) this.togglePicked(e.target);
            else this.select(this.focused === e.target ? null : e.target);
        });
        cy.on('tap', 'edge', (e) => {
            if ((e.originalEvent as MouseEvent | undefined)?.shiftKey) this.togglePicked(e.target);
        });
        // A plain tap on the background (not the end of a pan) clears focus and picks
        cy.on('tap', (e) => {
            if (e.target === cy && !(e.originalEvent as MouseEvent | undefined)?.shiftKey) this.clickAway();
        });
        // Right-click menus
        const at = (e: cytoscape.EventObject) => {
            const original = e.originalEvent as MouseEvent | undefined;
            return [original?.clientX ?? 0, original?.clientY ?? 0] as const;
        };
        cy.on('cxttap', 'node', (e) => {
            const i = this.indexOf(e.target);
            if (i !== undefined) events.onContextMenu({ kind: 'node', index: i }, ...at(e));
        });
        cy.on('cxttap', 'edge', (e) => {
            const i = this.edgeIndexById.get((e.target.id() as string).slice(2));
            if (i !== undefined) events.onContextMenu({ kind: 'edge', index: i }, ...at(e));
        });
        cy.on('cxttap', (e) => {
            if (e.target === cy) events.onContextMenu({ kind: 'stage' }, ...at(e));
        });
        cy.container()?.addEventListener('contextmenu', (e) => e.preventDefault());

        cy.on('box', 'node', (e) => {
            const i = this.indexOf(e.target);
            if (i === undefined) return;
            // One box event per node; report them together
            if (this.boxed.length === 0) queueMicrotask(() => this.finishBox());
            this.boxed.push(i);
        });
    }

    private clickAway() {
        if (this.focused) this.select(null);
        if (this.cy.elements('.picked').nonempty()) {
            this.setPicked([], []);
            this.reportPicks();
        }
    }

    /** Focus a node (or nothing) by clicking, and report it */
    private select(node: cytoscape.NodeSingular | null) {
        this.focus(node);
        this.events.onSelect(node ? (this.indexOf(node) ?? null) : null);
    }

    /** Highlight a node's closed neighbourhood, or an edge and its ends; everything else fades */
    private focus(element: cytoscape.SingularElementArgument | null) {
        const { cy } = this;
        cy.batch(() => {
            cy.elements().removeClass('faded highlight focused');
            if (element?.isNode()) {
                cy.elements().addClass('faded');
                const hood = element.closedNeighborhood();
                hood.removeClass('faded');
                hood.edges().addClass('highlight');
                element.addClass('focused');
            } else if (element?.isEdge()) {
                cy.elements().addClass('faded');
                element.union(element.connectedNodes()).removeClass('faded');
                element.addClass('highlight');
            }
        });
        this.focused = element;
    }

    setFocus(target: FocusTarget | null): void {
        const element = target ? (target.kind === 'node' ? this.nodes[target.index] : this.edges[target.index]) : undefined;
        this.focus(element && !element.removed() ? element : null);
    }

    private togglePicked(element: cytoscape.SingularElementArgument) {
        element.toggleClass('picked');
        this.reportPicks();
    }

    private finishBox() {
        const boxed = this.boxed;
        this.boxed = [];
        this.cy.batch(() => {
            for (const i of boxed) this.nodes[i]?.addClass('picked');
        });
        this.reportPicks();
    }

    private reportPicks() {
        const nodes: number[] = [];
        const edges: number[] = [];
        this.nodes.forEach((n, i) => n.hasClass('picked') && nodes.push(i));
        this.edges.forEach((e, i) => e.hasClass('picked') && edges.push(i));
        this.events.onPickChange(nodes, edges);
    }

    setPicked(nodes: readonly number[], edges: readonly number[]): void {
        this.cy.batch(() => {
            this.cy.elements('.picked').removeClass('picked');
            for (const i of nodes) this.nodes[i]?.addClass('picked');
            for (const i of edges) this.edges[i]?.addClass('picked');
        });
    }

    setGraph(graph: ViewGraph): void {
        const { cy } = this;
        const { degrees } = graph;
        this.degreeRange = degrees.length ? [Math.min(...degrees), Math.max(...degrees)] : [0, 0];
        const labelGroups = (graph.nodes?.filter((n) => n.kind === 'group').length ?? 0) <= ALWAYS_LABEL_GROUPS;
        cy.batch(() => {
            cy.elements().remove();
            cy.add([
                ...graph.ids.map((id, i) => {
                    const meta = graph.nodes?.[i];
                    const leafCount = meta?.leafCount ?? 1;
                    return {
                        group: 'nodes' as const,
                        data: {
                            id,
                            degree: degrees[i],
                            score: 0,
                            kind: meta?.kind ?? 'node',
                            label: meta?.label ?? id,
                            leafCount,
                            // A handful of groups are always labelled with how many nodes they hold
                            groupLabel: labelGroups || this.display.showLabels ? `${meta?.label ?? id} · ${leafCount}` : '',
                            sizeScale: groupScale(leafCount, this.compoundAware),
                        },
                        position: { x: graph.positions[2 * i], y: graph.positions[2 * i + 1] },
                    };
                }),
                // Prefix edge ids: cytoscape shares one id space across nodes and edges
                ...graph.edges.map((edge) => ({
                    group: 'edges' as const,
                    data: {
                        id: `e:${edge.id}`,
                        source: graph.ids[edge.source],
                        target: graph.ids[edge.target],
                        synthetic: edge.synthetic ?? false,
                        weightScale: 1 + Math.log2(edge.weight ?? 1),
                    },
                })),
            ]);
        });
        cy.style(this.stylesheet());
        this.nodes = graph.ids.map((id) => cy.getElementById(id));
        this.indexById = new Map(graph.ids.map((id, i) => [id, i]));
        this.edges = graph.edges.map((e) => cy.getElementById(`e:${e.id}`));
        this.view = graph;
        this.labelGroups = labelGroups;
        this.edgeIndexById = new Map(graph.edges.map((e, i) => [e.id, i]));
        this.grabbed.clear();
        this.focused = null;
        this.boxed = [];
    }

    setLevelGroups(groupOf: Int32Array | null): void {
        const { cy, nodes, edges, view } = this;
        const overlay = groupOf && groupOf.length === view.ids.length ? levelOverlay(view, groupOf) : null;
        const labelLevel = overlay !== null && (overlay.groupCount <= ALWAYS_LABEL_GROUPS || this.display.showLabels);
        cy.batch(() => {
            cy.remove('edge.level-stand-in');
            nodes.forEach((node, i) => {
                const meta = view.nodes?.[i];
                const levelLeaves = overlay ? overlay.leafCount[i] : 0;
                const leafCount = levelLeaves > 0 ? levelLeaves : (meta?.leafCount ?? 1);
                node.data({
                    kind: levelLeaves > 0 ? 'group' : (meta?.kind ?? 'node'),
                    leafCount,
                    sizeScale: groupScale(leafCount, this.compoundAware),
                    groupLabel:
                        levelLeaves > 0
                            ? labelLevel
                                ? `${levelLeaves}`
                                : ''
                            : this.labelGroups || this.display.showLabels
                              ? `${meta?.label ?? view.ids[i]} · ${leafCount}`
                              : '',
                });
                node.toggleClass('level-hidden', overlay !== null && overlay.nodeHidden[i] === 1);
            });
            edges.forEach((edge, e) => edge.toggleClass('level-hidden', overlay !== null && overlay.edgeHidden[e] === 1));
            if (overlay) {
                cy.add(
                    overlay.standIns.map(({ source, target, weight }, k) => ({
                        group: 'edges' as const,
                        classes: 'level-stand-in',
                        data: {
                            id: `lvl:${k}`,
                            source: view.ids[source],
                            target: view.ids[target],
                            synthetic: true,
                            weightScale: 1 + Math.log2(weight),
                        },
                    }))
                );
            }
        });
    }

    setPositions(xy: Float64Array): void {
        const { nodes, grabbed } = this;
        this.cy.batch(() => {
            for (let i = 0; i < nodes.length; i++) {
                if (!grabbed.has(i)) nodes[i].position({ x: xy[2 * i], y: xy[2 * i + 1] });
            }
        });
    }

    nodePosition(index: number) {
        const node = this.nodes[index];
        return node ? node.position() : null;
    }

    setDisplay(display: DisplayParams): void {
        this.display = display;
        this.cy.style(this.stylesheet());
    }

    private stylesheet() {
        return buildStylesheet({ ...this.display, nodeSize: this.nodeDiameter }, this.degreeRange);
    }

    setNodeSize(size: number, compoundAware: boolean): void {
        if (size === this.nodeDiameter && compoundAware === this.compoundAware) return;
        const rescaleGroups = compoundAware !== this.compoundAware;
        this.nodeDiameter = size;
        this.compoundAware = compoundAware;
        if (rescaleGroups) {
            this.cy.batch(() => {
                for (const node of this.nodes) {
                    node.data('sizeScale', groupScale(node.data('leafCount') as number, compoundAware));
                }
            });
        }
        this.cy.style(this.stylesheet());
    }

    setHeat(heat: Float64Array | null): void {
        if (!heat) return;
        const { nodes } = this;
        this.cy.batch(() => {
            for (let i = 0; i < nodes.length; i++) {
                const h = heat[i];
                nodes[i].data('score', Number.isNaN(h) ? -1 : h);
            }
        });
    }

    setRegion(indices: readonly number[]): void {
        const { cy, nodes } = this;
        cy.batch(() => {
            cy.nodes('.mc-region').removeClass('mc-region');
            for (const i of indices) nodes[i]?.addClass('mc-region');
        });
    }

    fit(area: ScreenRect, maxZoom: number): void {
        const { cy } = this;
        if (cy.elements().empty()) return;
        const bb = cy.elements().boundingBox();
        const zoom = Math.min(
            maxZoom,
            (area.x2 - area.x1) / Math.max(bb.w, 1),
            (area.y2 - area.y1) / Math.max(bb.h, 1)
        );
        cy.viewport({
            zoom,
            pan: {
                x: (area.x1 + area.x2) / 2 - zoom * (bb.x1 + bb.w / 2),
                y: (area.y1 + area.y2) / 2 - zoom * (bb.y1 + bb.h / 2),
            },
        });
    }

    size() {
        return { width: this.cy.width(), height: this.cy.height() };
    }

    destroy(): void {
        this.cy.destroy();
    }

    /** For debugging in the console */
    get core() {
        return this.cy;
    }
}
