import styled from '@emotion/styled';
import { memo, useState } from 'react';
import { colors, glass } from '../../UI/theme';
import { Slider, Toggle, Segmented, Section, Button, Hint, Select } from '../../UI/controls';
import { FlameIcon } from '../../UI/icons';
import { MetricsPanel, type MetricRecords } from './MetricsPanel';
import type { MetricSettings } from './metricSchedule';
import {
    layoutSpecs,
    displaySpecs,
    defaultLayoutParams,
    defaultDisplayParams,
    type LayoutParams,
    type DisplayParams,
    type Algorithm,
    type SpectralKind,
    type TargetingKind,
} from '../params';
import type { MonteCarloMove } from 'Graph';
import { rendererOptions } from '../Rendering/createView';
import type { RendererKind } from '../Rendering/GraphView';
import type { Transport } from '../Simulation/protocol';
import { NodeColoringSection, type ScoreLegend } from './NodeColoringSection';

const Panel = styled.aside`
    ${glass}
    position: absolute;
    top: 16px;
    right: 16px;
    bottom: 16px;
    width: 300px;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    z-index: 10;
    animation: slideIn 260ms cubic-bezier(0.2, 0.8, 0.2, 1);

    @keyframes slideIn {
        from {
            opacity: 0;
            transform: translateX(16px);
        }
    }
`;

const Header = styled.header`
    padding: 16px 18px 12px;
    border-bottom: 1px solid ${colors.line};

    p {
        margin: -4px 0 0;
        font-size: 11.5px;
        color: ${colors.faint};
    }
`;

const Scroll = styled.div`
    flex: 1;
    overflow-y: auto;
    padding: 0 18px 8px;
    scrollbar-width: thin;
    scrollbar-color: rgba(255, 255, 255, 0.15) transparent;

    &::-webkit-scrollbar {
        width: 6px;
    }
    &::-webkit-scrollbar-thumb {
        background: rgba(255, 255, 255, 0.15);
        border-radius: 3px;
    }
`;

const Footer = styled.footer`
    padding: 12px 18px 14px;
    border-top: 1px solid ${colors.line};
    display: flex;
    gap: 8px;

    button {
        flex: 1;
    }
`;

const FieldLabel = styled.label`
    display: block;
    font-size: 12.5px;
    color: ${colors.muted};
    margin-bottom: 6px;
`;

const algorithmOptions: { value: Algorithm; label: string; cost: string; hint: string }[] = [
    {
        value: 'bh',
        label: 'Barnes–Hut',
        cost: 'O(n log n)',
        hint: 'Fruchterman–Reingold with repulsion approximated by a quadtree. Fast on large graphs.',
    },
    {
        value: 'fr',
        label: 'Fruchterman–Reingold (exact)',
        cost: 'O(n²)',
        hint: 'Exact repulsion between every pair of nodes. Best for small graphs.',
    },
    {
        value: 'mc',
        label: 'Monte Carlo (Barnes–Hut + basin hopping)',
        cost: 'O(n log n) × trials',
        hint: 'Settles with Barnes–Hut, then repeatedly perturbs a region that looks stuck, lets it resettle, and keeps the change if overall quality improves (or by chance, while hot). Outlined nodes are the region being tried.',
    },
    {
        value: 'spring',
        label: 'Spring embedder (Eades)',
        cost: 'O(n²)',
        hint: 'Eades (1984): logarithmic springs on edges, repulsion only between non-adjacent nodes, no momentum or cooling.',
    },
    {
        value: 'spectral',
        label: 'Spectral',
        cost: 'O(E) per CG step',
        hint: 'Not force directed: coordinates are eigenvectors of the graph Laplacian, refined by one inverse iteration per step. Kick it to watch it relax back.',
    },
];

const spectralOptions: { value: SpectralKind; label: string; hint: string }[] = [
    { value: 'koren', label: 'Degree-normalized', hint: 'Koren (2005): L x = λ D x' },
    { value: 'hall', label: 'Laplacian', hint: 'Hall (1970): L x = λ x' },
];

const targetingOptions: { value: TargetingKind; label: string; hint: string }[] = [
    { value: 'squeeze', label: 'Squeeze (free)', hint: 'Nodes whose forces cancel out. Costs nothing extra.' },
    { value: 'crossings', label: 'Edge crossings', hint: 'Settled nodes with many crossings. O(E²) per trial.' },
    { value: 'random', label: 'Random (baseline)', hint: 'Any node, uniformly. For comparison.' },
];

