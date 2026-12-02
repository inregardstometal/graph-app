import styled from '@emotion/styled';
import { memo, useState } from 'react';
import { colors, glass } from '../../UI/theme';
import { Slider, Toggle, Segmented, Section, Button, Hint, Select } from '../../UI/controls';
import { FlameIcon } from '../../UI/icons';
import { MetricsPanel, type MetricRecords } from './MetricsPanel';
import type { MetricSettings } from './metricSchedule';
import {
    layoutSpecs,
    defaultLayoutParams,
    type LayoutParams,
    type DisplayParams,
    type Algorithm,
    type SpectralKind,
    type TargetingKind,
    type LevelLayoutChoice,
    type LevelCoarseningChoice,
} from '../params';
import type { MonteCarloMove } from 'Graph';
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

const SubTabs = styled.div`
    margin: 14px 0 2px;
`;

const FieldLabel = styled.label`
    display: block;
    font-size: 12.5px;
    color: ${colors.muted};
    margin-bottom: 6px;
`;

export const algorithmOptions: { value: Algorithm; label: string; cost: string; hint: string }[] = [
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
        value: 'multilevel',
        label: 'Multilevel (Yifan Hu)',
        cost: '≈ O(n log n)',
        hint: 'Coarsens the graph until it is tiny, lays that out, then refines level by level back to the full graph, each level seeded by the one above. Untangles large graphs that a single layout settles badly. The HUD shows which level is running.',
    },
    {
        value: 'spectral',
        label: 'Spectral',
        cost: 'O(E) per CG step',
        hint: 'Not force directed: coordinates are eigenvectors of the graph Laplacian, refined by one inverse iteration per step. Kick it to watch it relax back.',
    },
];

export const levelLayoutOptions: { value: LevelLayoutChoice; label: string }[] = [
    { value: 'auto', label: 'Auto (exact FR when small, Barnes–Hut when large)' },
    { value: 'fr', label: 'Fruchterman–Reingold (exact)' },
    { value: 'bh', label: 'Barnes–Hut' },
    { value: 'spring', label: 'Spring embedder' },
];

export const levelCoarseningOptions: { value: LevelCoarseningChoice; label: string }[] = [
    { value: 'auto', label: 'Auto (by degree profile, per level)' },
    { value: 'matching', label: 'Heavy-edge matching' },
    { value: 'fold', label: 'Leaf & chain folding' },
    { value: 'louvain', label: 'Louvain communities' },
];

export const spectralOptions: { value: SpectralKind; label: string; hint: string }[] = [
    { value: 'koren', label: 'Degree-normalized', hint: 'Koren (2005): L x = λ D x' },
    { value: 'hall', label: 'Laplacian', hint: 'Hall (1970): L x = λ x' },
];

export const targetingOptions: { value: TargetingKind; label: string; hint: string }[] = [
    { value: 'squeeze', label: 'Squeeze (free)', hint: 'Nodes whose forces cancel out. Costs nothing extra.' },
    { value: 'crossings', label: 'Edge crossings', hint: 'Settled nodes with many crossings. O(E²) per trial.' },
    { value: 'random', label: 'Random (baseline)', hint: 'Any node, uniformly. For comparison.' },
];

export const moveOptions: { value: MonteCarloMove; label: string }[] = [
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
    /** Whether the visible graph has compound nodes (to explain the group-aware toggle) */
    hasGroups: boolean;
}

type Tab = 'layout' | 'forces' | 'color' | 'metrics';

