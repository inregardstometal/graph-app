import styled from '@emotion/styled';
import { memo, useRef, useState } from 'react';
import { GRAPH_FILE_EXTENSIONS, coarseningAlgorithms, type CoarseningLevel, type CoarseningOptionSpec } from 'Graph';
import { colors, fonts } from '../../UI/theme';
import { Button, Hint, Kbd, Segmented, Select, Slider, Toggle, type ParamSpec } from '../../UI/controls';
import {
    defaultDisplayParams,
    defaultLayoutParams,
    displaySpecs,
    graphTypes,
    layoutSpecs,
    type DisplayParams,
    type FollowMode,
    type GraphType,
    type LayoutParams,
} from '../params';
import { rendererOptions } from '../Rendering/createView';
import type { RendererKind } from '../Rendering/GraphView';
import type { Transport } from '../Simulation/protocol';

const FieldLabel = styled.label`
    display: block;
    font-size: 12.5px;
    color: ${colors.muted};
    margin-bottom: 6px;
`;

const Actions = styled.div`
    display: flex;
    gap: 8px;
    margin: 4px 0 14px;

    button {
        flex: 1;
    }
`;

const Spacer = styled.div`
    height: 12px;
`;

/*
    GRAPH
*/
/** A graph loaded from a file */
export interface DatasetInfo {
    name: string;
    format: string;
    nodes: number;
    edges: number;
    directed: boolean;
    /** What the app did with it (positions used, layout chosen, …) */
    notes: string[];
    /** What the reader fixed up or skipped */
    warnings: string[];
}

const Divider = styled.div`
    height: 1px;
    margin: 4px 0 14px;
    background: ${colors.line};
`;

const SectionTitle = styled.h3`
    margin: 0 0 10px;
    font-size: 11px;
    font-weight: 650;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: ${colors.muted};
`;

const DatasetCard = styled.div<{ error?: boolean }>`
    margin: 0 0 14px;
    padding: 10px 12px;
    border-radius: 10px;
    border: 1px solid ${(p) => (p.error ? 'rgba(255, 122, 138, 0.4)' : colors.line)};
    background: ${(p) => (p.error ? 'rgba(255, 122, 138, 0.08)' : 'rgba(255, 255, 255, 0.035)')};
    font-size: 11.5px;
    color: ${colors.muted};
    word-break: break-word;

    strong {
        color: ${colors.text};
        font-weight: 600;
    }
    ul {
        margin: 6px 0 0;
        padding-left: 16px;
    }
    .warning {
        color: ${colors.warning};
    }
`;

interface GraphMenuProps {
    graphType: GraphType;
    nodeCount: number;
    /** The type's shape parameter (its default when undefined) */
    graphParam: number | undefined;
    onGraphTypeChange: (type: GraphType) => void;
    onNodeCountChange: (n: number) => void;
    onGraphParamChange: (value: number) => void;
    onGenerate: () => void;
    dataset: DatasetInfo | null;
    importError: string | null;
    onImport: (file: File) => void;
}

export const GraphMenu = memo(function GraphMenu({
    graphType,
    nodeCount,
    graphParam,
    onGraphTypeChange,
    onNodeCountChange,
    onGraphParamChange,
    onGenerate,
    dataset,
    importError,
    onImport,
}: GraphMenuProps) {
    const fileInput = useRef<HTMLInputElement | null>(null);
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
    return (
        <>
            <FieldLabel htmlFor="graph-type">Graph</FieldLabel>
            <Select id="graph-type" value={graphType} onChange={(e) => onGraphTypeChange(e.target.value as GraphType)}>
                {[...new Set(graphTypes.map((t) => t.group))].map((group) => (
                    <optgroup key={group} label={group}>
                        {graphTypes
                            .filter((t) => t.group === group)
                            .map((t) => (
                                <option key={t.value} value={t.value}>
                                    {t.label}
                                </option>
                            ))}
                    </optgroup>
                ))}
            </Select>
            <Hint>{typeInfo.hint}</Hint>
            <Slider spec={nodeSpec} value={nodeCount} onChange={onNodeCountChange} />
            {typeInfo.param && (
                <Slider spec={typeInfo.param} value={graphParam ?? typeInfo.param.default} onChange={onGraphParamChange} />
            )}
            <Actions>
                <Button type="button" variant="primary" onClick={onGenerate}>
                    Generate graph
                </Button>
            </Actions>

            <Divider />
            <SectionTitle>Import</SectionTitle>
            <input
                ref={fileInput}
                type="file"
                accept={GRAPH_FILE_EXTENSIONS.join(',')}
                style={{ display: 'none' }}
                aria-label="Graph file"
                onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) onImport(file);
                    // Choosing the same file again should import it again
                    e.target.value = '';
                }}
            />
            <Actions>
                <Button type="button" onClick={() => fileInput.current?.click()}>
                    Import file…
                </Button>
            </Actions>
            {importError && (
                <DatasetCard error role="alert">
                    <strong>Couldn’t import:</strong> {importError}
                </DatasetCard>
            )}
            {dataset && !importError && (
                <DatasetCard aria-label="Imported graph">
                    <strong>{dataset.name}</strong>
                    <br />
                    {dataset.format} · {dataset.nodes.toLocaleString()} nodes · {dataset.edges.toLocaleString()} edges
                    {dataset.directed ? ' · directed (drawn undirected)' : ''}
                    {(dataset.notes.length > 0 || dataset.warnings.length > 0) && (
                        <ul>
                            {dataset.notes.map((n) => (
                                <li key={n}>{n}</li>
                            ))}
                            {dataset.warnings.map((w) => (
                                <li key={w} className="warning">
                                    {w}
                                </li>
                            ))}
                        </ul>
                    )}
                </DatasetCard>
            )}
            <Hint>
                Edge lists and CSV, JSON (node-link, graphology, Cytoscape), GraphML, GEXF, GML and Matrix Market. Or drop a
                file on the graph.
            </Hint>
        </>
    );
});

