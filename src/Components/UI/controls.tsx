import styled from '@emotion/styled';
import { useId, useState, type CSSProperties, type ReactNode } from 'react';
import { colors, fonts, radius, accentGradient, focusRing } from './theme';
import { ChevronIcon } from './icons';

/*
    SLIDER
*/

const SLIDER_RESOLUTION = 1000;

/** Numeric slider definition */
export interface ParamSpec {
    label: string;
    min: number;
    max: number;
    step?: number;
    /** Map the slider logarithmically, for values spanning orders of magnitude */
    log?: boolean;
    hint: string;
    format?: (v: number) => string;
}

const toPosition = (value: number, { min, max, log }: ParamSpec) =>
    log
        ? (Math.log(value / min) / Math.log(max / min)) * SLIDER_RESOLUTION
        : ((value - min) / (max - min)) * SLIDER_RESOLUTION;

const fromPosition = (pos: number, { min, max, log, step }: ParamSpec) => {
    const t = pos / SLIDER_RESOLUTION;
    const raw = log ? min * Math.pow(max / min, t) : min + t * (max - min);
    if (step) {
        return Math.min(max, Math.max(min, Math.round(raw / step) * step));
    }
    // Keep log values tidy at 3 significant figures
    return Number(raw.toPrecision(3));
};

const FieldRow = styled.div`
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 8px;
    margin-bottom: 6px;
`;

const Label = styled.label`
    font-size: 12.5px;
    color: ${colors.muted};
    cursor: help;
    user-select: none;
`;

const Value = styled.span`
    font-family: ${fonts.mono};
    font-size: 11.5px;
    color: ${colors.text};
    font-variant-numeric: tabular-nums;
    padding: 1px 6px;
    border-radius: 6px;
    background: rgba(255, 255, 255, 0.05);
`;

export const Range = styled.input`
    --pct: 50%;
    appearance: none;
    -webkit-appearance: none;
    width: 100%;
    height: 18px;
    background: transparent;
    cursor: pointer;
    margin: 0;
    ${focusRing}

    &::-webkit-slider-runnable-track {
        height: 4px;
        border-radius: 4px;
        background: linear-gradient(
            90deg,
            ${colors.accent} 0%,
            ${colors.accent2} var(--pct),
            rgba(255, 255, 255, 0.1) var(--pct)
        );
    }
    &::-moz-range-track {
        height: 4px;
        border-radius: 4px;
        background: rgba(255, 255, 255, 0.1);
    }
    &::-moz-range-progress {
        height: 4px;
        border-radius: 4px;
        background: ${accentGradient};
    }
    &::-webkit-slider-thumb {
        -webkit-appearance: none;
        width: 14px;
        height: 14px;
        margin-top: -5px;
        border-radius: 50%;
        background: #fff;
        box-shadow: 0 0 0 4px rgba(139, 157, 255, 0.25), 0 2px 6px rgba(0, 0, 0, 0.4);
        transition: box-shadow 120ms ease;
    }
    &::-moz-range-thumb {
        width: 14px;
        height: 14px;
        border: none;
        border-radius: 50%;
        background: #fff;
        box-shadow: 0 0 0 4px rgba(139, 157, 255, 0.25), 0 2px 6px rgba(0, 0, 0, 0.4);
    }
    &:hover::-webkit-slider-thumb,
    &:active::-webkit-slider-thumb {
        box-shadow: 0 0 0 6px rgba(139, 157, 255, 0.35), 0 2px 6px rgba(0, 0, 0, 0.4);
    }
    &:disabled {
        opacity: 0.4;
        cursor: not-allowed;
    }
`;

const Field = styled.div`
    margin-bottom: 14px;
`;

interface SliderProps {
    spec: ParamSpec;
    value: number;
    defaultValue?: number;
    disabled?: boolean;
    onChange: (value: number) => void;
}

