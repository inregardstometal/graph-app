import cytoscape from 'cytoscape';
import styled from '@emotion/styled';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
    CompoundQualityMetric,
    MonteCarloLayout,
    indexEdges,
    layoutMetrics,
    qualityMetric,
    type IndexedEdge,
    type IterativeLayout,
    type MetricResult,
} from 'Graph';
import { Vec2D } from 'Utils';
import { colors, fonts, glass, radius, accentGradient } from '../UI/theme';
import { Button, IconButton, Kbd, Select, Slider, type ParamSpec } from '../UI/controls';
import { ControlPanel } from './Panel/ControlPanel';
import type { MetricRecords } from './Panel/MetricsPanel';
import {
    defaultMetricSettings,
    dueMetricIds,
    liveMetricIds,
    qualityFor,
    type MetricSettings,
} from './Panel/metricSchedule';
import { StatsHud, type SelectedNode, type SimStats, type SimStatus } from './Overlays/StatsHud';
import { coloringOption, computeNodeScores, isDynamicColoring, type NodeScores } from './Styling/nodeColoring';
import type { ScoreLegend } from './Panel/NodeColoringSection';
import { buildStylesheet } from './Styling/graphStyle';
import { PerfMeter } from './Overlays/PerfMeter';
import { createPerfCounters } from './Overlays/perf';
import { SpeedControl } from './Playback/SpeedControl';
import { DEFAULT_SPEED, PlaybackClock, PositionInterpolator, stepSpeed } from './Playback/playback';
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
    applyLayoutParams,
    createLayout,
    layoutMatches,
    switchLayout,
    defaultDisplayParams,
    defaultLayoutParams,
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
    top: 16px;
    left: 16px;
    width: 300px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    z-index: 10;
`;

const Brand = styled.div`
    ${glass}
    padding: 16px;
`;

const Title = styled.div`
    display: flex;
    align-items: center;
    gap: 10px;
    margin-bottom: 16px;

    .logo {
        display: grid;
        place-items: center;
        width: 34px;
        height: 34px;
        border-radius: 10px;
        background: ${accentGradient};
        color: #0b0d18;
        box-shadow: 0 6px 18px -6px rgba(208, 124, 255, 0.7);
    }
    h1 {
        margin: 0;
        font-size: 15px;
        font-weight: 650;
        letter-spacing: -0.01em;
    }
    p {
        margin: 1px 0 0;
        font-size: 11.5px;
        color: ${colors.faint};
    }
`;

const FieldLabel = styled.label`
    display: block;
    font-size: 12.5px;
    color: ${colors.muted};
    margin-bottom: 6px;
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

const Shortcuts = styled.div`
    position: absolute;
    top: 16px;
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    gap: 14px;
    padding: 7px 14px;
    font-size: 11.5px;
    color: ${colors.faint};
    border-radius: ${radius.pill};
    background: rgba(8, 10, 18, 0.35);
    border: 1px solid ${colors.line};
    backdrop-filter: blur(10px);
    -webkit-backdrop-filter: blur(10px);
    z-index: 5;
    pointer-events: none;
    white-space: nowrap;

    @media (max-width: 1100px) {
        display: none;
    }
`;

/** Space the floating panels take up at each edge of the viewport */
const PANEL_INSET = 16 + 300 + 16;
const DOCK_INSET = 92;
const FIT_MARGIN = 32;
const MAX_FIT_ZOOM = 2;
const HISTORY_LENGTH = 240;
/** Node colors refresh at most this often, and less often if computing them is slow */
const SCORE_MIN_INTERVAL_MS = 150;
const SCORE_COST_MULTIPLIER = 8;
/** Values kept for each metric's history chart */
const METRIC_HISTORY = 120;
/** Per-frame time budget while solving, leaving headroom for rendering */
const SOLVE_BUDGET_MS = 14;

/**
 * running: stops on convergence or max iterations
 * continuous: runs until stopped by the user
 * solving: fast-forwards to convergence
 */