/*
    COARSEN
*/
const LevelList = styled.ol`
    margin: 0 0 14px;
    padding: 10px 12px;
    list-style: none;
    border-radius: 10px;
    background: rgba(255, 255, 255, 0.035);
    border: 1px solid ${colors.line};
    font-size: 11.5px;
    color: ${colors.muted};

    li + li {
        margin-top: 6px;
    }
    strong {
        color: ${colors.text};
        font-family: ${fonts.mono};
        font-weight: 500;
    }
    .details {
        display: block;
        color: ${colors.faint};
    }
`;

const smart = (v: number) => (Number.isInteger(v) ? v.toFixed(0) : v.toFixed(2));

const levelsSpec: ParamSpec = {
    label: 'Levels',
    min: 1,
    max: 12,
    step: 1,
    hint: 'Coarsen again on the result, up to this many times (stops early once the graph stops shrinking)',
    format: (v) => v.toFixed(0),
};

export interface LastCoarsening {
    algorithm: string;
    levels: readonly CoarseningLevel[];
}

interface CoarsenMenuProps {
    groups: number;
    lastRun: LastCoarsening | null;
    onCoarsen: (algorithm: string, options: Record<string, unknown>, levels: number) => void;
    onRestore: () => void;
}

export const CoarsenMenu = memo(function CoarsenMenu({ groups, lastRun, onCoarsen, onRestore }: CoarsenMenuProps) {
    const algorithms = coarseningAlgorithms();
    const [algorithmId, setAlgorithmId] = useState(algorithms[0]?.id ?? '');
    const [levels, setLevels] = useState(1);
    // Options per algorithm, so switching back keeps what was set
    const [options, setOptions] = useState<Record<string, Record<string, unknown>>>({});
    const algorithm = algorithms.find((a) => a.id === algorithmId);
    if (!algorithm) return <Hint>No coarsening algorithms are registered.</Hint>;

    const current = { ...(algorithm.defaults as unknown as Record<string, unknown>), ...options[algorithm.id] };
    const setOption = (key: string, value: unknown) =>
        setOptions((o) => ({ ...o, [algorithm.id]: { ...o[algorithm.id], [key]: value } }));

    const control = (spec: CoarseningOptionSpec) =>
        spec.kind === 'boolean' ? (
            <Toggle
                key={spec.key}
                label={spec.label}
                hint={spec.hint}
                checked={Boolean(current[spec.key])}
                onChange={(v) => setOption(spec.key, v)}
            />
        ) : (
            <Slider
                key={spec.key}
                spec={{ label: spec.label, min: spec.min, max: spec.max, step: spec.step, hint: spec.hint, format: smart }}
                value={Number(current[spec.key])}
                defaultValue={Number((algorithm.defaults as unknown as Record<string, unknown>)[spec.key])}
                onChange={(v) => setOption(spec.key, v)}
            />
        );

    return (
        <>
            <FieldLabel htmlFor="coarsen-algorithm">Algorithm</FieldLabel>
            <Select id="coarsen-algorithm" value={algorithm.id} onChange={(e) => setAlgorithmId(e.target.value)}>
                {algorithms.map((a) => (
                    <option key={a.id} value={a.id}>
                        {a.label}
                    </option>
                ))}
            </Select>
            <Hint>{algorithm.description}</Hint>
            {algorithm.optionSpecs?.map(control)}
            <Slider spec={levelsSpec} value={levels} defaultValue={1} onChange={setLevels} />
            <Actions>
                <Button
                    type="button"
                    variant="primary"
                    onClick={() => onCoarsen(algorithm.id, options[algorithm.id] ?? {}, levels)}
                    title="Group the visible graph (groups nest over what's already grouped)"
                >
                    Coarsen
                </Button>
                <Button type="button" onClick={onRestore} disabled={groups === 0} title="Dissolve every group">
                    Ground truth
                </Button>
            </Actions>
            {lastRun && (
                <LevelList aria-label="Last coarsening">
                    {lastRun.levels.length === 0 ? (
                        <li>{lastRun.algorithm} found nothing to group.</li>
                    ) : (
                        lastRun.levels.map((level, i) => (
                            <li key={i}>
                                Level {i + 1}: <strong>{level.nodesBefore}</strong> → <strong>{level.nodesAfter}</strong>{' '}
                                nodes · {level.elapsedMs.toFixed(1)} ms
                                {level.details && (
                                    <span className="details">
                                        {Object.entries(level.details)
                                            .map(([k, v]) => `${k} ${v}`)
                                            .join(' · ')}
                                    </span>
                                )}
                            </li>
                        ))
                    )}
                </LevelList>
            )}
            <Hint>
                Or group by hand: <Kbd>⇧</Kbd> click nodes and edges, or <Kbd>⇧</Kbd> drag a box, then <Kbd>⇧G</Kbd>.
            </Hint>
        </>
    );
});