export function Slider({ spec, value, defaultValue, disabled, onChange }: SliderProps) {
    const id = useId();
    const position = Math.min(SLIDER_RESOLUTION, Math.max(0, toPosition(value, spec)));
    const resetHint = defaultValue !== undefined ? '\nDouble-click to reset.' : '';

    return (
        <Field>
            <FieldRow>
                <Label htmlFor={id} title={spec.hint + resetHint}>
                    {spec.label}
                </Label>
                <Value>{spec.format ? spec.format(value) : value}</Value>
            </FieldRow>
            <Range
                id={id}
                type="range"
                min={0}
                max={SLIDER_RESOLUTION}
                step={1}
                value={position}
                disabled={disabled}
                style={{ '--pct': `${(position / SLIDER_RESOLUTION) * 100}%` } as CSSProperties}
                onChange={(e) => onChange(fromPosition(e.target.valueAsNumber, spec))}
                onDoubleClick={() => defaultValue !== undefined && onChange(defaultValue)}
            />
        </Field>
    );
}

/*
    TOGGLE
*/

const ToggleRow = styled.label`
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 14px;
    font-size: 12.5px;
    color: ${colors.muted};
    cursor: pointer;
    user-select: none;
`;

const Switch = styled.span<{ isOn: boolean }>`
    position: relative;
    flex-shrink: 0;
    width: 34px;
    height: 20px;
    border-radius: ${radius.pill};
    background: ${(p) => (p.isOn ? accentGradient : 'rgba(255, 255, 255, 0.12)')};
    transition: background 160ms ease;

    &::after {
        content: '';
        position: absolute;
        top: 3px;
        left: ${(p) => (p.isOn ? '17px' : '3px')};
        width: 14px;
        height: 14px;
        border-radius: 50%;
        background: #fff;
        box-shadow: 0 1px 3px rgba(0, 0, 0, 0.4);
        transition: left 160ms ease;
    }
`;

const HiddenCheckbox = styled.input`
    position: absolute;
    opacity: 0;
    width: 0;
    height: 0;
    &:focus-visible + span {
        outline: 2px solid ${colors.accent};
        outline-offset: 2px;
    }
`;

interface ToggleProps {
    label: string;
    hint?: string;
    checked: boolean;
    onChange: (checked: boolean) => void;
}

export function Toggle({ label, hint, checked, onChange }: ToggleProps) {
    return (
        <ToggleRow title={hint}>
            {label}
            <span style={{ position: 'relative', display: 'inline-flex' }}>
                <HiddenCheckbox
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => onChange(e.target.checked)}
                />
                <Switch isOn={checked} />
            </span>
        </ToggleRow>
    );
}

/*
    SEGMENTED CONTROL
*/

const SegmentGroup = styled.div`
    display: flex;
    padding: 3px;
    gap: 3px;
    border-radius: ${radius.md};
    background: rgba(0, 0, 0, 0.25);
    border: 1px solid ${colors.line};
    margin-bottom: 14px;
`;

const Segment = styled.button<{ active: boolean }>`
    flex: 1;
    padding: 7px 8px;
    border: none;
    border-radius: 9px;
    font: 500 12.5px ${fonts.sans};
    color: ${(p) => (p.active ? '#fff' : colors.muted)};
    background: ${(p) => (p.active ? 'rgba(139, 157, 255, 0.22)' : 'transparent')};
    box-shadow: ${(p) => (p.active ? 'inset 0 0 0 1px rgba(139, 157, 255, 0.45)' : 'none')};
    cursor: pointer;
    transition: all 140ms ease;
    ${focusRing}

    &:hover {
        color: #fff;
    }
`;

interface SegmentedProps<T extends string> {
    options: { value: T; label: string; hint?: string }[];
    value: T;
    onChange: (value: T) => void;
}

export function Segmented<T extends string>({ options, value, onChange }: SegmentedProps<T>) {
    return (
        <SegmentGroup role="radiogroup">
            {options.map((o) => (
                <Segment
                    key={o.value}
                    type="button"
                    role="radio"
                    aria-checked={o.value === value}
                    active={o.value === value}
                    title={o.hint}
                    onClick={() => onChange(o.value)}
                >
                    {o.label}
                </Segment>
            ))}
        </SegmentGroup>
    );
}

/*
    SELECT
*/

