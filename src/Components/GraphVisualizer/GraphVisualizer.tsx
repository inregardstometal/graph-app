import styled from '@emotion/styled';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    formatNames,
    getCoarseningAlgorithm,
    parseGraphFile,
    unknownStability,
    type Attributes,
    type Graph,
    type HierarchySpec,
    type ParsedGraph,
} from 'Graph';
import { colors, fonts, glass, radius, accentGradient } from '../UI/theme';
import { IconButton } from '../UI/controls';
import { ControlPanel } from './Panel/ControlPanel';
import type { MetricSettings } from './Panel/metricSchedule';
import { StatsHud, type SelectedNode, type SimStats } from './Overlays/StatsHud';
import { coloringOption, type NodeScores } from './Styling/nodeColoring';
import type { ScoreLegend } from './Panel/NodeColoringSection';
import { createView } from './Rendering/createView';
import { autoNodeSize } from './Rendering/nodeSizing';
import { levelOverlay, visibleLevel, type LevelOverlay } from './Rendering/levelOverlay';
import type { ContextTarget, FocusTarget, GraphView, RendererKind, ViewEvents, ViewGraph } from './Rendering/GraphView';
import { PerfMeter } from './Overlays/PerfMeter';
import { GroupBar } from './Overlays/GroupBar';
import { SelectionSummary } from './Overlays/SelectionSummary';
import { selectionRows, type SelectionRow } from './Overlays/selectionRows';
import { usePersistentState, useStateStore } from 'Utils/State';
import {
    displaySlot,
    graphSettingsSlot,
    layoutSlot,
    metricSettingsSlot,
    panelOpenSlot,
    speedSlot,
    transportSlot,
} from './persisted';
import { NodeInspector, type Inspection } from './Overlays/NodeInspector';
import { labelOf, leavesOf, propertyRows, summarizeAttributes } from './Overlays/inspect';
import { GraphContextMenu, type GraphMenuActions } from './Overlays/GraphContextMenu';
import { MenuBar, type MenuDef } from './Toolbar/MenuBar';
import {
    CoarsenMenu,
    GraphMenu,
    ShortcutsMenu,
    SimulationMenu,
    ViewMenu,
    transportOptions,
    type DatasetInfo,
    type LastCoarsening,
} from './Toolbar/menus';
import { rendererOptions } from './Rendering/createView';
import { createPerfCounters } from './Overlays/perf';
import { SpeedControl } from './Playback/SpeedControl';
import { SnapshotInterpolator, playbackRate, stepSpeed } from './Playback/playback';
import { createSimulationClient, sharedMemoryAvailable, type SimulationClient } from './Simulation/SimulationClient';
import type {
    GraphSpec,
    MetricRecords,
    ScoreRequest,
    SimCommand,
    SimEvent,
    SimMode,
    SimPerf,
    SimSnapshot,
    Transport,
} from './Simulation/protocol';
import {
    CheckIcon,
    FastForwardIcon,
    InfinityIcon,
    FitIcon,
    GridIcon,
    PanelIcon,
    PauseIcon,
    PlayIcon,
    ShuffleIcon,
    SparkIcon,
    StepIcon,
    ZapIcon,
} from '../UI/icons';
import {
    generateGraph,
    graphTypes,
    type DisplayParams,
    type GraphType,
    type LayoutParams,
} from './params';

/*
    LAYOUT
*/

const Stage = styled.div`
    position: relative;
    width: 100%;
    height: 100%;
    overflow: hidden;
    font-family: ${fonts.sans};
    color: ${colors.text};
    background:
        radial-gradient(1200px 800px at 12% -10%, rgba(99, 102, 241, 0.22), transparent 60%),
        radial-gradient(900px 700px at 105% 110%, rgba(208, 124, 255, 0.16), transparent 60%),
        radial-gradient(rgba(255, 255, 255, 0.05) 1px, transparent 1px) 0 0 / 26px 26px,
        ${colors.bg};
`;

const Canvas = styled.div`
    position: absolute;
    inset: 0;
`;

const LeftColumn = styled.div`
    position: absolute;
    top: 76px;
    left: 16px;
    width: 300px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    z-index: 10;
    /* max-height is set to end above the stats HUD */
`;

const Title = styled.div`
    display: flex;
    align-items: center;
    gap: 9px;
    padding: 0 8px 0 2px;

    .logo {
        display: grid;
        place-items: center;
        width: 30px;
        height: 30px;
        border-radius: 50%;
        background: ${accentGradient};
        color: #0b0d18;
        box-shadow: 0 6px 18px -6px rgba(208, 124, 255, 0.7);
    }
    h1 {
        margin: 0;
        font-size: 13.5px;
        font-weight: 650;
        letter-spacing: -0.01em;
        white-space: nowrap;
    }
`;

const DropOverlay = styled.div`
    position: absolute;
    inset: 12px;
    display: grid;
    place-items: center;
    border: 2px dashed rgba(139, 157, 255, 0.6);
    border-radius: ${radius.lg};
    background: rgba(8, 10, 18, 0.55);
    color: ${colors.text};
    font-size: 15px;
    font-weight: 600;
    z-index: 40;
    pointer-events: none;
`;

const Dock = styled.div`
    ${glass}
    position: absolute;
    bottom: 16px;
    /* The strip between the HUD and the parameter panel is symmetric */
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 6px;
    border-radius: ${radius.pill};
    z-index: 10;

    button {
        border-radius: ${radius.pill};
    }

    /* Too narrow to fit beside the HUD: stack the HUD above the dock */
    @media (max-width: 1060px) {
        left: 16px;
        transform: none;
    }
`;

const Divider = styled.span`
    width: 1px;
    height: 22px;
    margin: 0 4px;
    background: ${colors.line};
`;

const PlayGroup = styled.div`
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 0 4px;
`;

const PlayButton = styled.button<{ playing: boolean }>`
    position: relative;
    display: grid;
    place-items: center;
    width: 50px;
    height: 50px;
    border: none;
    border-radius: 50%;
    color: #0b0d18;
    background: ${accentGradient};
    box-shadow: ${(p) =>
        p.playing
            ? '0 0 0 6px rgba(139, 157, 255, 0.18), 0 8px 24px -6px rgba(208, 124, 255, 0.8)'
            : '0 8px 24px -8px rgba(208, 124, 255, 0.7)'};
    cursor: pointer;
    transition: transform 120ms ease, box-shadow 200ms ease;

    &:hover {
        transform: scale(1.05);
    }
    &:active {
        transform: scale(0.96);
    }
    &:focus-visible {
        outline: 2px solid ${colors.accent};
        outline-offset: 3px;
    }
`;

/** Marks the play button that stops by itself on convergence */
const AutoStopBadge = styled.span`
    position: absolute;
    right: -2px;
    bottom: -2px;
    display: grid;
    place-items: center;
    width: 17px;
    height: 17px;
    border-radius: 50%;
    background: ${colors.bg};
    color: ${colors.success};
    border: 1.5px solid ${colors.success};
`;

