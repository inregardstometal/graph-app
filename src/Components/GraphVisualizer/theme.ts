import { css } from '@emotion/react';

export const colors = {
    bg: '#080a12',
    text: '#e7eaf3',
    muted: '#8a93a8',
    faint: '#5b6378',
    line: 'rgba(255, 255, 255, 0.08)',
    lineStrong: 'rgba(255, 255, 255, 0.14)',
    accent: '#8b9dff',
    accent2: '#d07cff',
    success: '#5ee6a8',
    warning: '#ffc66d',
    danger: '#ff7a8a',
    nodeLow: '#7aa2ff',
    nodeHigh: '#ff6ad5',
    /** Heat ramp for per-node signals: cold → mid → hot */
    heatCold: '#33407a',
    heatMid: '#b25ee0',
    heatHot: '#ffb347',
    heatNone: '#4a5066',
    edge: '#9aa6c7',
};

export const accentGradient = `linear-gradient(135deg, ${colors.accent} 0%, ${colors.accent2} 100%)`;

export const fonts = {
    sans: `'Inter', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif`,
    mono: `'JetBrains Mono', ui-monospace, 'SF Mono', Menlo, Consolas, monospace`,
};

export const radius = {
    sm: '8px',
    md: '12px',
    lg: '18px',
    pill: '999px',
};

/** Frosted glass surface for floating panels */
export const glass = css`
    background: linear-gradient(
        160deg,
        rgba(30, 36, 58, 0.62) 0%,
        rgba(14, 17, 30, 0.58) 100%
    );
    backdrop-filter: blur(18px) saturate(150%);
    -webkit-backdrop-filter: blur(18px) saturate(150%);
    border: 1px solid ${colors.line};
    box-shadow:
        0 18px 50px -12px rgba(0, 0, 0, 0.55),
        inset 0 1px 0 rgba(255, 255, 255, 0.06);
    border-radius: ${radius.lg};
    color: ${colors.text};
`;

export const focusRing = css`
    &:focus-visible {
        outline: 2px solid ${colors.accent};
        outline-offset: 2px;
    }
`;
