import styled from '@emotion/styled';
import type { CSSProperties } from 'react';
import { colors, fonts } from '../../UI/theme';
import { Range } from '../../UI/controls';
import { SpeedIcon } from '../../UI/icons';
import { DEFAULT_SPEED, formatSpeed, nearestStop, speedStops } from './playback';

const Wrap = styled.div<{ dim: boolean }>`
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 6px 0 8px;
    color: ${colors.muted};
    opacity: ${(p) => (p.dim ? 0.45 : 1)};
    transition: opacity 160ms ease;

    input {
        width: 92px;
    }
`;

/** Click to return to normal speed */
const Readout = styled.button<{ normal: boolean }>`
    min-width: 46px;
    padding: 3px 6px;
    border: none;
    border-radius: 6px;
    font-family: ${fonts.mono};
    font-size: 12px;
    text-align: right;
    color: ${(p) => (p.normal ? colors.muted : colors.text)};
    background: ${(p) => (p.normal ? 'transparent' : 'rgba(139, 157, 255, 0.14)')};
    cursor: pointer;

    &:hover {
        background: rgba(255, 255, 255, 0.08);
    }
    &:focus-visible {
        outline: 2px solid ${colors.accent};
        outline-offset: 1px;
    }
`;

interface Props {
    speed: number;
    /** Solve ignores the playback speed */
    dim?: boolean;
    onChange: (speed: number) => void;
}

export function SpeedControl({ speed, dim = false, onChange }: Props) {
    const index = nearestStop(speed);
    const pct = (index / (speedStops.length - 1)) * 100;
    const normal = speed === DEFAULT_SPEED;

    return (
        <Wrap dim={dim} title={'Playback speed  ([ slower, ] faster)\nBelow 1× nodes glide between iterations.'}>
            <SpeedIcon />
            <Range
                type="range"
                aria-label="Playback speed"
                aria-valuetext={formatSpeed(speed)}
                min={0}
                max={speedStops.length - 1}
                step={1}
                value={index}
                style={{ '--pct': `${pct}%` } as CSSProperties}
                onChange={(e) => onChange(speedStops[e.target.valueAsNumber])}
                onDoubleClick={() => onChange(DEFAULT_SPEED)}
            />
            <Readout
                type="button"
                normal={normal}
                onClick={() => onChange(DEFAULT_SPEED)}
                title="Reset to normal speed"
                aria-label={`Playback speed ${formatSpeed(speed)}, reset to normal`}
            >
                {formatSpeed(speed)}
            </Readout>
        </Wrap>
    );
}