/** Secondary play button for continuous runs: gradient ring, filled when active */
const LoopButton = styled.button<{ playing: boolean }>`
    display: grid;
    place-items: center;
    width: 42px;
    height: 42px;
    border-radius: 50%;
    border: 2px solid transparent;
    color: ${(p) => (p.playing ? '#0b0d18' : colors.text)};
    background: ${(p) =>
        p.playing
            ? `${accentGradient} border-box`
            : `linear-gradient(#141829, #141829) padding-box, ${accentGradient} border-box`};
    box-shadow: ${(p) =>
        p.playing ? '0 0 0 5px rgba(139, 157, 255, 0.18), 0 8px 24px -6px rgba(208, 124, 255, 0.8)' : 'none'};
    cursor: pointer;
    transition: transform 120ms ease, box-shadow 200ms ease;

    &:hover {
        transform: scale(1.06);
    }
    &:active {
        transform: scale(0.95);
    }
    &:focus-visible {
        outline: 2px solid ${colors.accent};
        outline-offset: 3px;
    }
`;

/** Marks the Fit button while following is paused */
const PausedDot = styled.span`
    position: absolute;
    top: 7px;
    right: 7px;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: ${colors.warning};
    box-shadow: 0 0 0 2px ${colors.bg};
`;

/** Space the floating panels take up at each edge of the viewport */
const PANEL_INSET = 16 + 300 + 16;
const DOCK_INSET = 92;
const FIT_MARGIN = 32;
const MAX_FIT_ZOOM = 2;
const HISTORY_LENGTH = 240;
/** Largest graph the importer accepts */
const MAX_IMPORT_NODES = 50_000;
/** Imports with more edges than this switch live metrics off (crossings are O(E²)) */
const LIVE_METRICS_EDGE_LIMIT = 5_000;
/** Imports with more nodes than this (and no positions) are laid out with the multilevel algorithm */
const MULTILEVEL_FROM = 500;
/** Members listed in the inspector for a group */
const MEMBER_SAMPLE = 8;

/**
 * An imported graph by node index, with starting positions when the file had
 * them (rescaled so a typical edge is one spacing long, and centred)
 */
function importSpec(parsed: ParsedGraph, spacing: number): { spec: GraphSpec; positions?: Float64Array } {
    const ids = parsed.nodes.map((n) => n.id);
    const index = new Map(ids.map((id, i) => [id, i]));
    const spec: GraphSpec = {
        ids,
        edges: parsed.edges.map((e) => ({ id: e.id, source: index.get(e.source)!, target: index.get(e.target)! })),
    };
    if (!parsed.positions) return { spec };
    const raw = ids.map((id) => parsed.positions!.get(id)!);
    const lengths = spec.edges
        .map((e) => Math.hypot(raw[e.source].x - raw[e.target].x, raw[e.source].y - raw[e.target].y))
        .filter((d) => d > 0)
        .sort((a, b) => a - b);
    const typical = lengths.length ? lengths[lengths.length >> 1] : 1;
    const scale = spacing / typical;
    const cx = raw.reduce((sum, p) => sum + p.x, 0) / raw.length;
    const cy = raw.reduce((sum, p) => sum + p.y, 0) / raw.length;
    const positions = new Float64Array(ids.length * 2);
    raw.forEach((p, i) => {
        positions[2 * i] = (p.x - cx) * scale;
        positions[2 * i + 1] = (p.y - cy) * scale;
    });
    return { spec, positions };
}

/** Node sizes follow a moving layout at most this often */
const SIZING_INTERVAL_MS = 250;

/**
 * A generated graph by node index, as the simulation and renderer see it:
 * duplicate node ids and edges to unknown nodes dropped
 */
function graphSpecOf(graph: Graph): GraphSpec {
    const ids: string[] = [];
    const index = new Map<string, number>();
    for (const node of graph.nodes) {
        if (index.has(node.data.id)) continue;
        index.set(node.data.id, ids.length);
        ids.push(node.data.id);
    }
    const seen = new Set<string>();
    const edges: { id: string; source: number; target: number }[] = [];
    for (const { data } of graph.edges) {
        const source = index.get(data.source);
        const target = index.get(data.target);
        if (source === undefined || target === undefined || seen.has(data.id)) continue;
        seen.add(data.id);
        edges.push({ id: data.id, source, target });
    }
    return { ids, edges };
}

/** Nodes and edges gathered for grouping, by id in the visible graph */
interface Picks {
    nodes: readonly string[];
    edges: readonly string[];
    /** Nodes grouping them would cover (picked nodes plus ends of picked edges) */
    size: number;
    /** Picked nodes that are groups */
    groups: readonly string[];
    /** The picked nodes and edges by index in the visible graph */
    nodeIndices: readonly number[];
    edgeIndices: readonly number[];
}

/** Nothing picked for grouping */
const noPicks: Picks = { nodes: [], edges: [], size: 0, groups: [], nodeIndices: [], edgeIndices: [] };

function picksOf(graph: ViewGraph, nodes: readonly number[], edges: readonly number[]): Picks {
    const members = new Set(nodes);
    for (const i of edges) {
        const e = graph.edges[i];
        if (e) members.add(e.source).add(e.target);
    }
    return {
        nodes: nodes.map((i) => graph.ids[i]),
        edges: edges.map((i) => graph.edges[i].id),
        size: members.size,
        groups: nodes.filter((i) => graph.nodes?.[i]?.kind === 'group').map((i) => graph.ids[i]),
        nodeIndices: nodes,
        edgeIndices: edges,
    };
}

/** How coarsened the visible graph is */
interface Grouping {
    groups: number;
    /** Deepest nesting */
    depth: number;
    /** Ground-truth nodes */
    leaves: number;
}

/** The selected node, for the HUD and the inspector */
type Selection = SelectedNode & { inspection: Inspection };

const idleStats: SimStats = {
    status: 'idle',
    iteration: 0,
    energy: 0,
    stepSize: 0,
    stale: 0,
    stalePatience: 0,
    details: {},
    stability: unknownStability,
};

const GraphVisualizer = () => {
    /*
        STATE
    */
    // Settings are kept between visits (see persisted.ts)
    const store = useStateStore();
    const [layoutParams, setLayoutParams] = usePersistentState(layoutSlot);
    const [display, setDisplay] = usePersistentState(displaySlot);
    const [graphSettings, setGraphSettings] = usePersistentState(graphSettingsSlot);
    const { type: graphType, nodeCount, params: graphParams } = graphSettings;
    // Mirrors the simulation's mode, as reported in its frames
    const [mode, setMode] = useState<SimMode>('idle');
    const [stats, setStats] = useState<SimStats>(idleStats);
    const [history, setHistory] = useState<number[]>([]);
    const [counts, setCounts] = useState({ nodes: 0, edges: 0 });
    const [selected, setSelected] = useState<Selection | null>(null);
    const [dataset, setDataset] = useState<DatasetInfo | null>(null);
    const [importError, setImportError] = useState<string | null>(null);
    const [dragging, setDragging] = useState(false);
    /** The node whose details were closed (they reopen for the next node) */
    const [inspectorClosedFor, setInspectorClosedFor] = useState<string | null>(null);
    const [panelOpen, setPanelOpen] = usePersistentState(panelOpenSlot);
    const [speed, setSpeed] = usePersistentState(speedSlot);
    const [transport, setTransport] = usePersistentState(transportSlot);
    const [metricSettings, setMetricSettings] = usePersistentState(metricSettingsSlot);
    const [metricRecords, setMetricRecords] = useState<MetricRecords>({});
    const [scoreLegend, setScoreLegend] = useState<ScoreLegend | null>(null);
    const [picks, setPicks] = useState<Picks>(noPicks);
    /** The focused node or edge (a focused node is also `selected`) */
    const [focus, setFocus] = useState<FocusTarget | null>(null);
    const [grouping, setGrouping] = useState<Grouping>({ groups: 0, depth: 0, leaves: 0 });
    const [lastCoarsening, setLastCoarsening] = useState<LastCoarsening | null>(null);
    /** The visible graph, for building menus (the renderer and loop use viewGraphRef) */
    const [viewGraph, setViewGraph] = useState<ViewGraph | null>(null);
    const [contextMenu, setContextMenu] = useState<{ x: number; y: number; target: ContextTarget } | null>(null);
    /** Algorithm of the coarsening in flight, to label its result */
    const pendingCoarsenRef = useRef<string | null>(null);

    /*
        REFS (state the render loop and event handlers read without re-rendering)
    */
    const containerRef = useRef<HTMLDivElement | null>(null);
    const leftColumnRef = useRef<HTMLDivElement | null>(null);
    const hudRef = useRef<HTMLDivElement | null>(null);
    const viewRef = useRef<GraphView | null>(null);
    const clientRef = useRef<SimulationClient | null>(null);
    // The ground truth as sent to the simulation, the groups over it, and the
    // visible graph the renderer draws (both as the simulation last reported)
    const specRef = useRef<GraphSpec | null>(null);
    const hierarchyRef = useRef<HierarchySpec>({ groups: [] });
    // Imported node properties (main thread only), and each group's children
    const nodeAttributesRef = useRef(new Map<string, Attributes>());
    const groupChildrenRef = useRef(new Map<string, readonly string[]>());
    /** A group's member summary, kept while the same group stays selected */
    const memberCacheRef = useRef<{ key: string; group: NonNullable<Inspection['group']> } | null>(null);
    const viewGraphRef = useRef<ViewGraph | null>(null);
    /** The structure on screen, and the multilevel layout's coarse level over it (null: none) */
    const structureVersionRef = useRef(-1);
    const levelGroupsRef = useRef<Int32Array | null>(null);
    /** What the coarse level draws, for sizing nodes by it */
    const levelOverlayRef = useRef<LevelOverlay | null>(null);
    const degreesRef = useRef<number[]>([]);
    // Positions: as last read from the simulation, and as drawn
    const readBufferRef = useRef(new Float64Array(0));
    const drawnRef = useRef(new Float64Array(0));
    const interpRef = useRef(new SnapshotInterpolator());
    const lastReadRef = useRef({ version: -1, snapVersion: -1 });
    const grabbedRef = useRef(new Set<number>());
    const selectedIndexRef = useRef<number | null>(null);
    const historyRef = useRef<number[]>([]);
    const snapshotRef = useRef<SimSnapshot | null>(null);
    const nodeScoresRef = useRef<NodeScores | null>(null);
    const regionKeyRef = useRef('');
    const perfRef = useRef(createPerfCounters());
    // Node sizing: the size last applied, when, and each node's leaf count
    const nodeSizeRef = useRef(0);
    const lastSizingRef = useRef(0);
    /** The last size applied was only part of the way to its target (eased) */
    const sizingPendingRef = useRef(false);
    const leafCountsRef = useRef<number[]>([]);
    const simPerfRef = useRef<SimPerf | null>(null);

    const layoutParamsRef = useRef(layoutParams);
    const displayRef = useRef(display);
    const metricSettingsRef = useRef(metricSettings);
    const speedRef = useRef(speed);
    const modeRef = useRef(mode);
    useEffect(() => {
        layoutParamsRef.current = layoutParams;
    }, [layoutParams]);
    useEffect(() => {
        displayRef.current = display;
    }, [display]);
    useEffect(() => {
        metricSettingsRef.current = metricSettings;
    }, [metricSettings]);
    useEffect(() => {
        speedRef.current = speed;
    }, [speed]);
    useEffect(() => {
        modeRef.current = mode;
    }, [mode]);

    const send = useCallback((command: SimCommand) => clientRef.current?.send(command), []);
    const rateFor = (p: LayoutParams, s: number) => playbackRate(s, p.stepsPerFrame);
    const scoreRequest = (d: DisplayParams): ScoreRequest => ({ coloring: d.colorBy, priorityCost: d.priorityCost });

    /*
        HELPERS
    */
    const panelOpenRef = useRef(panelOpen);
    useEffect(() => {
        panelOpenRef.current = panelOpen;
    }, [panelOpen]);

    /** The part of the screen the graph is fitted into: what the floating panels leave uncovered */
    const fitArea = useCallback(() => {
        const view = viewRef.current;
        if (!view) return null;
        const { width, height } = view.size();
        // Fall back to the full viewport when the panels leave too little room
        const left = width - 2 * PANEL_INSET > 240 ? PANEL_INSET : 0;
        const right = panelOpenRef.current && left ? PANEL_INSET : left ? 16 : 0;
        const area = {
            x1: left + FIT_MARGIN,
            x2: width - right - FIT_MARGIN,
            // Below the menu bar
            y1: 64 + FIT_MARGIN,
            y2: height - DOCK_INSET - FIT_MARGIN,
        };
        return area;
    }, []);

    /** Fit the graph into the area left uncovered by the floating panels */
    const fit = useCallback(() => {
        const area = fitArea();
        if (area) viewRef.current?.fit(area, MAX_FIT_ZOOM);
    }, [fitArea]);

    /*
        FOLLOWING THE LAYOUT
    */
    /** You've panned or zoomed since following last started (see FollowMode) */
    const viewMovedRef = useRef(false);
    const [viewMoved, setViewMoved] = useState(false);
    /** Whether the camera should follow the layout now */
    const following = useCallback(() => {
        const mode = displayRef.current.follow;
        return mode === 'always' || (mode === 'untilMoved' && !viewMovedRef.current);
    }, []);
    /** A fresh start (new graph, new layout, Fit): follow again */
    const resumeFollowing = useCallback(() => {
        viewMovedRef.current = false;
        setViewMoved(false);
    }, []);
    const onUserViewportChange = useCallback(() => {
        if (viewMovedRef.current) return;
        viewMovedRef.current = true;
        setViewMoved(true);
    }, []);
    /** Fit on request (the Fit button, F, the menu): also resumes following */
    const fitAndFollow = useCallback(() => {
        resumeFollowing();
        fit();
    }, [fit, resumeFollowing]);

    /**
     * Size nodes: as set, or from the drawn layout (see nodeSizing). Small
     * changes are ignored and moderate ones eased in, so sizes don't flicker
     * while a layout spreads out; `force` applies the new size at once.
     */
    const applyNodeSize = useCallback(
        (force: boolean) => {
            const view = viewRef.current;
            const graph = viewGraphRef.current;
            const area = fitArea();
            if (!view || !graph || !area) return;
            const display = displayRef.current;
            // Coarse levels are always laid out compound-aware, and sized by what they draw
            const overlay = levelOverlayRef.current;
            const compoundAware = overlay ? true : layoutParamsRef.current.compoundAware;
            let size = display.nodeSize;
            if (display.autoSize) {
                const drawn = overlay
                    ? visibleLevel(overlay, graph, drawnRef.current, leafCountsRef.current)
                    : { positions: drawnRef.current, edges: graph.edges, leafCounts: leafCountsRef.current };
                const sizing = autoNodeSize({
                    ...drawn,
                    compoundAware,
                    area: { width: area.x2 - area.x1, height: area.y2 - area.y1 },
                    maxZoom: MAX_FIT_ZOOM,
                    scale: display.sizeScale,
                });
                if (!sizing) return;
                size = sizing.nodeSize;
                const previous = nodeSizeRef.current;
                sizingPendingRef.current = false;
                if (!force && previous > 0) {
                    const ratio = size / previous;
                    if (Math.abs(ratio - 1) < 0.04) return;
                    if (ratio > 2 / 3 && ratio < 1.5) {
                        size = previous + (size - previous) / 2;
                        sizingPendingRef.current = true;
                    }
                }
            }
            nodeSizeRef.current = size;
            lastSizingRef.current = performance.now();
            view.setNodeSize(size, compoundAware);
        },
        [fitArea]
    );

    // The left column (selection summary, performance) ends above the stats
    // HUD, whose height changes with what it shows
    useEffect(() => {
        const column = leftColumnRef.current;
        const hud = hudRef.current;
        if (!column || !hud) return;
        const update = () => {
            const room = hud.getBoundingClientRect().top - column.getBoundingClientRect().top - 12;
            column.style.maxHeight = `${Math.max(120, room)}px`;
        };
        const observer = new ResizeObserver(update);
        observer.observe(hud);
        window.addEventListener('resize', update);
        update();
        return () => {
            observer.disconnect();
            window.removeEventListener('resize', update);
        };
    }, []);

    // Re-fit into the space the panel frees up or takes away
    useEffect(() => {
        if (following()) fit();
    }, [panelOpen, fit, following]);

    const readSelected = useCallback((): Selection | null => {
        const index = selectedIndexRef.current;
        const graph = viewGraphRef.current;
        if (index === null || !graph || index >= graph.ids.length) return null;
        const drawn = drawnRef.current;
        const scores = nodeScoresRef.current;
        const meta = graph.nodes?.[index];
        const id = graph.ids[index];
        const attributes = nodeAttributesRef.current;
        const signal = scores
            ? { label: coloringOption(displayRef.current.colorBy).label, value: scores.raw[index] }
            : undefined;
        const isGroup = meta?.kind === 'group';

        // A group's members change only with the structure: summarise once
        let group: Inspection['group'];
        if (isGroup) {
            const key = `${id}|${hierarchyRef.current.groups.length}|${meta!.leafCount}`;
            if (memberCacheRef.current?.key !== key) {
                const leaves = leavesOf(id, groupChildrenRef.current);
                memberCacheRef.current = {
                    key,
                    group: {
                        leafCount: meta!.leafCount,
                        height: meta!.height ?? 1,
                        sample: leaves.slice(0, MEMBER_SAMPLE).map((leaf) => labelOf(leaf, attributes.get(leaf))),
                        attributes: summarizeAttributes(leaves.map((leaf) => attributes.get(leaf) ?? {})),
                    },
                };
            }
            group = memberCacheRef.current.group;
        }
        const x = drawn[2 * index] ?? 0;
        const y = drawn[2 * index + 1] ?? 0;
        const degree = degreesRef.current[index] ?? 0;
        return {
            id,
            group: isGroup ? { label: meta!.label, leafCount: meta!.leafCount, height: meta!.height ?? 1 } : undefined,
            degree,
            x,
            y,
            signal,
            inspection: {
                id,
                label: isGroup ? meta!.label : labelOf(id, attributes.get(id)),
                degree,
                x,
                y,
                properties: isGroup ? [] : propertyRows(attributes.get(id) ?? {}),
                group,
                signal,
            },
        };
    }, []);

    /*
        SIMULATION EVENTS
    */
    /** A new visible graph from the simulation: draw it, and reset everything indexed by node */
    const applyStructure = useCallback(
        (event: Extract<SimEvent, { type: 'structure' }>) => {
            const { graph, positions, hierarchy } = event;
            const count = graph.ids.length;
            const degrees = Array.from({ length: count }, () => 0);
            for (const e of graph.edges) {
                degrees[e.source]++;
                degrees[e.target]++;
            }
            // Plain nodes are labelled from the data where it has labels
            const attributes = nodeAttributesRef.current;
            const nodes = attributes.size
                ? graph.nodes.map((n, i) => (n.kind === 'node' ? { ...n, label: labelOf(graph.ids[i], attributes.get(graph.ids[i])) } : n))
                : graph.nodes;
            const viewGraph: ViewGraph = { ids: graph.ids, edges: graph.edges, degrees, positions, nodes };
            groupChildrenRef.current = new Map(hierarchy.groups.map((g) => [g.id, g.children]));
            viewGraphRef.current = viewGraph;
            structureVersionRef.current = event.structureVersion;
            levelGroupsRef.current = null;
            levelOverlayRef.current = null;
            leafCountsRef.current = graph.nodes.map((n) => n.leafCount);
            hierarchyRef.current = hierarchy;
            degreesRef.current = degrees;
            readBufferRef.current = new Float64Array(count * 2);
            drawnRef.current = Float64Array.from(positions);
            interpRef.current.push(positions, true, performance.now());
            lastReadRef.current = { version: -1, snapVersion: -1 };
            regionKeyRef.current = '';
            grabbedRef.current.clear();
            selectedIndexRef.current = null;
            nodeScoresRef.current = null;
            historyRef.current = [];
            viewRef.current?.setGraph(viewGraph);
            applyNodeSize(true);

            setViewGraph(viewGraph);
            setContextMenu(null);
            setPicks(noPicks);
            setSelected(null);
            setFocus(null);
            setCounts({ nodes: count, edges: graph.edges.length });
            setGrouping({
                groups: hierarchy.groups.length,
                depth: graph.nodes.reduce((d, n) => Math.max(d, n.height), 0),
                leaves: graph.nodes.reduce((sum, n) => sum + n.leafCount, 0),
            });
            if (event.reason === 'load') {
                setMetricRecords({});
                setLastCoarsening(null);
            }
            if (event.reason === 'coarsen' && pendingCoarsenRef.current) {
                setLastCoarsening({ algorithm: pendingCoarsenRef.current, levels: event.levels ?? [] });
                pendingCoarsenRef.current = null;
            }
            // A new graph is a fresh start; regrouping keeps a view you chose
            if (event.reason === 'load') resumeFollowing();
            if (event.reason === 'load' || following()) fit();
        },
        [fit, applyNodeSize, following, resumeFollowing]
    );

    const handleEvent = useCallback(
        (event: SimEvent) => {
            switch (event.type) {
                case 'structure':
                    applyStructure(event);
                    break;
                case 'frame': {
                    const snapshot = event.snapshot;
                    const previous = snapshotRef.current;
                    snapshotRef.current = snapshot;
                    if (snapshot.mode !== modeRef.current) {
                        modeRef.current = snapshot.mode;
                        setMode(snapshot.mode);
                        // Frame the layout where a run came to rest
                        const stopped = snapshot.status === 'converged' || snapshot.status === 'limit';
                        if (stopped && following()) fit();
                    }
                    if (snapshot.energy > 0 && snapshot.iteration !== previous?.iteration) {
                        const h = historyRef.current;
                        h.push(Math.log10(snapshot.energy));
                        if (h.length > HISTORY_LENGTH) h.shift();
                    }
                    if (snapshot.regionKey !== regionKeyRef.current) {
                        regionKeyRef.current = snapshot.regionKey;
                        viewRef.current?.setRegion(snapshot.region);
                    }
                    setStats({
                        status: snapshot.status,
                        iteration: snapshot.iteration,
                        energy: snapshot.energy,
                        stepSize: snapshot.stepSize,
                        stale: snapshot.stale,
                        stalePatience: snapshot.stalePatience,
                        details: snapshot.details,
                        stability: snapshot.stability,
                    });
                    setHistory(historyRef.current.slice());
                    setSelected(readSelected());
                    break;
                }
                case 'levelGroups':
                    // Draw a multilevel layout's coarse level the way groups are drawn
                    if (event.structureVersion !== structureVersionRef.current) break;
                    levelGroupsRef.current = event.groupOf;
                    viewRef.current?.setLevelGroups(event.groupOf);
                    levelOverlayRef.current =
                        event.groupOf && viewGraphRef.current ? levelOverlay(viewGraphRef.current, event.groupOf) : null;
                    applyNodeSize(true);
                    break;
                case 'metrics':
                    setMetricRecords(event.records);
                    break;
                case 'scores': {
                    const scores = event.scores;
                    nodeScoresRef.current = scores;
                    viewRef.current?.setHeat(scores?.heat ?? null);
                    setScoreLegend(scores ? { min: scores.min, max: scores.max, elapsedMs: scores.elapsedMs } : null);
                    setSelected(readSelected());
                    break;
                }
                case 'perf':
                    simPerfRef.current = event.perf;
                    break;
                case 'error':
                    console.error('Simulation error:', event.message);
                    break;
            }
        },
        [applyStructure, applyNodeSize, fit, readSelected, following]
    );

    /*
        RENDER LOOP: draws whatever the simulation last published, every frame
    */
    useEffect(() => {
        let raf = 0;
        let wasMoving = false;
        const frame = (now: number) => {
            raf = requestAnimationFrame(frame);
            const client = clientRef.current;
            const view = viewRef.current;
            if (!client || !view) return;
            const start = performance.now();

            const buffer = readBufferRef.current;
            const read = client.readPositions(buffer);
            const last = lastReadRef.current;
            const fresh = read !== null && read.version !== last.version;
            if (fresh) {
                interpRef.current.push(buffer, read.snapVersion !== last.snapVersion, now);
                lastReadRef.current = read;
            }
            const moving = fresh || interpRef.current.moving(now);
            if (moving) {
                interpRef.current.sample(now, drawnRef.current);
                // The renderer leaves a node being dragged where the pointer has it
                view.setPositions(drawnRef.current);
                // Hold the camera still while a node is dragged, so it stays under the pointer
                if (following() && grabbedRef.current.size === 0) fit();
            }
            // Follow the layout while it moves, finish easing, and size once more
            // when it comes to rest (a quick solve can finish between updates)
            if (wasMoving && !moving) applyNodeSize(false);
            else if ((fresh || sizingPendingRef.current) && now - lastSizingRef.current > SIZING_INTERVAL_MS) {
                applyNodeSize(false);
            }
            wasMoving = moving;

            const perf = perfRef.current;
            perf.frames++;
            perf.renderMs += performance.now() - start;
        };
        raf = requestAnimationFrame(frame);
        return () => cancelAnimationFrame(raf);
    }, [fit, applyNodeSize, following]);

    /*
        GRAPH LOADING
    */
    /** Send a ground-truth graph (with optional groups and starting positions) to the current client */
    const sendLoad = useCallback(
        (spec: GraphSpec, positions?: Float64Array, hierarchy?: HierarchySpec) => {
            send({
                type: 'load',
                graph: spec,
                params: layoutParamsRef.current,
                metrics: metricSettingsRef.current,
                scores: scoreRequest(displayRef.current),
                rate: rateFor(layoutParamsRef.current, speedRef.current),
                positions,
                hierarchy,
            });
        },
        [send]
    );

    /**
     * Generate a new graph, give it to the simulation, and start it. The
     * renderer gets it back from the simulation, with starting positions.
     */
    const loadGraph = useCallback(
        (type: GraphType, n: number, param?: number) => {
            const spec = graphSpecOf(generateGraph(type, n, param));
            specRef.current = spec;
            nodeAttributesRef.current = new Map();
            hierarchyRef.current = { groups: [] };
            sendLoad(spec);
            send({ type: 'run', mode: 'running' });
        },
        [send, sendLoad]
    );

    /** Read a graph file, and load it like a generated graph (with its properties kept for the inspector) */
    const importFile = useCallback(
        async (file: File) => {
            let parsed: ParsedGraph;
            try {
                parsed = parseGraphFile(file.name, await file.text());
            } catch (error) {
                setImportError(error instanceof Error ? error.message : String(error));
                return;
            }
            if (parsed.nodes.length > MAX_IMPORT_NODES) {
                setImportError(
                    `${parsed.nodes.length.toLocaleString()} nodes is more than this app handles (${MAX_IMPORT_NODES.toLocaleString()}).`
                );
                return;
            }
            const notes: string[] = [];
            const { spec, positions } = importSpec(parsed, layoutParamsRef.current.spacing);
            if (positions) notes.push('Started from the positions in the file; press Run to refine them');

            // Settings suited to the graph's size
            if (!positions && spec.ids.length > MULTILEVEL_FROM && layoutParamsRef.current.algorithm !== 'multilevel') {
                const next = { ...layoutParamsRef.current, algorithm: 'multilevel' as const };
                layoutParamsRef.current = next;
                setLayoutParams(next);
                notes.push('Laid out with the multilevel algorithm (large graph)');
            }
            if (spec.edges.length > LIVE_METRICS_EDGE_LIMIT && metricSettingsRef.current.live) {
                const next = { ...metricSettingsRef.current, live: false };
                metricSettingsRef.current = next;
                setMetricSettings(next);
                notes.push('Live metrics switched off (large graph); compute them from the Metrics tab');
            }

            nodeAttributesRef.current = new Map(parsed.nodes.map((n) => [n.id, n.attributes]));
            specRef.current = spec;
            hierarchyRef.current = { groups: [] };
            setImportError(null);
            setDataset({
                name: file.name,
                format: formatNames[parsed.format],
                nodes: spec.ids.length,
                edges: spec.edges.length,
                directed: parsed.directed,
                notes,
                warnings: parsed.warnings,
            });
            sendLoad(spec, positions);
            if (!positions) send({ type: 'run', mode: 'running' });
        },
        [send, sendLoad, setLayoutParams, setMetricSettings]
    );

    /*
        RENDERER
    */
    /** Create a renderer of the given kind, and give it the current graph */
    const mountView = useCallback(
        (kind: RendererKind) => {
            const container = containerRef.current;
            if (!container) return;
            viewRef.current?.destroy();
            container.replaceChildren();

            const events: ViewEvents = {
                // Dragging pins a node: the simulation holds it where the pointer has it
                onDragStart: (i) => grabbedRef.current.add(i),
                onDrag: (i, x, y) => send({ type: 'drag', index: i, x, y }),
                onDragEnd: (i) => {
                    grabbedRef.current.delete(i);
                    send({ type: 'release', index: i });
                },
                onSelect: (i) => {
                    selectedIndexRef.current = i;
                    setFocus(i === null ? null : { kind: 'node', index: i });
                    setSelected(readSelected());
                },
                onContextMenu: (target, x, y) => setContextMenu({ x, y, target }),
                onUserViewportChange,
                onPickChange: (nodes, edges) => {
                    const graph = viewGraphRef.current;
                    if (!graph) return;
                    setPicks(picksOf(graph, nodes, edges));
                },
                onResize: () => {
                    if (following()) fit();
                    applyNodeSize(true);
                },
            };
            const view = createView(kind, container, events, displayRef.current);
            viewRef.current = view;
            grabbedRef.current.clear();
            selectedIndexRef.current = null;
            setSelected(null);
            setFocus(null);
            setPicks(noPicks);

            const graph = viewGraphRef.current;
            if (graph) {
                view.setGraph({ ...graph, positions: Float64Array.from(drawnRef.current) });
                view.setRegion(snapshotRef.current?.region ?? []);
                view.setLevelGroups(levelGroupsRef.current);
                view.setHeat(nodeScoresRef.current?.heat ?? null);
                applyNodeSize(true);
                fit();
            }
            if (import.meta.env.DEV) {
                (window as unknown as { view?: GraphView }).view = view;
            }
        },
        [fit, readSelected, send, applyNodeSize, following, onUserViewportChange]
    );

    /*
        SIMULATION CLIENT
    */
    /** Create a client for a transport; carry the current graph and run state over */
    const connect = useCallback(
        (kind: Transport) => {
            clientRef.current?.dispose();
            const client = createSimulationClient(kind);
            client.subscribe(handleEvent);
            clientRef.current = client;
            lastReadRef.current = { version: -1, snapVersion: -1 };
            simPerfRef.current = null;
            if (import.meta.env.DEV) {
                (window as unknown as { sim?: unknown }).sim = { client, perf: simPerfRef };
            }
            const spec = specRef.current;
            if (spec) {
                sendLoad(spec, Float64Array.from(drawnRef.current), hierarchyRef.current);
                const running = modeRef.current;
                if (running !== 'idle') send({ type: 'run', mode: running });
            }
            return client;
        },
        [handleEvent, send, sendLoad]
    );

    useEffect(() => {
        mountView(displayRef.current.renderer);
        connect(transport);
        // The kind of graph generated last visit
        loadGraph(graphType, nodeCount, graphParams[graphType]);
        return () => {
            clientRef.current?.dispose();
            clientRef.current = null;
            viewRef.current?.destroy();
            viewRef.current = null;
        };
        // Runs once; graph, renderer and transport changes have their own paths
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const changeTransport = useCallback(
        (kind: Transport) => {
            const client = connect(kind);
            // Shared memory may have fallen back to messages
            setTransport(client.transport);
        },
        [connect, setTransport]
    );

    /*
        SETTINGS → SIMULATION
    */
    const firstSync = useRef(true);
    useEffect(() => {
        if (firstSync.current) {
            firstSync.current = false;
            return;
        }
        send({ type: 'params', params: layoutParams });
        send({ type: 'rate', iterationsPerSecond: rateFor(layoutParams, speedRef.current) });
    }, [layoutParams, send]);

    useEffect(() => {
        send({ type: 'rate', iterationsPerSecond: rateFor(layoutParamsRef.current, speed) });
    }, [speed, send]);

    useEffect(() => {
        send({ type: 'metricSettings', settings: metricSettings });
    }, [metricSettings, send]);

    const coloringKey = `${display.colorBy}|${display.priorityCost}`;
    useEffect(() => {
        send({ type: 'scores', request: scoreRequest(displayRef.current) });
    }, [coloringKey, send]);

    useEffect(() => {
        // A different renderer is a new view; anything else restyles the current one
        if (viewRef.current && viewRef.current.kind !== display.renderer) mountView(display.renderer);
        viewRef.current?.setDisplay(display);
        applyNodeSize(true);
        if (following()) fit();
    }, [display, fit, mountView, applyNodeSize, following]);


    // Group sizes depend on whether forces are compound-aware
    useEffect(() => {
        applyNodeSize(true);
    }, [layoutParams.compoundAware, applyNodeSize]);

    /*
        ACTIONS
    */
    /** Start a run of the given kind, or stop it if it's active */
    const toggleRun = useCallback(
        (kind: 'running' | 'continuous') => {
            send(modeRef.current === kind ? { type: 'pause' } : { type: 'run', mode: kind });
        },
        [send]
    );
    const toggleAutoRun = useCallback(() => toggleRun('running'), [toggleRun]);
    const toggleContinuous = useCallback(() => toggleRun('continuous'), [toggleRun]);
    const stepOnce = useCallback(() => send({ type: 'step' }), [send]);
    const solve = useCallback(() => send({ type: 'run', mode: 'solving' }), [send]);
    const kick = useCallback(() => send({ type: 'kick' }), [send]);
    // Starting the layout over is a fresh start for following it too
    const resetToGrid = useCallback(() => {
        historyRef.current = [];
        resumeFollowing();
        send({ type: 'reset' });
    }, [send, resumeFollowing]);
    const shuffle = useCallback(() => {
        historyRef.current = [];
        resumeFollowing();
        send({ type: 'shuffle' });
    }, [send, resumeFollowing]);
    const reheat = useCallback(() => send({ type: 'reheat' }), [send]);

    /*
        GROUPING
    */
    const picksRef = useRef(picks);
    useEffect(() => {
        picksRef.current = picks;
    }, [picks]);

    /** Picked groups; or, with nothing picked, the focused node if it's a group */
    const ungroupTargets = (p: Picks, focused: SelectedNode | null): readonly string[] =>
        p.nodes.length + p.edges.length > 0 ? p.groups : focused?.group ? [focused.id] : [];
    const selectedRef = useRef(selected);
    useEffect(() => {
        selectedRef.current = selected;
    }, [selected]);

    /** Restart a paused layout so it settles the new structure (it stops by itself) */
    const settle = useCallback(() => {
        if (modeRef.current === 'idle') send({ type: 'run', mode: 'running' });
    }, [send]);

    const groupPicked = useCallback(() => {
        const { nodes, edges } = picksRef.current;
        if (nodes.length + edges.length === 0) return;
        send({ type: 'group', nodes, edges });
        settle();
    }, [send, settle]);

    const ungroupPicked = useCallback(() => {
        const ids = ungroupTargets(picksRef.current, selectedRef.current);
        if (ids.length === 0) return;
        send({ type: 'ungroup', ids });
        settle();
    }, [send, settle]);

    const clearPicks = useCallback(() => {
        viewRef.current?.setPicked([], []);
        setPicks(noPicks);
    }, []);

    /** Replace the picked set from code (the menu), keeping renderer and state in step */
    const applyPicks = useCallback((nodes: readonly number[], edges: readonly number[]) => {
        const graph = viewGraphRef.current;
        if (!graph) return;
        viewRef.current?.setPicked(nodes, edges);
        setPicks(picksOf(graph, nodes, edges));
    }, []);

    const closeContextMenu = useCallback(() => setContextMenu(null), []);

    /*
        SELECTION SUMMARY
    */
    const summaryRows = useMemo(
        () =>
            viewGraph && picks.nodeIndices.length + picks.edgeIndices.length > 1
                ? selectionRows(viewGraph, picks.nodeIndices, picks.edgeIndices)
                : null,
        [viewGraph, picks]
    );

    /** Focus a listed node or edge on the graph; a node also opens its details */
    const focusRow = useCallback(
        (row: SelectionRow | null) => {
            const target: FocusTarget | null = row ? { kind: row.kind === 'edge' ? 'edge' : 'node', index: row.index } : null;
            viewRef.current?.setFocus(target);
            setFocus(target);
            selectedIndexRef.current = target?.kind === 'node' ? target.index : null;
            setSelected(readSelected());
            if (target?.kind === 'node') setInspectorClosedFor(null);
        },
        [readSelected]
    );

    const removeFromPicks = useCallback(
        (rows: readonly SelectionRow[]) => {
            const { nodeIndices, edgeIndices } = picksRef.current;
            const nodes = new Set(rows.filter((r) => r.kind !== 'edge').map((r) => r.index));
            const edges = new Set(rows.filter((r) => r.kind === 'edge').map((r) => r.index));
            applyPicks(
                nodeIndices.filter((i) => !nodes.has(i)),
                edgeIndices.filter((i) => !edges.has(i))
            );
        },
        [applyPicks]
    );

    const keepInPicks = useCallback(
        (rows: readonly SelectionRow[]) =>
            applyPicks(
                rows.filter((r) => r.kind !== 'edge').map((r) => r.index),
                rows.filter((r) => r.kind === 'edge').map((r) => r.index)
            ),
        [applyPicks]
    );

    /** Lay the graph out afresh with Yifan Hu's multilevel algorithm */
    const runMultilevel = useCallback(() => {
        resumeFollowing();
        if (layoutParamsRef.current.algorithm !== 'multilevel') {
            // Switching algorithm starts a multilevel run from scratch
            setLayoutParams((p) => ({ ...p, algorithm: 'multilevel' }));
        } else {
            send({ type: 'reset' });
        }
        send({ type: 'run', mode: 'running' });
    }, [send, setLayoutParams, resumeFollowing]);

    const restoreGroundTruth = useCallback(() => {
        send({ type: 'flatten' });
        settle();
    }, [send, settle]);

    const updateLayout = useCallback(
        (patch: Partial<LayoutParams>) => setLayoutParams((p) => ({ ...p, ...patch })),
        [setLayoutParams]
    );
    const updateDisplay = useCallback(
        (patch: Partial<DisplayParams>) => {
            // Choosing a follow mode starts following afresh
            if (patch.follow) resumeFollowing();
            setDisplay((d) => ({ ...d, ...patch }));
        },
        [setDisplay, resumeFollowing]
    );
    const updateMetricSettings = useCallback(
        (patch: Partial<MetricSettings>) => setMetricSettings((s) => ({ ...s, ...patch })),
        [setMetricSettings]
    );
    /** Manual compute from the panel: one metric, or all of them */
    const computeFromPanel = useCallback(
        (id?: string) => send({ type: 'computeMetrics', ids: id === undefined ? undefined : [id] }),
        [send]
    );

    const changeGraphType = useCallback(
        (type: GraphType) => {
            const max = graphTypes.find((t) => t.value === type)!.maxNodes;
            setGraphSettings((s) => ({ ...s, type, nodeCount: Math.min(s.nodeCount, max) }));
        },
        [setGraphSettings]
    );
    const setNodeCount = useCallback(
        (nodeCount: number) => setGraphSettings((s) => ({ ...s, nodeCount })),
        [setGraphSettings]
    );
    const generate = useCallback(() => {
        setDataset(null);
        setImportError(null);
        loadGraph(graphType, nodeCount, graphParams[graphType]);
    }, [loadGraph, graphType, nodeCount, graphParams]);
    const changeGraphParam = useCallback(
        (value: number) => setGraphSettings((s) => ({ ...s, params: { ...s.params, [s.type]: value } })),
        [setGraphSettings]
    );

    /** Forget saved settings and go back to the defaults (the graph on screen stays) */
    const resetSettings = useCallback(() => {
        store.clear();
        setLayoutParams(layoutSlot.defaultValue);
        setDisplay(displaySlot.defaultValue);
        setGraphSettings(graphSettingsSlot.defaultValue);
        setPanelOpen(panelOpenSlot.defaultValue);
        setSpeed(speedSlot.defaultValue);
        setMetricSettings(metricSettingsSlot.defaultValue);
        changeTransport(transportSlot.defaultValue);
    }, [store, setLayoutParams, setDisplay, setGraphSettings, setPanelOpen, setSpeed, setMetricSettings, changeTransport]);

    /** Run a coarsening algorithm from the menu */
    const coarsen = useCallback(
        (algorithm: string, options: Record<string, unknown>, levels: number) => {
            pendingCoarsenRef.current = getCoarseningAlgorithm(algorithm)?.label ?? algorithm;
            // A run that groups nothing sends no structure; show that too
            setLastCoarsening(null);
            send({ type: 'coarsen', algorithm, options, levels: { maxLevels: levels } });
            settle();
        },
        [send, settle]
    );

    /*
        KEYBOARD SHORTCUTS
    */
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            const target = e.target as HTMLElement;
            if (e.metaKey || e.ctrlKey || e.altKey) return;
            // Text entry and selects own the keyboard. Sliders and toggles only
            // use space and arrows, so other shortcuts still work after
            // touching one.
            const field = target.closest('input, select, textarea');
            if (field) {
                const type = field instanceof HTMLInputElement ? field.type : '';
                const isControl = ['range', 'checkbox', 'radio', 'button'].includes(type);
                if (!isControl || e.key === ' ' || e.key.startsWith('Arrow')) return;
            }

            // Shift+G groups (plain G resets to the grid)
            if (e.shiftKey && e.key.toLowerCase() === 'g') {
                e.preventDefault();
                groupPicked();
                return;
            }
            const actions: Record<string, () => void> = {
                ' ': toggleAutoRun,
                c: toggleContinuous,
                s: stepOnce,
                Enter: solve,
                k: kick,
                f: fitAndFollow,
                g: resetToGrid,
                r: shuffle,
                h: reheat,
                p: () => setPanelOpen((o) => !o),
                '[': () => setSpeed((v) => stepSpeed(v, -1)),
                ']': () => setSpeed((v) => stepSpeed(v, 1)),
                u: ungroupPicked,
                m: runMultilevel,
                Escape: clearPicks,
            };
            const action = actions[e.key.length === 1 ? e.key.toLowerCase() : e.key];
            if (action) {
                // Don't let space/enter also activate a focused button
                e.preventDefault();
                action();
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [toggleAutoRun, toggleContinuous, stepOnce, solve, kick, fitAndFollow, resetToGrid, shuffle, reheat, groupPicked, ungroupPicked, clearPicks, runMultilevel, setSpeed, setPanelOpen]);

    const menuActions = useMemo<GraphMenuActions>(
        () => ({
            pick: applyPicks,
            group: (nodes) => {
                const ids = viewGraphRef.current?.ids;
                if (!ids) return;
                send({ type: 'group', nodes: [...new Set(nodes)].map((i) => ids[i]), edges: [] });
                settle();
            },
            groupPicked,
            clearPicks,
            ungroup: (id) => {
                send({ type: 'ungroup', ids: [id] });
                settle();
            },
            expand: (id) => {
                send({ type: 'expand', ids: [id] });
                settle();
            },
            coarsen: (algorithm) => coarsen(algorithm, {}, 1),
            restoreGroundTruth,
            multilevel: runMultilevel,
            resetToGrid,
            fit: fitAndFollow,
        }),
        [applyPicks, send, settle, groupPicked, clearPicks, coarsen, restoreGroundTruth, runMultilevel, resetToGrid, fitAndFollow]
    );

    const menus: MenuDef[] = [
        {
            id: 'graph',
            label: 'Graph',
            badge: dataset
                ? `${dataset.name.length > 22 ? `${dataset.name.slice(0, 21)}…` : dataset.name} · ${dataset.nodes}`
                : `${graphTypes.find((t) => t.value === graphType)!.label} · ${counts.nodes || nodeCount}`,
            content: (
                <GraphMenu
                    graphType={graphType}
                    nodeCount={nodeCount}
                    onGraphTypeChange={changeGraphType}
                    onNodeCountChange={setNodeCount}
                    graphParam={graphParams[graphType]}
                    onGraphParamChange={changeGraphParam}
                    onGenerate={generate}
                    dataset={dataset}
                    importError={importError}
                    onImport={importFile}
                />
            ),
        },
        {
            id: 'coarsen',
            label: 'Coarsen',
            badge: grouping.groups > 0 ? `${counts.nodes} of ${grouping.leaves}` : undefined,
            width: 300,
            content: (
                <CoarsenMenu
                    groups={grouping.groups}
                    lastRun={lastCoarsening}
                    onCoarsen={coarsen}
                    onRestore={restoreGroundTruth}
                />
            ),
        },
        {
            id: 'simulation',
            label: 'Simulation',
            badge: transportOptions.find((o) => o.value === transport)?.label.replace('Worker · ', ''),
            content: (
                <SimulationMenu
                    layout={layoutParams}
                    onLayoutChange={updateLayout}
                    transport={transport}
                    sharedAvailable={sharedMemoryAvailable()}
                    onTransportChange={changeTransport}
                />
            ),
        },
        {
            id: 'view',
            label: 'View',
            badge: rendererOptions.find((o) => o.value === display.renderer)?.label.split(' (')[0],
            content: <ViewMenu display={display} onDisplayChange={updateDisplay} onResetSettings={resetSettings} />,
        },
        { id: 'shortcuts', label: 'Shortcuts', width: 300, content: <ShortcutsMenu /> },
    ];

    /** Following is waiting for a Fit (or a fresh layout) since you moved the view */
    const followPaused = display.follow === 'untilMoved' && viewMoved;

    // What the grouping bar offers
    const focusedGroup = picks.nodes.length + picks.edges.length === 0 && selected?.group ? selected.group : null;
    const ungroupable = ungroupTargets(picks, selected).length;

    return (
        <Stage
            onDragOver={(e) => {
                if (!e.dataTransfer.types.includes('Files')) return;
                e.preventDefault();
                setDragging(true);
            }}
            onDragLeave={(e) => {
                if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                setDragging(false);
            }}
            onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                const file = e.dataTransfer.files[0];
                if (file) void importFile(file);
            }}
        >
            <Canvas ref={containerRef} />
            {dragging && <DropOverlay>Drop a graph file to import it</DropOverlay>}
            {selected && inspectorClosedFor !== selected.id && (
                <NodeInspector
                    inspection={selected.inspection}
                    right={panelOpen ? PANEL_INSET : 16}
                    onClose={() => setInspectorClosedFor(selected.id)}
                />
            )}

            <MenuBar
                brand={
                    <Title>
                        <span className="logo">
                            <SparkIcon />
                        </span>
                        <h1>Force Layout Lab</h1>
                    </Title>
                }
                menus={menus}
            />

            <LeftColumn ref={leftColumnRef}>
                {summaryRows && (
                    <SelectionSummary
                        rows={summaryRows}
                        focused={focus}
                        onFocus={focusRow}
                        onRemove={removeFromPicks}
                        onKeep={keepInPicks}
                        onClear={clearPicks}
                    />
                )}
                <PerfMeter counters={perfRef} simPerf={simPerfRef} />
            </LeftColumn>

            <StatsHud
                stats={stats}
                history={history}
                nodes={counts.nodes}
                edges={counts.edges}
                selected={selected}
                metrics={metricRecords}
                metricsLive={metricSettings.live}
                ref={hudRef}
            />

            <GroupBar
                pickedNodes={picks.nodes.length}
                pickedEdges={picks.edges.length}
                groupSize={picks.size}
                ungroupable={ungroupable}
                focusedGroup={focusedGroup}
                grouping={{ ...grouping, visible: counts.nodes }}
                onGroup={groupPicked}
                onUngroup={ungroupPicked}
                onClear={clearPicks}
                onRestore={restoreGroundTruth}
            />

            {contextMenu && viewGraph && (
                <GraphContextMenu
                    x={contextMenu.x}
                    y={contextMenu.y}
                    target={contextMenu.target}
                    graph={viewGraph}
                    picked={picks}
                    groups={grouping.groups}
                    actions={menuActions}
                    onClose={closeContextMenu}
                />
            )}

            <Dock role="toolbar" aria-label="Playback">
                <IconButton type="button" onClick={resetToGrid} title="Reset to grid (G)" aria-label="Reset to grid">
                    <GridIcon />
                </IconButton>
                <IconButton type="button" onClick={shuffle} title="Random positions (R)" aria-label="Random positions">
                    <ShuffleIcon />
                </IconButton>
                <IconButton type="button" onClick={stepOnce} title="Single iteration (S)" aria-label="Single iteration">
                    <StepIcon />
                </IconButton>
                <PlayGroup>
                    <PlayButton
                        type="button"
                        playing={mode === 'running'}
                        onClick={toggleAutoRun}
                        title={
                            mode === 'running'
                                ? 'Pause (Space)'
                                : 'Run until converged (Space)\nStops by itself on convergence or max iterations'
                        }
                        aria-label={mode === 'running' ? 'Pause' : 'Run until converged'}
                        aria-pressed={mode === 'running'}
                    >
                        {mode === 'running' ? <PauseIcon /> : <PlayIcon />}
                        <AutoStopBadge aria-hidden="true">
                            <CheckIcon />
                        </AutoStopBadge>
                    </PlayButton>
                    <LoopButton
                        type="button"
                        playing={mode === 'continuous'}
                        onClick={toggleContinuous}
                        title={
                            mode === 'continuous'
                                ? 'Pause (C)'
                                : 'Run continuously (C)\nKeeps going until you stop it'
                        }
                        aria-label={mode === 'continuous' ? 'Pause' : 'Run continuously'}
                        aria-pressed={mode === 'continuous'}
                    >
                        {mode === 'continuous' ? <PauseIcon /> : <InfinityIcon />}
                    </LoopButton>
                </PlayGroup>
                <IconButton
                    type="button"
                    onClick={solve}
                    active={mode === 'solving'}
                    title="Fast-forward to convergence (Enter)"
                    aria-label="Solve"
                >
                    <FastForwardIcon />
                </IconButton>
                <IconButton type="button" onClick={kick} title="Random kick (K)" aria-label="Kick">
                    <ZapIcon />
                </IconButton>
                <IconButton
                    type="button"
                    onClick={fitAndFollow}
                    title={
                        followPaused
                            ? 'Fit to view and follow the layout again (F)\nFollowing paused when you moved the view'
                            : 'Fit to view (F)'
                    }
                    aria-label={followPaused ? 'Fit to view and resume following' : 'Fit to view'}
                    style={{ position: 'relative' }}
                >
                    <FitIcon />
                    {followPaused && <PausedDot aria-hidden="true" />}
                </IconButton>
                <Divider />
                <SpeedControl speed={speed} dim={mode === 'solving'} onChange={setSpeed} />
                <Divider />
                <IconButton
                    type="button"
                    onClick={() => setPanelOpen((o) => !o)}
                    active={panelOpen}
                    title="Toggle parameters (P)"
                    aria-label="Toggle parameters panel"
                    aria-pressed={panelOpen}
                >
                    <PanelIcon />
                </IconButton>
            </Dock>

            {panelOpen && (
                <ControlPanel
                    layout={layoutParams}
                    display={display}
                    onLayoutChange={updateLayout}
                    onDisplayChange={updateDisplay}
                    onReheat={reheat}
                    metricSettings={metricSettings}
                    metricRecords={metricRecords}
                    onMetricSettingsChange={updateMetricSettings}
                    onComputeMetric={computeFromPanel}
                    scoreLegend={scoreLegend}
                    hasGroups={grouping.groups > 0}
                />
            )}
        </Stage>
    );
};

export default GraphVisualizer;