const transportOptions: { value: Transport; label: string; hint: string }[] = [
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

const moveOptions: { value: MonteCarloMove; label: string }[] = [
    { value: 'mixed', label: 'Jitter or mirror' },
    { value: 'jitter', label: 'Jitter' },
    { value: 'flip', label: 'Mirror' },
];

interface Props {
    layout: LayoutParams;
    display: DisplayParams;
    onLayoutChange: (patch: Partial<LayoutParams>) => void;
    onDisplayChange: (patch: Partial<DisplayParams>) => void;
    onReheat: () => void;
    metricSettings: MetricSettings;
    metricRecords: MetricRecords;
    onMetricSettingsChange: (patch: Partial<MetricSettings>) => void;
    onComputeMetric: (id?: string) => void;
    scoreLegend: ScoreLegend | null;
    transport: Transport;
    /** Whether the page is cross-origin isolated, which shared memory needs */
    sharedAvailable: boolean;
    onTransportChange: (transport: Transport) => void;
}

type Tab = 'parameters' | 'metrics';

const tabs: { value: Tab; label: string }[] = [
    { value: 'parameters', label: 'Parameters' },
    { value: 'metrics', label: 'Metrics' },
];

function ControlPanelImpl({
    layout,
    display,
    onLayoutChange,
    onDisplayChange,
    onReheat,
    metricSettings,
    metricRecords,
    onMetricSettingsChange,
    onComputeMetric,
    scoreLegend,
    transport,
    sharedAvailable,
    onTransportChange,
}: Props) {
    const [tab, setTab] = useState<Tab>('parameters');
    const algorithm = algorithmOptions.find((o) => o.value === layout.algorithm)!;
    const renderer = rendererOptions.find((o) => o.value === display.renderer)!;
    const spectral = layout.algorithm === 'spectral';
    const frFamily = layout.algorithm === 'bh' || layout.algorithm === 'fr' || layout.algorithm === 'mc';

    // Renders a slider for a numeric layout parameter
    const layoutSlider = (key: keyof typeof layoutSpecs, disabled?: boolean) => (
        <Slider
            spec={layoutSpecs[key]}
            value={layout[key]}
            defaultValue={defaultLayoutParams[key]}
            disabled={disabled}
            onChange={(v) => onLayoutChange({ [key]: v })}
        />
    );

    const displaySlider = (key: keyof typeof displaySpecs) => (
        <Slider
            spec={displaySpecs[key]}
            value={display[key]}
            defaultValue={defaultDisplayParams[key]}
            onChange={(v) => onDisplayChange({ [key]: v })}
        />
    );

    return (
        <Panel aria-label="Controls">
            <Header>
                <Segmented
                    options={tabs.map((t) => ({
                        ...t,
                        label: t.value === 'metrics' && metricSettings.live ? `${t.label} ●` : t.label,
                    }))}
                    value={tab}
                    onChange={setTab}
                />
                <p>
                    {tab === 'parameters'
                        ? 'Changes apply live. Double-click a slider to reset it.'
                        : 'Measure the quality of the current layout.'}
                </p>
            </Header>

            {tab === 'metrics' ? (
                <Scroll>
                    <MetricsPanel
                        settings={metricSettings}
                        records={metricRecords}
                        onSettingsChange={onMetricSettingsChange}
                        onCompute={onComputeMetric}
                    />
                </Scroll>
            ) : (
                <>
                    <Scroll>
                        <Section title="Algorithm" aside={algorithm.cost}>
                            <Select
                                id="algorithm"
                                aria-label="Algorithm"
                                value={layout.algorithm}
                                onChange={(e) => onLayoutChange({ algorithm: e.target.value as Algorithm })}
                            >
                                {algorithmOptions.map((o) => (
                                    <option key={o.value} value={o.value}>
                                        {o.label}
                                    </option>
                                ))}
                            </Select>
                            <Hint>{algorithm.hint}</Hint>
                            {(layout.algorithm === 'bh' || layout.algorithm === 'mc') && layoutSlider('theta')}
                            {layout.algorithm === 'spring' && (
                                <>
                                    {layoutSlider('springAttraction')}
                                    {layoutSlider('springStep')}
                                </>
                            )}
                            {spectral && (
                                <>
                                    <Segmented
                                        options={spectralOptions}
                                        value={layout.spectralKind}
                                        onChange={(spectralKind) => onLayoutChange({ spectralKind })}
                                    />
                                    <div style={{ height: 12 }} />
                                    {layoutSlider('spectralTolerance')}
                                </>
                            )}
                        </Section>

                        {layout.algorithm === 'mc' && (
                            <Section title="Monte Carlo search">
                                <Hint>
                                    Optimizes the overall quality, with the weights and metrics set in the Metrics
                                    tab.
                                </Hint>
                                <FieldLabel htmlFor="mc-targeting">Choose regions by</FieldLabel>
                                <Select
                                    id="mc-targeting"
                                    value={layout.mcTargeting}
                                    title={targetingOptions.find((o) => o.value === layout.mcTargeting)?.hint}
                                    onChange={(e) => onLayoutChange({ mcTargeting: e.target.value as TargetingKind })}
                                >
                                    {targetingOptions.map((o) => (
                                        <option key={o.value} value={o.value}>
                                            {o.label}
                                        </option>
                                    ))}
                                </Select>
                                <FieldLabel htmlFor="mc-move">Move</FieldLabel>
                                <Select
                                    id="mc-move"
                                    value={layout.mcMove}
                                    onChange={(e) => onLayoutChange({ mcMove: e.target.value as MonteCarloMove })}
                                >
                                    {moveOptions.map((o) => (
                                        <option key={o.value} value={o.value}>
                                            {o.label}
                                        </option>
                                    ))}
                                </Select>
                                {layoutSlider('mcRegionHops')}
                                {layoutSlider('mcKickSize')}
                                {layoutSlider('mcTemperature')}
                                {layoutSlider('mcAttempts')}
                                {layoutSlider('mcPatience')}
                                {layoutSlider('mcTrialIterations')}
                            </Section>
                        )}

                        <Section title="Forces" aside={spectral ? 'scale only' : undefined}>
                            {!spectral && layoutSlider('C')}
                            {layoutSlider('spacing')}
                            {!spectral && layoutSlider('minDist')}
                            {spectral && <Hint>Spectral layouts are scaled so the mean edge length is the spacing.</Hint>}
                        </Section>

                        {frFamily && (
                            <Section title="Cooling">
                                {layoutSlider('initStepSize')}
                                {layoutSlider('coolingFactor')}
                                {layoutSlider('heatingPatience')}
                            </Section>
                        )}

                        <Section title="Convergence">
                            <Hint>
                                {layout.algorithm === 'mc'
                                    ? 'These decide when each settle (and the first one) is done. Max iterations caps the first settle.'
                                    : 'Used by Run (until converged) and Solve. Continuous runs keep going regardless.'}
                            </Hint>
                            {!spectral && (
                                <>
                                    {layoutSlider('staleThreshold')}
                                    {layoutSlider('stalePatience')}
                                    {layoutSlider('minIterations')}
                                </>
                            )}
                            {layoutSlider('maxIterations')}
                        </Section>

                        <Section title="Simulation">
                            <FieldLabel htmlFor="transport">Run on</FieldLabel>
                            <Select
                                id="transport"
                                value={transport}
                                onChange={(e) => onTransportChange(e.target.value as Transport)}
                            >
                                {transportOptions.map((o) => (
                                    <option key={o.value} value={o.value} disabled={o.value === 'shared' && !sharedAvailable}>
                                        {o.label}
                                        {o.value === 'shared' && !sharedAvailable ? ' (needs cross-origin isolation)' : ''}
                                    </option>
                                ))}
                            </Select>
                            <Hint>
                                {transportOptions.find((o) => o.value === transport)?.hint} Switching restarts the
                                layout from the current positions.
                            </Hint>
                            {layoutSlider('stepsPerFrame')}
                            {layoutSlider('kickStrength')}
                            <Toggle
                                label="Restart after kick"
                                hint="Kicking a paused or converged graph starts a run until it converges again"
                                checked={layout.restartOnKick}
                                onChange={(restartOnKick) => onLayoutChange({ restartOnKick })}
                            />
                        </Section>

                        <NodeColoringSection display={display} legend={scoreLegend} onDisplayChange={onDisplayChange} />

                        <Section title="Display" defaultOpen={false} aside={renderer.label.split(' (')[0]}>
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
                            <Hint>{renderer.hint} Compare them in the performance panel (render time per frame).</Hint>
                            {displaySlider('nodeSize')}
                            {displaySlider('edgeOpacity')}
                            <Toggle
                                label="Show labels"
                                checked={display.showLabels}
                                onChange={(showLabels) => onDisplayChange({ showLabels })}
                            />
                            <Toggle
                                label="Follow layout"
                                hint="Keep the whole graph in view while the layout runs"
                                checked={display.autoFit}
                                onChange={(autoFit) => onDisplayChange({ autoFit })}
                            />
                        </Section>
                    </Scroll>

                    <Footer>
                        <Button type="button" onClick={onReheat} title="Reset the current step size to the initial step">
                            <FlameIcon /> Reheat
                        </Button>
                        <Button
                            type="button"
                            onClick={() => onLayoutChange({ ...defaultLayoutParams, algorithm: layout.algorithm })}
                            title="Restore default parameters"
                        >
                            Defaults
                        </Button>
                    </Footer>
                </>
            )}
        </Panel>
    );
}

export const ControlPanel = memo(ControlPanelImpl);