/*
    SIMULATION
*/
export const transportOptions: { value: Transport; label: string; hint: string }[] = [
    {
        value: 'shared',
        label: 'Worker · shared memory',
        hint: 'Layout and metrics run in a worker; positions are shared through a SharedArrayBuffer, so the UI reads them without any messages.',
    },
    {
        value: 'message',
        label: 'Worker · postMessage',
        hint: 'Layout and metrics run in a worker; positions are copied into messages.',
    },
    {
        value: 'main',
        label: 'Main thread',
        hint: 'Layout and metrics share the UI thread with rendering, in short time slices.',
    },
];

interface SimulationMenuProps {
    layout: LayoutParams;
    onLayoutChange: (patch: Partial<LayoutParams>) => void;
    transport: Transport;
    /** Whether the page is cross-origin isolated, which shared memory needs */
    sharedAvailable: boolean;
    onTransportChange: (transport: Transport) => void;
}

export const SimulationMenu = memo(function SimulationMenu({
    layout,
    onLayoutChange,
    transport,
    sharedAvailable,
    onTransportChange,
}: SimulationMenuProps) {
    const slider = (key: 'stepsPerFrame' | 'kickStrength') => (
        <Slider
            spec={layoutSpecs[key]}
            value={layout[key]}
            defaultValue={defaultLayoutParams[key]}
            onChange={(v) => onLayoutChange({ [key]: v })}
        />
    );
    return (
        <>
            <FieldLabel htmlFor="transport">Run on</FieldLabel>
            <Select id="transport" value={transport} onChange={(e) => onTransportChange(e.target.value as Transport)}>
                {transportOptions.map((o) => (
                    <option key={o.value} value={o.value} disabled={o.value === 'shared' && !sharedAvailable}>
                        {o.label}
                        {o.value === 'shared' && !sharedAvailable ? ' (needs cross-origin isolation)' : ''}
                    </option>
                ))}
            </Select>
            <Hint>
                {transportOptions.find((o) => o.value === transport)?.hint} Switching restarts the layout from the
                current positions.
            </Hint>
            <Spacer />
            {slider('stepsPerFrame')}
            {slider('kickStrength')}
            <Toggle
                label="Restart after kick"
                hint="Kicking a paused or converged graph starts a run until it converges again"
                checked={layout.restartOnKick}
                onChange={(restartOnKick) => onLayoutChange({ restartOnKick })}
            />
        </>
    );
});

/*
    VIEW
*/
interface ViewMenuProps {
    display: DisplayParams;
    onDisplayChange: (patch: Partial<DisplayParams>) => void;
    /** Forget saved settings and go back to the defaults */
    onResetSettings: () => void;
}