type Mode = 'idle' | 'running' | 'continuous' | 'solving';
type RunMode = 'running' | 'continuous';

const idleStats: SimStats = {
    status: 'idle',
    iteration: 0,
    energy: 0,
    stepSize: 0,
    stale: 0,
    stalePatience: 0,
    details: {},
};

const GraphVisualizer = () => {
    /*
        STATE
    */
    const [layoutParams, setLayoutParams] = useState<LayoutParams>(defaultLayoutParams);
    const [display, setDisplay] = useState<DisplayParams>(defaultDisplayParams);
    const [graphType, setGraphType] = useState<GraphType>('grid');
    const [nodeCount, setNodeCount] = useState(200);
    const [mode, setMode] = useState<Mode>('idle');
    const [stats, setStats] = useState<SimStats>(idleStats);
    const [history, setHistory] = useState<number[]>([]);
    const [counts, setCounts] = useState({ nodes: 0, edges: 0 });
    const [selected, setSelected] = useState<SelectedNode | null>(null);
    const [panelOpen, setPanelOpen] = useState(true);

    /*
        REFS (mutable simulation state that shouldn't trigger renders)
    */
    const containerRef = useRef<HTMLDivElement | null>(null);
    const cyRef = useRef<cytoscape.Core | null>(null);
    const layoutRef = useRef<IterativeLayout | null>(null);
    // cytoscape nodes aligned by index with layout.nodeList
    const cyNodesRef = useRef<cytoscape.NodeSingular[]>([]);
    const indexByIdRef = useRef(new Map<string, number>());
    const degreeRangeRef = useRef<[number, number]>([0, 0]);
    const grabbedRef = useRef(new Set<number>());
    const selectedIndexRef = useRef<number | null>(null);
    const historyRef = useRef<number[]>([]);
    // Per-node scores for the current node coloring, when it's dynamic
    const nodeScoresRef = useRef<NodeScores | null>(null);
    // When scores were last computed, and how long that took
    const lastScoreAtRef = useRef(-Infinity);
    const lastScoreMsRef = useRef(0);
    const perfRef = useRef(createPerfCounters());
    // Playback speed: whole iterations per frame, with drawing interpolated
    // between iterations so slow motion stays smooth
    const [speed, setSpeed] = useState(DEFAULT_SPEED);
    const speedRef = useRef(speed);
    const clockRef = useRef(new PlaybackClock());
    const interpRef = useRef(new PositionInterpolator());

    /*
        METRICS
    */
    const [metricSettings, setMetricSettings] = useState<MetricSettings>(defaultMetricSettings);
    const [metricRecords, setMetricRecords] = useState<MetricRecords>({});
    const metricSettingsRef = useRef(metricSettings);
    const metricRecordsRef = useRef<MetricRecords>({});
    // Edges as index pairs into layout.nodeList, built once per graph
    const edgePairsRef = useRef<IndexedEdge[]>([]);

    useEffect(() => {
        metricSettingsRef.current = metricSettings;
    }, [metricSettings]);
    const layoutParamsRef = useRef(layoutParams);
    const displayRef = useRef(display);

    useEffect(() => {
        layoutParamsRef.current = layoutParams;
    }, [layoutParams]);
    useEffect(() => {
        displayRef.current = display;
    }, [display]);
    useEffect(() => {
        speedRef.current = speed;
    }, [speed]);

    /*
        HELPERS
    */
    /**
     * Draw the layout's positions. With `alpha`, draw nodes that far between
     * their positions before and after the last iteration (smooth playback).
     * Without it, draw the current positions and restart interpolation from
     * them, e.g. after a kick or a reset.
     */
    const syncPositions = useCallback((alpha?: number) => {
        const cy = cyRef.current;
        const layout = layoutRef.current;
        if (!cy || !layout) return;

        const nodes = layout.nodeList;
        const cyNodes = cyNodesRef.current;
        const grabbed = grabbedRef.current;
        const interp = interpRef.current;
        if (alpha === undefined) {
            interp.capture(nodes);
            clockRef.current.reset();
        }
        const t = alpha ?? 1;
        cy.batch(() => {
            for (let i = 0; i < nodes.length; i++) {
                if (!grabbed.has(i)) {
                    cyNodes[i].position(interp.at(i, nodes[i].r, t, nodes.length));
                }
            }
        });
    }, []);

    const panelOpenRef = useRef(panelOpen);
    useEffect(() => {
        panelOpenRef.current = panelOpen;
    }, [panelOpen]);

    /** Fit the graph into the area left uncovered by the floating panels */
    const fit = useCallback(() => {
        const cy = cyRef.current;
        if (!cy || cy.elements().empty()) return;

        const width = cy.width();
        const height = cy.height();
        // Fall back to the full viewport when the panels leave too little room
        const left = width - 2 * PANEL_INSET > 240 ? PANEL_INSET : 0;
        const right = panelOpenRef.current && left ? PANEL_INSET : left ? 16 : 0;
        const area = {
            x1: left + FIT_MARGIN,
            x2: width - right - FIT_MARGIN,
            y1: 56 + FIT_MARGIN,
            y2: height - DOCK_INSET - FIT_MARGIN,
        };

        const bb = cy.elements().boundingBox();
        const zoom = Math.min(
            MAX_FIT_ZOOM,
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
    }, []);

    // Re-fit into the space the panel frees up or takes away
    useEffect(() => {
        if (displayRef.current.autoFit) fit();
    }, [panelOpen, fit]);

    const readSelected = useCallback((): SelectedNode | null => {
        const index = selectedIndexRef.current;
        const layout = layoutRef.current;
        if (index === null || !layout) return null;
        const node = layout.nodeList[index];
        const scores = nodeScoresRef.current;
        return {
            id: node.id,
            degree: cyNodesRef.current[index].data('degree'),
            x: node.r.x,
            y: node.r.y,
            signal: scores
                ? { label: coloringOption(displayRef.current.colorBy).label, value: scores.raw[index] }
                : undefined,
        };
    }, []);

    /** Publish layout state to the HUD */
    const publish = useCallback(
        (status: SimStatus) => {
            const layout = layoutRef.current;
            if (!layout) return;
            setStats({
                status,
                iteration: layout.iteration,
                energy: layout.energy,
                stepSize: layout.stepSize,
                stale: layout.staleIterations,
                stalePatience: layout.maxStaleIterations,
                details: layout.details,
            });
            setHistory(historyRef.current.slice());
            setSelected(readSelected());
        },
        [readSelected]
    );

    const recordEnergy = useCallback(() => {
        const energy = layoutRef.current?.energy ?? 0;
        if (energy > 0) {
            const h = historyRef.current;
            h.push(Math.log10(energy));
            if (h.length > HISTORY_LENGTH) h.shift();
        }
    }, []);

    /**
     * Recombine the overall quality from the latest result of each metric
     * (computed on their own schedules), appending to its history if asked
     */
    const withQuality = useCallback((records: Record<string, MetricRecords[string]>, append: boolean) => {
        const results: Record<string, MetricResult | undefined> = {};
        for (const metric of layoutMetrics) results[metric.id] = records[metric.id]?.result;
        const combined = qualityFor(metricSettingsRef.current).combine(results);
        if (!combined) {
            delete records[qualityMetric.id];
            return records;
        }
        const result = CompoundQualityMetric.toResult(combined);
        const previous = records[qualityMetric.id];
        const history = previous?.history ?? [];
        records[qualityMetric.id] = {
            result,
            iteration: layoutRef.current?.iteration ?? 0,
            history: append ? [...history.slice(-(METRIC_HISTORY - 1)), result.value] : history.length > 0 ? [...history.slice(0, -1), result.value] : [result.value],
        };
        return records;
    }, []);

    /** Evaluate the given metrics (all by default) on the current positions */
    const computeMetrics = useCallback(
        (ids?: readonly string[]) => {
            const layout = layoutRef.current;
            if (!layout) return;

            // The layout's live nodes satisfy the metric input directly
            const input = { nodes: layout.nodeList, edges: edgePairsRef.current };
            const records = { ...metricRecordsRef.current };
            for (const metric of layoutMetrics) {
                if (ids !== undefined && !ids.includes(metric.id)) continue;
                const result = metric.evaluate(input);
                const previous = records[metric.id]?.history ?? [];
                records[metric.id] = {
                    result,
                    iteration: layout.iteration,
                    history: [...previous.slice(-(METRIC_HISTORY - 1)), result.value],
                };
            }
            metricRecordsRef.current = withQuality(records, true);
            setMetricRecords(metricRecordsRef.current);
        },
        [withQuality]
    );

    const clearMetrics = useCallback(() => {
        metricRecordsRef.current = {};
        setMetricRecords({});
    }, []);

    /*
        MONTE CARLO REGION
    */
    const regionKeyRef = useRef('');
    /** Outline the region a Monte Carlo trial is perturbing */
    const syncRegion = useCallback(() => {
        const cy = cyRef.current;
        const layout = layoutRef.current;
        if (!cy) return;
        const region = layout instanceof MonteCarloLayout ? layout.region : [];
        const key = layout instanceof MonteCarloLayout ? `${layout.proposals}:${region.length}` : '';
        if (key === regionKeyRef.current) return;
        regionKeyRef.current = key;
        const cyNodes = cyNodesRef.current;
        cy.batch(() => {
            cy.nodes('.mc-region').removeClass('mc-region');
            for (const i of region) cyNodes[i]?.addClass('mc-region');
        });
    }, []);

    /*
        NODE COLORING
    */
    const [scoreLegend, setScoreLegend] = useState<ScoreLegend | null>(null);

    /** Recompute per-node scores for the current coloring and push them to the renderer */
    const refreshNodeScores = useCallback(() => {
        const cy = cyRef.current;
        const layout = layoutRef.current;
        if (!cy || !layout) return;

        const { colorBy, priorityCost } = displayRef.current;
        const scores = isDynamicColoring(colorBy)
            ? computeNodeScores(colorBy, priorityCost, layout, { nodes: layout.nodeList, edges: edgePairsRef.current })
            : null;
        nodeScoresRef.current = scores;
        lastScoreAtRef.current = performance.now();
        lastScoreMsRef.current = scores?.elapsedMs ?? 0;
        if (!scores) {
            setScoreLegend(null);
            return;
        }

        const cyNodes = cyNodesRef.current;
        cy.batch(() => {
            for (let i = 0; i < cyNodes.length; i++) {
                const heat = scores.heat[i];
                cyNodes[i].data('score', Number.isNaN(heat) ? -1 : heat);
            }
        });
        setScoreLegend({ min: scores.min, max: scores.max, elapsedMs: scores.elapsedMs });
        setSelected(readSelected());
    }, [readSelected]);

    /** Refresh node scores if the coloring is dynamic and the throttle allows */
    const maybeRefreshNodeScores = useCallback(() => {
        if (!isDynamicColoring(displayRef.current.colorBy)) return;
        const wait = Math.max(SCORE_MIN_INTERVAL_MS, lastScoreMsRef.current * SCORE_COST_MULTIPLIER);
        if (performance.now() - lastScoreAtRef.current >= wait) {
            refreshNodeScores();
        }
    }, [refreshNodeScores]);

    /** Generate a new graph and load it into the layout and the renderer */
    const loadGraph = useCallback(
        (type: GraphType, n: number) => {
            const cy = cyRef.current;
            if (!cy) return;

            const layout = createLayout(generateGraph(type, n), layoutParamsRef.current);
            if (layout instanceof MonteCarloLayout) layout.objective = qualityFor(metricSettingsRef.current);
            layout.initialize();
            layoutRef.current = layout;

            // Build elements from the layout's snapshot, which dedupes any
            // repeated ids the generators produce
            const snapshot = layout.snapshot();
            const degree = new Map<string, number>();
            for (const { data } of snapshot.edges) {
                degree.set(data.source, (degree.get(data.source) ?? 0) + 1);
                degree.set(data.target, (degree.get(data.target) ?? 0) + 1);
            }
            const degrees = snapshot.nodes.map((node) => degree.get(node.data.id) ?? 0);
            degreeRangeRef.current = degrees.length
                ? [Math.min(...degrees), Math.max(...degrees)]
                : [0, 0];

            cy.batch(() => {
                cy.elements().remove();
                cy.add([
                    ...snapshot.nodes.map((node, i) => ({
                        group: 'nodes' as const,
                        data: { id: node.data.id, degree: degrees[i], score: 0 },
                        position: { x: node.position!.x, y: node.position!.y },
                    })),
                    // Prefix edge ids: cytoscape shares one id space across
                    // nodes and edges
                    ...snapshot.edges.map(({ data }) => ({
                        group: 'edges' as const,
                        data: { id: `e:${data.id}`, source: data.source, target: data.target },
                    })),
                ]);
            });
            cy.style(buildStylesheet(displayRef.current, degreeRangeRef.current));

            cyNodesRef.current = layout.nodeList.map((node) => cy.getElementById(node.id));
            indexByIdRef.current = new Map(layout.nodeList.map((node, i) => [node.id, i]));
            grabbedRef.current.clear();
            selectedIndexRef.current = null;
            historyRef.current = [];
            edgePairsRef.current = indexEdges(
                layout.nodeList.map((node) => node.id),
                snapshot.edges.map((edge) => edge.data)
            );
            clearMetrics();
            refreshNodeScores();

            setCounts({ nodes: snapshot.nodes.length, edges: snapshot.edges.length });
            fit();
            publish('idle');
        },
        [fit, publish, clearMetrics, refreshNodeScores]
    );

    /*
        CYTOSCAPE SETUP
    */
    useEffect(() => {
        if (!containerRef.current) return;

        const cy = cytoscape({
            container: containerRef.current,
            layout: { name: 'preset' },
            minZoom: 0.02,
            maxZoom: 6,
            boxSelectionEnabled: false,
            selectionType: 'single',
        });
        cyRef.current = cy;

        const indexOf = (node: cytoscape.NodeSingular) => indexByIdRef.current.get(node.id());

        // Dragging pins a node: the layout reads its position from the
        // pointer instead of moving it
        cy.on('grab', 'node', (e) => {
            const i = indexOf(e.target);
            if (i !== undefined) grabbedRef.current.add(i);
        });
        cy.on('drag', 'node', (e) => {
            const i = indexOf(e.target);
            const node = i !== undefined ? layoutRef.current?.nodeList[i] : undefined;
            if (node) {
                const { x, y } = e.target.position();
                node.r = new Vec2D([x, y]);
                node.v = new Vec2D();
                interpRef.current.hold(i!, x, y);
            }
        });
        cy.on('free', 'node', (e) => {
            const i = indexOf(e.target);
            if (i !== undefined) grabbedRef.current.delete(i);
            layoutRef.current?.wake();
            refreshNodeScores();
        });

        cy.on('resize', () => {
            if (displayRef.current.autoFit) fit();
        });

        // Selecting a node highlights its neighborhood
        cy.on('select', 'node', (e) => {
            selectedIndexRef.current = indexOf(e.target) ?? null;
            cy.batch(() => {
                cy.elements().addClass('faded');
                const hood = e.target.closedNeighborhood();
                hood.removeClass('faded');
                hood.edges().addClass('highlight');
            });
            setSelected(readSelected());
        });
        cy.on('unselect', 'node', () => {
            selectedIndexRef.current = null;
            cy.batch(() => cy.elements().removeClass('faded highlight'));
            setSelected(null);
        });

        loadGraph('grid', 200);
        setMode('running');

        if (import.meta.env.DEV) {
            (window as unknown as { cy?: cytoscape.Core }).cy = cy;
        }

        return () => {
            cy.destroy();
            cyRef.current = null;
        };
        // Runs once; graph changes go through loadGraph
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    /*
        PARAMETER SYNC
    */
    useEffect(() => {
        const current = layoutRef.current;
        if (!current) return;

        // Switch algorithm mid-run, carrying positions (and state, where the
        // algorithms share it) across
        if (!layoutMatches(current, layoutParams)) {
            const next = switchLayout(current, current.snapshot(), layoutParams);
            if (next instanceof MonteCarloLayout) next.objective = qualityFor(metricSettingsRef.current);
            layoutRef.current = next;
            syncRegion();
            return;
        }

        applyLayoutParams(current, layoutParams);
        // A parameter change can un-converge the layout
        current.wake();
    }, [layoutParams, syncRegion]);

    // Monte Carlo optimizes the overall quality as configured in the metrics panel
    useEffect(() => {
        const layout = layoutRef.current;
        if (layout instanceof MonteCarloLayout) layout.objective = qualityFor(metricSettings);
    }, [metricSettings]);

    useEffect(() => {
        cyRef.current?.style(buildStylesheet(display, degreeRangeRef.current));
        refreshNodeScores();
        if (display.autoFit) fit();
    }, [display, fit, refreshNodeScores]);

    /*
        SIMULATION LOOP
    */
    useEffect(() => {
        if (mode === 'idle') return;

        let raf = 0;
        const clock = clockRef.current;
        const interp = interpRef.current;
        const startIteration = layoutRef.current?.iteration ?? 0;

        const stop = (status: SimStatus) => {
            setMode('idle');
            // One final measurement of where the layout came to rest
            if (metricSettingsRef.current.live) computeMetrics(liveMetricIds(metricSettingsRef.current));
            // Draw where the layout actually stopped, not one iteration behind
            syncPositions();
            syncRegion();
            refreshNodeScores();
            publish(status);
            if (status !== 'idle') fit();
        };

        const frame = () => {
            raf = requestAnimationFrame(frame);
            const layout = layoutRef.current;
            if (!layout) return;

            const p = layoutParamsRef.current;

            // Physics
            const iterationsBefore = layout.iteration;
            const start = performance.now();
            let converged: boolean;
            if (mode === 'solving') {
                do {
                    converged = layout.advanceBy(4);
                } while (
                    !converged &&
                    performance.now() - start < SOLVE_BUDGET_MS &&
                    layout.iteration - startIteration < layout.iterationBudget
                );
            } else {
                // Iterations due at the playback speed. The positions before
                // the last one are kept so drawing can glide towards it.
                const due = clock.tick(p.stepsPerFrame, speedRef.current);
                converged = due > 1 && layout.advanceBy(due - 1);
                if (due > 0) {
                    interp.capture(layout.nodeList);
                    if (!converged) converged = layout.advanceBy(1);
                }
            }
            const stepped = layout.iteration !== iterationsBefore;
            const layoutMs = performance.now() - start;
            const runIterations = layout.iteration - startIteration;

            // Hold dragged nodes where the pointer has them
            for (const i of grabbedRef.current) {
                const { x, y } = cyNodesRef.current[i].position();
                layout.nodeList[i].r = new Vec2D([x, y]);
                layout.nodeList[i].v = new Vec2D();
                interp.hold(i, x, y);
            }

            // Render
            const renderStart = performance.now();
            if (mode === 'solving') syncPositions();
            else syncPositions(clock.fraction);
            if (displayRef.current.autoFit) fit();
            const perf = perfRef.current;
            perf.simFrames++;
            perf.layoutMs += layoutMs;
            perf.renderMs += performance.now() - renderStart;
            perf.iterations += layout.iteration - iterationsBefore;
            if (stepped) {
                recordEnergy();
                maybeRefreshNodeScores();
            }

            syncRegion();

            // Live metrics, each on its own schedule
            const metrics = metricSettingsRef.current;
            if (metrics.live && stepped) {
                const last: Record<string, number | undefined> = {};
                for (const metric of layoutMetrics) last[metric.id] = metricRecordsRef.current[metric.id]?.iteration;
                const due = dueMetricIds(metrics, last, layout.iteration);
                if (due.length > 0) computeMetrics(due);
            }

            // Stopping
            if (mode === 'continuous') {
                if (converged) layout.wake();
            } else {
                if (converged) return stop('converged');
                if (runIterations >= layout.iterationBudget) return stop('limit');
            }

            publish(mode);
        };

        layoutRef.current?.wake();
        raf = requestAnimationFrame(frame);
        return () => cancelAnimationFrame(raf);
    }, [mode, fit, publish, recordEnergy, syncPositions, computeMetrics, refreshNodeScores, maybeRefreshNodeScores, syncRegion]);

    /*
        ACTIONS
    */
    /** Start a run of the given kind, switch to it, or stop it if it's active */
    const toggleRun = useCallback(
        (kind: RunMode) => {
            const next: Mode = mode === kind ? 'idle' : kind;
            setMode(next);
            setStats((s) => ({ ...s, status: next }));
        },
        [mode]
    );
    const toggleAutoRun = useCallback(() => toggleRun('running'), [toggleRun]);
    const toggleContinuous = useCallback(() => toggleRun('continuous'), [toggleRun]);

    const stepOnce = useCallback(() => {
        const layout = layoutRef.current;
        if (!layout) return;
        setMode('idle');
        layout.wake();
        layout.advanceBy(1);
        syncPositions();
        recordEnergy();
        refreshNodeScores();
        publish('idle');
    }, [publish, recordEnergy, syncPositions, refreshNodeScores]);

    const solve = useCallback(() => setMode('solving'), []);

    const kick = useCallback(() => {
        const layout = layoutRef.current;
        if (!layout) return;
        const { kickStrength, restartOnKick } = layoutParamsRef.current;
        // Also wakes the layout and resets its step size, so a run in
        // progress carries on from the kicked positions
        layout.randomKick(kickStrength * layout.spacing);
        syncPositions();
        refreshNodeScores();
        if (displayRef.current.autoFit) fit();

        if (mode === 'idle') {
            if (restartOnKick) {
                setMode('running');
            } else {
                publish('idle');
            }
        }
    }, [mode, fit, publish, syncPositions, refreshNodeScores]);

    const resetToGrid = useCallback(() => {
        layoutRef.current?.initialize();
        historyRef.current = [];
        syncPositions();
        refreshNodeScores();
        fit();
        publish('idle');
        setMode('idle');
    }, [fit, publish, syncPositions, refreshNodeScores]);

    const shuffle = useCallback(() => {
        layoutRef.current?.randomize();
        historyRef.current = [];
        syncPositions();
        refreshNodeScores();
        fit();
        publish('idle');
    }, [fit, publish, syncPositions, refreshNodeScores]);

    const reheat = useCallback(() => {
        const layout = layoutRef.current;
        if (!layout) return;
        layout.reheat();
        publish(mode);
    }, [mode, publish]);

    const updateLayout = useCallback(
        (patch: Partial<LayoutParams>) => setLayoutParams((p) => ({ ...p, ...patch })),
        []
    );
    const updateDisplay = useCallback(
        (patch: Partial<DisplayParams>) => setDisplay((d) => ({ ...d, ...patch })),
        []
    );
    const updateMetricSettings = useCallback(
        (patch: Partial<MetricSettings>) => {
            const next = { ...metricSettingsRef.current, ...patch };
            metricSettingsRef.current = next;
            setMetricSettings(next);
            // Show values straight away when live updates are switched on
            if (patch.live) {
                computeMetrics(liveMetricIds(next));
            } else if (patch.weights || patch.excluded) {
                // Reweigh the quality from the results already computed
                metricRecordsRef.current = withQuality({ ...metricRecordsRef.current }, false);
                setMetricRecords(metricRecordsRef.current);
            }
        },
        [computeMetrics, withQuality]
    );
    /** Manual compute from the panel: one metric, or all of them */
    const computeFromPanel = useCallback(
        (id?: string) => computeMetrics(id === undefined ? undefined : [id]),
        [computeMetrics]
    );

    const typeInfo = graphTypes.find((t) => t.value === graphType)!;
    const nodeSpec: ParamSpec = {
        label: 'Nodes',
        min: 2,
        max: typeInfo.maxNodes,
        step: 1,
        log: true,
        hint: 'Number of nodes to generate',
        format: (v) => v.toFixed(0),
    };

    const changeGraphType = (type: GraphType) => {
        const max = graphTypes.find((t) => t.value === type)!.maxNodes;
        setGraphType(type);
        setNodeCount((n) => Math.min(n, max));
    };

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

            const actions: Record<string, () => void> = {
                ' ': toggleAutoRun,
                c: toggleContinuous,
                s: stepOnce,
                Enter: solve,
                k: kick,
                f: fit,
                g: resetToGrid,
                r: shuffle,
                h: reheat,
                p: () => setPanelOpen((o) => !o),
                '[': () => setSpeed((v) => stepSpeed(v, -1)),
                ']': () => setSpeed((v) => stepSpeed(v, 1)),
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
    }, [toggleAutoRun, toggleContinuous, stepOnce, solve, kick, fit, resetToGrid, shuffle, reheat]);

    return (
        <Stage>
            <Canvas ref={containerRef} />

            <LeftColumn>
                <Brand>
                    <Title>
                        <span className="logo">
                            <SparkIcon />
                        </span>
                        <div>
                            <h1>Force Layout Lab</h1>
                            <p>Fruchterman–Reingold · Barnes–Hut</p>
                        </div>
                    </Title>

                    <FieldLabel htmlFor="graph-type">Graph</FieldLabel>
                    <Select
                        id="graph-type"
                        value={graphType}
                        onChange={(e) => changeGraphType(e.target.value as GraphType)}
                    >
                        {graphTypes.map((t) => (
                            <option key={t.value} value={t.value}>
                                {t.label}
                            </option>
                        ))}
                    </Select>
                    <Slider spec={nodeSpec} value={nodeCount} onChange={setNodeCount} />
                    <Button
                        type="button"
                        variant="primary"
                        style={{ width: '100%' }}
                        onClick={() => loadGraph(graphType, nodeCount)}
                    >
                        Generate graph
                    </Button>
                </Brand>
                <PerfMeter counters={perfRef} />
            </LeftColumn>

            <Shortcuts aria-hidden="true">
                <span><Kbd>Space</Kbd> run</span>
                <span><Kbd>C</Kbd> run ∞</span>
                <span><Kbd>S</Kbd> step</span>
                <span><Kbd>Enter</Kbd> solve</span>
                <span><Kbd>K</Kbd> kick</span>
                <span><Kbd>[</Kbd> <Kbd>]</Kbd> speed</span>
                <span><Kbd>H</Kbd> reheat</span>
                <span><Kbd>F</Kbd> fit</span>
                <span><Kbd>P</Kbd> panel</span>
            </Shortcuts>

            <StatsHud
                stats={stats}
                history={history}
                nodes={counts.nodes}
                edges={counts.edges}
                selected={selected}
                metrics={metricRecords}
                metricsLive={metricSettings.live}
            />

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
                <IconButton type="button" onClick={fit} title="Fit to view (F)" aria-label="Fit to view">
                    <FitIcon />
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
                />
            )}
        </Stage>
    );
};

export default GraphVisualizer;
