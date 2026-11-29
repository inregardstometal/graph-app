import cytoscape from 'cytoscape';
import { buildStylesheet } from '../Styling/graphStyle';
import type { DisplayParams } from '../params';
import type { GraphView, RendererKind, ScreenRect, ViewEvents, ViewGraph } from './GraphView';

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

    constructor(
        container: HTMLElement,
        private readonly events: ViewEvents,
        display: DisplayParams,
        webgl: boolean
    ) {
        this.kind = webgl ? 'cytoscape-webgl' : 'cytoscape';
        this.display = display;
        this.cy = cytoscape({
            container,
            layout: { name: 'preset' },
            minZoom: 0.02,
            maxZoom: 6,
            boxSelectionEnabled: false,
            selectionType: 'single',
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

        // Selecting a node highlights its neighborhood
        cy.on('select', 'node', (e) => {
            cy.batch(() => {
                cy.elements().addClass('faded');
                const hood = e.target.closedNeighborhood();
                hood.removeClass('faded');
                hood.edges().addClass('highlight');
            });
            events.onSelect(this.indexOf(e.target) ?? null);
        });
        cy.on('unselect', 'node', () => {
            cy.batch(() => cy.elements().removeClass('faded highlight'));
            events.onSelect(null);
        });
    }

    setGraph(graph: ViewGraph): void {
        const { cy } = this;
        const { degrees } = graph;
        this.degreeRange = degrees.length ? [Math.min(...degrees), Math.max(...degrees)] : [0, 0];
        cy.batch(() => {
            cy.elements().remove();
            cy.add([
                ...graph.ids.map((id, i) => ({
                    group: 'nodes' as const,
                    data: { id, degree: degrees[i], score: 0 },
                    position: { x: graph.positions[2 * i], y: graph.positions[2 * i + 1] },
                })),
                // Prefix edge ids: cytoscape shares one id space across nodes and edges
                ...graph.edges.map((edge) => ({
                    group: 'edges' as const,
                    data: { id: `e:${edge.id}`, source: graph.ids[edge.source], target: graph.ids[edge.target] },
                })),
            ]);
        });
        cy.style(buildStylesheet(this.display, this.degreeRange));
        this.nodes = graph.ids.map((id) => cy.getElementById(id));
        this.indexById = new Map(graph.ids.map((id, i) => [id, i]));
        this.grabbed.clear();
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
        this.cy.style(buildStylesheet(display, this.degreeRange));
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
