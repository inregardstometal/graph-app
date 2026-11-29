import { useId } from 'react';
import { colors } from './theme';

interface Props {
    values: number[];
    width: number;
    height: number;
    label: string;
    /** A solid colour instead of the accent gradient (e.g. to signal a warning) */
    tone?: string;
}

/**
 * Minimal area + line chart, auto-scaled to the values' range
 */
export function Sparkline({ values, width, height, label, tone }: Props) {
    // Unique gradient ids so several sparklines can share a page
    const id = useId();

    if (values.length < 2) {
        return <svg width={width} height={height} aria-hidden="true" />;
    }

    let min = Infinity;
    let max = -Infinity;
    for (const v of values) {
        if (v < min) min = v;
        if (v > max) max = v;
    }
    const span = max - min || 1;
    const points = values.map((v, i) => [
        (i / (values.length - 1)) * width,
        height - 3 - ((v - min) / span) * (height - 6),
    ]);
    const line = points.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join('');
    const [lastX, lastY] = points[points.length - 1];

    return (
        <svg width={width} height={height} aria-label={label}>
            <defs>
                <linearGradient id={`${id}-stroke`} x1="0" x2="1">
                    <stop offset="0%" stopColor={tone ?? colors.accent} />
                    <stop offset="100%" stopColor={tone ?? colors.accent2} />
                </linearGradient>
                <linearGradient id={`${id}-fill`} x1="0" x2="0" y1="0" y2="1">
                    <stop offset="0%" stopColor={tone ?? colors.accent} stopOpacity={0.28} />
                    <stop offset="100%" stopColor={tone ?? colors.accent} stopOpacity={0} />
                </linearGradient>
            </defs>
            <path d={`${line}L${width},${height}L0,${height}Z`} fill={`url(#${id}-fill)`} />
            <path d={line} fill="none" stroke={`url(#${id}-stroke)`} strokeWidth={1.75} strokeLinejoin="round" />
            <circle cx={lastX} cy={lastY} r={3} fill={tone ?? colors.accent2} />
        </svg>
    );
}