export const Select = styled.select`
    width: 100%;
    appearance: none;
    padding: 9px 32px 9px 12px;
    border-radius: ${radius.md};
    border: 1px solid ${colors.line};
    background:
        url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%238a93a8' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E")
            no-repeat right 12px center,
        rgba(0, 0, 0, 0.25);
    color: ${colors.text};
    font: 500 13px ${fonts.sans};
    cursor: pointer;
    margin-bottom: 14px;
    ${focusRing}

    option {
        background: #161a2b;
        color: ${colors.text};
    }
`;

/*
    SECTION
*/

const SectionRoot = styled.section`
    border-top: 1px solid ${colors.line};
    &:first-of-type {
        border-top: none;
    }
`;

const SectionHeader = styled.button`
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 14px 0 12px;
    border: none;
    background: none;
    color: ${colors.text};
    font: 600 11px ${fonts.sans};
    letter-spacing: 0.08em;
    text-transform: uppercase;
    cursor: pointer;
    ${focusRing}

    svg {
        color: ${colors.faint};
    }
    .aside {
        margin-left: auto;
        font-weight: 500;
        letter-spacing: 0;
        text-transform: none;
        color: ${colors.faint};
    }
`;

const SectionBody = styled.div`
    padding-bottom: 4px;
`;

interface SectionProps {
    title: string;
    aside?: ReactNode;
    defaultOpen?: boolean;
    children: ReactNode;
}

export function Section({ title, aside, defaultOpen = true, children }: SectionProps) {
    const [open, setOpen] = useState(defaultOpen);
    return (
        <SectionRoot>
            <SectionHeader type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
                <ChevronIcon open={open} />
                <span>{title}</span>
                {aside && <span className="aside">{aside}</span>}
            </SectionHeader>
            {open && <SectionBody>{children}</SectionBody>}
        </SectionRoot>
    );
}

/*
    BUTTONS
*/

export const Button = styled.button<{ variant?: 'primary' | 'ghost' }>`
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 9px 14px;
    border-radius: ${radius.md};
    font: 600 13px ${fonts.sans};
    cursor: pointer;
    transition: transform 120ms ease, filter 120ms ease, background 120ms ease;
    ${focusRing}

    ${(p) =>
        p.variant === 'primary'
            ? `
        border: none;
        color: #0b0d18;
        background: ${accentGradient};
        box-shadow: 0 6px 20px -6px rgba(208, 124, 255, 0.6);
        &:hover { filter: brightness(1.08); }
    `
            : `
        border: 1px solid ${colors.line};
        color: ${colors.text};
        background: rgba(255, 255, 255, 0.04);
        &:hover { background: rgba(255, 255, 255, 0.09); }
    `}

    &:active {
        transform: translateY(1px) scale(0.98);
    }
    &:disabled {
        opacity: 0.4;
        cursor: not-allowed;
    }
`;

export const IconButton = styled.button<{ active?: boolean; dim?: number }>`
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: ${(p) => p.dim ?? 40}px;
    height: ${(p) => p.dim ?? 40}px;
    border-radius: ${radius.md};
    border: 1px solid ${(p) => (p.active ? 'rgba(139, 157, 255, 0.5)' : 'transparent')};
    background: ${(p) => (p.active ? 'rgba(139, 157, 255, 0.18)' : 'transparent')};
    color: ${colors.text};
    cursor: pointer;
    transition: background 120ms ease, transform 120ms ease;
    ${focusRing}

    &:hover {
        background: rgba(255, 255, 255, 0.08);
    }
    &:active {
        transform: scale(0.94);
    }
    &:disabled {
        opacity: 0.35;
        cursor: not-allowed;
    }
`;

export const Hint = styled.p`
    margin: -4px 0 14px;
    font-size: 11.5px;
    line-height: 1.45;
    color: ${colors.faint};
`;

export const Kbd = styled.kbd`
    font-family: ${fonts.mono};
    font-size: 10.5px;
    padding: 1px 5px;
    border-radius: 5px;
    border: 1px solid ${colors.lineStrong};
    background: rgba(255, 255, 255, 0.05);
    color: ${colors.muted};
`;
