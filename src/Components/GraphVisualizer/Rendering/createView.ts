import type { DisplayParams } from '../params';
import { CytoscapeView } from './CytoscapeView';
import type { GraphView, RendererKind, ViewEvents } from './GraphView';
import { SigmaView } from './SigmaView';

export const rendererOptions: { value: RendererKind; label: string; hint: string }[] = [
    {
        value: 'sigma',
        label: 'Sigma.js (WebGL 2)',
        hint: 'Instanced GPU drawing; node colors computed in a fragment shader.',
    },
    {
        value: 'cytoscape',
        label: 'Cytoscape.js (canvas)',
        hint: 'The original renderer: canvas 2D, drawn on the CPU.',
    },
    {
        value: 'cytoscape-webgl',
        label: 'Cytoscape.js (WebGL, experimental)',
        hint: 'Cytoscape’s experimental WebGL mode: nodes drawn to a texture atlas with canvas, then batched on the GPU.',
    },
];

export function createView(kind: RendererKind, container: HTMLElement, events: ViewEvents, display: DisplayParams): GraphView {
    switch (kind) {
        case 'cytoscape':
            return new CytoscapeView(container, events, display, false);
        case 'cytoscape-webgl':
            return new CytoscapeView(container, events, display, true);
        case 'sigma':
        default:
            return new SigmaView(container, events, display);
    }
}
