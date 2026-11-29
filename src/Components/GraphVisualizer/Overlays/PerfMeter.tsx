import styled from '@emotion/styled';
import { useEffect, useState, type RefObject } from 'react';
import { colors, fonts, glass } from '../../UI/theme';
import { ChevronIcon, GaugeIcon } from '../../UI/icons';
import { resetPerfCounters, type PerfCounters } from './perf';

const SAMPLE_MS = 500;
const HISTORY = 48;

interface PerfSnapshot {
    fps: number;
    frameAvg: number;
    frameWorst: number;
    /** null when the simulation didn't run during the sample */
    layoutMs: number | null;
    renderMs: number | null;
    itersPerSec: number;
    heapMb: number | null;
}

const Root = styled.section`
    ${glass}
    padding: 12px 16px;
`;

const Header = styled.button`
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 0;
    border: none;
    background: none;
    color: ${colors.text};
    cursor: pointer;
    font: 600 11px ${fonts.sans};
    letter-spacing: 0.08em;
    text-transform: uppercase;

    &:focus-visible {
        outline: 2px solid ${colors.accent};
        outline-offset: 4px;
        border-radius: 4px;
    }
    > svg {
        color: ${colors.faint};
    }
`;

const Fps = styled.span<{ tone: string }>`
    margin-left: auto;
    font-family: ${fonts.mono};
    font-size: 13px;
    letter-spacing: 0;
    text-transform: none;
    color: ${(p) => p.tone};
    font-variant-numeric: tabular-nums;

    small {
        font-size: 10.5px;
        color: ${colors.faint};
        margin-left: 3px;
    }
`;

const Bars = styled.div`
    display: flex;
    align-items: flex-end;
    gap: 2px;
    height: 30px;
    margin: 12px 0 10px;

    span {
        flex: 1;
        min-height: 2px;
        border-radius: 2px 2px 0 0;
        transition: height 200ms ease;
    }
`;

const Metrics = styled.dl`
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 8px 10px;
    margin: 0;

    dt {
        font-size: 10px;
        letter-spacing: 0.05em;
        text-transform: uppercase;
        color: ${colors.faint};
        margin-bottom: 1px;
        white-space: nowrap;
    }
    dd {
        margin: 0;
        font-family: ${fonts.mono};
        font-size: 12px;
        color: ${colors.text};
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
    }
`;

const fpsTone = (fps: number) =>
    fps >= 55 ? colors.success : fps >= 30 ? colors.warning : colors.danger;

const ms = (v: number | null) => (v === null ? '—' : v < 10 ? `${v.toFixed(2)} ms` : `${v.toFixed(1)} ms`);

const compact = (v: number) =>
    v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1e4 ? `${(v / 1e3).toFixed(1)}k` : v.toFixed(0);

/** Chromium-only, non-standard */
const readHeapMb = (): number | null => {
    const memory = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
    return memory ? memory.usedJSHeapSize / 1048576 : null;
};

interface Props {
    counters: RefObject<PerfCounters>;
}

export function PerfMeter({ counters }: Props) {
    const [open, setOpen] = useState(true);
    const [snapshot, setSnapshot] = useState<PerfSnapshot | null>(null);
    const [history, setHistory] = useState<number[]>([]);

    useEffect(() => {
        let raf = 0;
        let frames = 0;
        let worst = 0;
        let last = performance.now();
        let windowStart = last;

        const tick = (now: number) => {
            raf = requestAnimationFrame(tick);
            const dt = now - last;
            last = now;
            frames++;
            if (dt > worst) worst = dt;

            const elapsed = now - windowStart;
            if (elapsed < SAMPLE_MS) return;

            const c = counters.current;
            const fps = (frames * 1000) / elapsed;
            setSnapshot({
                fps,
                frameAvg: elapsed / frames,
                frameWorst: worst,
                layoutMs: c.simFrames ? c.layoutMs / c.simFrames : null,
                renderMs: c.simFrames ? c.renderMs / c.simFrames : null,
                itersPerSec: (c.iterations * 1000) / elapsed,
                heapMb: readHeapMb(),
            });
            setHistory((h) => [...h.slice(-(HISTORY - 1)), fps]);

            resetPerfCounters(c);
            frames = 0;
            worst = 0;
            windowStart = now;
        };

        raf = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(raf);
    }, [counters]);

    const fps = snapshot?.fps ?? 0;
    // Scale bars to the display's refresh rate (e.g. 60 or 120 Hz)
    const scale = Math.max(60, ...history);

    return (
        <Root aria-label="Performance">
            <Header type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
                <ChevronIcon open={open} />
                <GaugeIcon />
                <span>Performance</span>
                <Fps tone={fpsTone(fps)} title="Browser frames per second">
                    {snapshot ? Math.round(fps) : '—'}
                    <small>fps</small>
                </Fps>
            </Header>

            {open && (
                <>
                    <Bars aria-hidden="true">
                        {Array.from({ length: HISTORY }, (_, i) => {
                            const v = history[i - (HISTORY - history.length)];
                            return (
                                <span
                                    key={i}
                                    style={{
                                        height: v === undefined ? 0 : `${(v / scale) * 100}%`,
                                        background: v === undefined ? 'transparent' : fpsTone(v),
                                        opacity: 0.35 + (0.65 * i) / HISTORY,
                                    }}
                                />
                            );
                        })}
                    </Bars>
                    <Metrics>
                        <div title="Average time between frames">
                            <dt>Frame</dt>
                            <dd>{ms(snapshot?.frameAvg ?? null)}</dd>
                        </div>
                        <div title="Longest frame in the last half second">
                            <dt>Worst</dt>
                            <dd>{ms(snapshot?.frameWorst ?? null)}</dd>
                        </div>
                        <div title="Layout iterations completed per second">
                            <dt>Iter/s</dt>
                            <dd>{snapshot ? compact(snapshot.itersPerSec) : '—'}</dd>
                        </div>
                        <div title="Time spent in layout iterations per frame">
                            <dt>Layout</dt>
                            <dd>{ms(snapshot?.layoutMs ?? null)}</dd>
                        </div>
                        <div title="Time spent pushing node positions to the renderer per frame">
                            <dt>Render</dt>
                            <dd>{ms(snapshot?.renderMs ?? null)}</dd>
                        </div>
                        <div title="JavaScript heap in use (Chromium only)">
                            <dt>Heap</dt>
                            <dd>{snapshot?.heapMb != null ? `${snapshot.heapMb.toFixed(0)} MB` : '—'}</dd>
                        </div>
                    </Metrics>
                </>
            )}
        </Root>
    );
}