const followOptions: { value: FollowMode; label: string; hint: string }[] = [
    {
        value: 'always',
        label: 'Always',
        hint: 'Keep the whole graph in view on every update, even after you pan or zoom.',
    },
    {
        value: 'untilMoved',
        label: 'Until I move',
        hint: 'Keep the graph in view while it grows and settles, until you pan or zoom yourself. Then the view is yours until the next new layout, or until you press Fit (F).',
    },
    { value: 'off', label: 'Off', hint: 'Only fit when a graph loads, or when you press Fit (F).' },
];

export const ViewMenu = memo(function ViewMenu({ display, onDisplayChange, onResetSettings }: ViewMenuProps) {
    const renderer = rendererOptions.find((o) => o.value === display.renderer)!;
    const slider = (key: keyof typeof displaySpecs) => (
        <Slider
            spec={displaySpecs[key]}
            value={display[key]}
            defaultValue={defaultDisplayParams[key]}
            onChange={(v) => onDisplayChange({ [key]: v })}
        />
    );
    return (
        <>
            <FieldLabel htmlFor="renderer">Renderer</FieldLabel>
            <Select
                id="renderer"
                value={display.renderer}
                onChange={(e) => onDisplayChange({ renderer: e.target.value as RendererKind })}
            >
                {rendererOptions.map((o) => (
                    <option key={o.value} value={o.value}>
                        {o.label}
                    </option>
                ))}
            </Select>
            <Hint>{renderer.hint} Compare them in the performance panel (draw time per frame).</Hint>
            <Spacer />
            <Toggle
                label="Size nodes automatically"
                hint="From the spacing between nodes and the graph's size, so nodes stay visible in large graphs and don't crowd small ones. Groups grow with what they hold."
                checked={display.autoSize}
                onChange={(autoSize) => onDisplayChange({ autoSize })}
            />
            {slider(display.autoSize ? 'sizeScale' : 'nodeSize')}
            {slider('edgeOpacity')}
            <Toggle label="Show labels" checked={display.showLabels} onChange={(showLabels) => onDisplayChange({ showLabels })} />
            <FieldLabel>Follow layout</FieldLabel>
            <Segmented
                options={followOptions}
                value={display.follow}
                onChange={(follow) => onDisplayChange({ follow })}
            />
            <Hint style={{ marginTop: 8 }}>{followOptions.find((o) => o.value === display.follow)!.hint}</Hint>
            <Spacer />
            <Button type="button" onClick={onResetSettings} style={{ width: '100%' }}>
                Reset all settings
            </Button>
            <Hint style={{ marginTop: 8 }}>
                Settings (here, in the panel, and the graph type) are saved in this browser and restored on your next visit.
                Resetting goes back to the defaults; the graph on screen stays.
            </Hint>
        </>
    );
});

/*
    SHORTCUTS
*/
const ShortcutList = styled.dl`
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 7px 14px;
    margin: 0 0 14px;
    font-size: 12.5px;

    dt {
        text-align: right;
        white-space: nowrap;
    }
    dd {
        margin: 0;
        color: ${colors.muted};
    }
`;

const shortcuts: [keys: string[], action: string][] = [
    [['Space'], 'Run until converged'],
    [['C'], 'Run continuously'],
    [['S'], 'Single iteration'],
    [['Enter'], 'Solve (fast-forward)'],
    [['K'], 'Kick'],
    [['H'], 'Reheat'],
    [['G'], 'Reset to grid'],
    [['M'], 'Multilevel layout (afresh)'],
    [['R'], 'Random positions'],
    [['[', ']'], 'Slower / faster'],
    [['F'], 'Fit to view'],
    [['P'], 'Toggle the panel'],
    [['⇧ click'], 'Select a node or edge to group'],
    [['⇧ drag'], 'Select nodes in a box'],
    [['⇧G'], 'Group the selection'],
    [['U'], 'Ungroup'],
    [['Esc'], 'Clear the selection'],
    [['Click empty space'], 'Clear focus and the selection'],
    [['↑', '↓'], 'Step through the selection list'],
    [['Right-click'], 'Menu for a node, edge, or the graph'],
];

export const ShortcutsMenu = memo(function ShortcutsMenu() {
    return (
        <ShortcutList>
            {shortcuts.map(([keys, action]) => (
                <div key={action} style={{ display: 'contents' }}>
                    <dt>
                        {keys.map((k) => (
                            <Kbd key={k} style={{ marginLeft: 4 }}>
                                {k}
                            </Kbd>
                        ))}
                    </dt>
                    <dd>{action}</dd>
                </div>
            ))}
        </ShortcutList>
    );
});
