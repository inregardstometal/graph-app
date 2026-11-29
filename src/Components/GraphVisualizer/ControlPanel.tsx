import styled from '@emotion/styled';
import { memo, useState } from 'react';
import { colors, glass } from './theme';
import { Slider, Toggle, Segmented, Section, Button, Hint } from './controls';
import { FlameIcon } from './icons';
import { MetricsPanel, type MetricRecords, type MetricSettings } from './MetricsPanel';
import {
    layoutSpecs,
    displaySpecs,
    defaultLayoutParams,
    defaultDisplayParams,
    type LayoutParams,
    type DisplayParams,
    type Algorithm,
} from './params';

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

const algorithmOptions: { value: Algorithm; label: string; hint: string }[] = [
    { value: 'bh', label: 'Barnes-Hut', hint: 'Quadtree approximation, O(n log n) per iteration' },
    { value: 'fr', label: 'Exact', hint: 'Exact pairwise repulsion, O(n²) per iteration' },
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
}: Props) {
    const [tab, setTab] = useState<Tab>('parameters');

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
                        <Section title="Algorithm" aside={layout.algorithm === 'bh' ? 'O(n log n)' : 'O(n²)'}>
                            <Segmented
                                options={algorithmOptions}
                                value={layout.algorithm}
                                onChange={(algorithm) => onLayoutChange({ algorithm })}
                            />
                            {layout.algorithm === 'bh' ? (
                                layoutSlider('theta')
                            ) : (
                                <Hint>Exact repulsion between every pair of nodes. Best for small graphs.</Hint>
                            )}
                        </Section>

                        <Section title="Forces">
                            {layoutSlider('C')}
                            {layoutSlider('spacing')}
                            {layoutSlider('minDist')}
                        </Section>

                        <Section title="Cooling">
                            {layoutSlider('initStepSize')}
                            {layoutSlider('coolingFactor')}
                            {layoutSlider('heatingPatience')}
                        </Section>

                        <Section title="Convergence">
                            <Hint>Used by Run (until converged) and Solve. Continuous runs keep going regardless.</Hint>
                            {layoutSlider('staleThreshold')}
                            {layoutSlider('stalePatience')}
                            {layoutSlider('minIterations')}
                            {layoutSlider('maxIterations')}
                        </Section>

                        <Section title="Simulation">
                            {layoutSlider('stepsPerFrame')}
                            {layoutSlider('frameDelay')}
                            {layoutSlider('kickStrength')}
                            <Toggle
                                label="Restart after kick"
                                hint="Kicking a paused or converged graph starts a run until it converges again"
                                checked={layout.restartOnKick}
                                onChange={(restartOnKick) => onLayoutChange({ restartOnKick })}
                            />
                        </Section>

                        <Section title="Display" defaultOpen={false}>
                            {displaySlider('nodeSize')}
                            {displaySlider('edgeOpacity')}
                            <Toggle
                                label="Color by degree"
                                checked={display.colorByDegree}
                                onChange={(colorByDegree) => onDisplayChange({ colorByDegree })}
                            />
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