const tabs: { value: Tab; label: string; blurb: string }[] = [
    { value: 'layout', label: 'Layout', blurb: 'The algorithm, and its own settings.' },
    { value: 'forces', label: 'Forces', blurb: 'Strength, cooling, and when a run stops.' },
    { value: 'color', label: 'Color', blurb: 'What node color shows.' },
    { value: 'metrics', label: 'Metrics', blurb: 'Measure the quality of the current layout.' },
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
    hasGroups,
}: Props) {
    const [tab, setTab] = useState<Tab>('layout');
    const [metricsPart, setMetricsPart] = useState<'summary' | 'metrics'>('summary');
    const algorithm = algorithmOptions.find((o) => o.value === layout.algorithm)!;
    const spectral = layout.algorithm === 'spectral';
    const frFamily =
        layout.algorithm === 'bh' || layout.algorithm === 'fr' || layout.algorithm === 'mc' || layout.algorithm === 'multilevel';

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

    return (
        <Panel aria-label="Controls">
            <Header>
                <Segmented
                    options={tabs.map((t) => ({
                        value: t.value,
                        label: t.label,
                    }))}
                    value={tab}
                    onChange={setTab}
                />
                <p>
                    {tabs.find((t) => t.value === tab)!.blurb}
                    {tab === 'metrics' ? (metricSettings.live ? ' Live updates are on.' : ' Live updates are off.') : ''}
                    {tab === 'layout' || tab === 'forces' ? ' Double-click a slider to reset it.' : ''}
                </p>
            </Header>

            {tab === 'metrics' && (
                <Scroll>
                    <SubTabs>
                        <Segmented
                            options={[
                                { value: 'summary', label: 'Summary' },
                                { value: 'metrics', label: 'Each metric' },
                            ]}
                            value={metricsPart}
                            onChange={setMetricsPart}
                        />
                    </SubTabs>
                    <MetricsPanel
                        settings={metricSettings}
                        records={metricRecords}
                        onSettingsChange={onMetricSettingsChange}
                        onCompute={onComputeMetric}
                        part={metricsPart}
                    />
                </Scroll>
            )}
            {tab === 'color' && (
                <Scroll>
                    <NodeColoringSection display={display} legend={scoreLegend} onDisplayChange={onDisplayChange} />
                </Scroll>
            )}
            {(tab === 'layout' || tab === 'forces') && (
                <>
                    <Scroll>
                        {tab === 'layout' && (
                            <>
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
                                    {layout.algorithm === 'multilevel' && (
                                        <>
                                            <FieldLabel htmlFor="ml-layout">Layout at each level</FieldLabel>
                                            <Select
                                                id="ml-layout"
                                                value={layout.mlLayout}
                                                onChange={(e) => onLayoutChange({ mlLayout: e.target.value as LevelLayoutChoice })}
                                            >
                                                {levelLayoutOptions.map((o) => (
                                                    <option key={o.value} value={o.value}>
                                                        {o.label}
                                                    </option>
                                                ))}
                                            </Select>
                                            <FieldLabel htmlFor="ml-coarsening">Coarsening</FieldLabel>
                                            <Select
                                                id="ml-coarsening"
                                                value={layout.mlCoarsening}
                                                onChange={(e) =>
                                                    onLayoutChange({ mlCoarsening: e.target.value as LevelCoarseningChoice })
                                                }
                                            >
                                                {levelCoarseningOptions.map((o) => (
                                                    <option key={o.value} value={o.value}>
                                                        {o.label}
                                                    </option>
                                                ))}
                                            </Select>
                                            {layoutSlider('mlCoarsestSize')}
                                            {layoutSlider('theta', layout.mlLayout === 'fr' || layout.mlLayout === 'spring')}
                                            <Hint>
                                                Auto picks per level from a one-pass degree profile: folding where leaves
                                                and chains abound, Louvain around big hubs, matching otherwise; exact
                                                forces up to 400 nodes. Changing these restarts the run. Coarse levels
                                                converge loosely; the final level uses the Forces tab’s convergence
                                                settings.
                                            </Hint>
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

                            </>
                        )}

                        {tab === 'forces' && (
                            <>
                                <Section title="Forces" aside={spectral ? 'scale only' : undefined}>
                                    <Toggle
                                        label="Size forces by group"
                                        hint={
                                            'A compound node repels like the nodes it holds, and a stand-in edge pulls like the edges it replaces, so groups get room in proportion to their size.' +
                                            (spectral ? ' Spectral layouts weight the Laplacian and node masses the same way.' : '') +
                                            (hasGroups ? '' : ' Only matters once something is grouped.')
                                        }
                                        checked={layout.compoundAware}
                                        onChange={(compoundAware) => onLayoutChange({ compoundAware })}
                                    />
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
                                            {layoutSlider('moveTolerance')}
                                            {layoutSlider('stalePatience')}
                                            {layoutSlider('minIterations')}
                                        </>
                                    )}
                                    {layoutSlider('maxIterations')}
                                </Section>
                            </>
                        )}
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
