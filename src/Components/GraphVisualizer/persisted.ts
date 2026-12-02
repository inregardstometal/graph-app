import { choiceSlot, restoreLike, slot, type StateSlot } from 'Utils/State';
import {
    algorithmOptions,
    levelCoarseningOptions,
    levelLayoutOptions,
    moveOptions,
    spectralOptions,
    targetingOptions,
} from './Panel/ControlPanel';
import { defaultMetricSettings, type MetricSettings } from './Panel/metricSchedule';
import { DEFAULT_SPEED, speedStops } from './Playback/playback';
import { rendererOptions } from './Rendering/createView';
import { coloringOptions, priorityCostOptions } from './Styling/nodeColoring';
import { transportOptions } from './Toolbar/menus';
import type { Transport } from './Simulation/protocol';
import { sharedMemoryAvailable } from './Simulation/SimulationClient';
import {
    defaultDisplayParams,
    defaultLayoutParams,
    graphTypes,
    type DisplayParams,
    type GraphType,
    type LayoutParams,
} from './params';

/*
    What the visualizer keeps between visits: its settings, not the graph
    itself (an imported graph can be far bigger than storage allows). The
    graph type and size are kept, so the next visit generates the same kind
    of graph.
*/

const values = <T,>(options: readonly { value: T }[]) => options.map((o) => o.value);

export const layoutSlot: StateSlot<LayoutParams> = slot('layout', defaultLayoutParams, {
    algorithm: values(algorithmOptions),
    mlLayout: values(levelLayoutOptions),
    mlCoarsening: values(levelCoarseningOptions),
    spectralKind: values(spectralOptions),
    mcTargeting: values(targetingOptions),
    mcMove: values(moveOptions),
});

export const displaySlot: StateSlot<DisplayParams> = slot('display', defaultDisplayParams, {
    renderer: values(rendererOptions),
    colorBy: values(coloringOptions),
    priorityCost: values(priorityCostOptions),
    follow: ['always', 'untilMoved', 'off'],
});

export const metricSettingsSlot: StateSlot<MetricSettings> = slot('metrics', defaultMetricSettings, {
    mode: ['basic', 'advanced'],
});

export interface GraphSettings {
    type: GraphType;
    nodeCount: number;
    /** Each type's shape parameter, once changed from its default */
    params: Partial<Record<GraphType, number>>;
}

const defaultGraphSettings: GraphSettings = { type: 'grid', nodeCount: 200, params: {} };

export const graphSettingsSlot: StateSlot<GraphSettings> = {
    key: 'graph',
    defaultValue: defaultGraphSettings,
    restore(stored, fallback) {
        const s = restoreLike(stored, fallback, { type: graphTypes.map((t) => t.value) });
        const info = graphTypes.find((t) => t.value === s.type)!;
        const params: Partial<Record<GraphType, number>> = {};
        for (const t of graphTypes) {
            const p = s.params[t.value];
            if (typeof p === 'number' && t.param) params[t.value] = Math.min(t.param.max, Math.max(t.param.min, p));
        }
        return { type: s.type, nodeCount: Math.min(info.maxNodes, Math.max(1, Math.round(s.nodeCount))), params };
    },
};

export const panelOpenSlot = slot('panelOpen', true);
export const speedSlot: StateSlot<number> = {
    key: 'speed',
    defaultValue: DEFAULT_SPEED,
    restore: (stored, fallback) => {
        const speed = restoreLike(stored, fallback);
        return Math.min(speedStops[speedStops.length - 1], Math.max(speedStops[0], speed));
    },
};
export const transportSlot = choiceSlot<Transport>(
    'transport',
    sharedMemoryAvailable() ? 'shared' : 'message',
    values(transportOptions)
);
