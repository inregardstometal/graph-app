import type { ReactNode, SVGProps } from 'react';

/** Minimal stroke icon set (24×24 grid) so we don't need an icon dependency */
const Icon = ({ children, ...props }: SVGProps<SVGSVGElement> & { children: ReactNode }) => (
    <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        {...props}
    >
        {children}
    </svg>
);

export const PlayIcon = () => (
    <Icon><path d="M7 4.5v15l12-7.5z" fill="currentColor" /></Icon>
);

export const PauseIcon = () => (
    <Icon>
        <rect x="6" y="4.5" width="4" height="15" rx="1" fill="currentColor" />
        <rect x="14" y="4.5" width="4" height="15" rx="1" fill="currentColor" />
    </Icon>
);

export const StepIcon = () => (
    <Icon>
        <path d="M5 5v14l9-7z" />
        <path d="M18 5v14" />
    </Icon>
);

export const FastForwardIcon = () => (
    <Icon>
        <path d="M3 5v14l8.5-7z" />
        <path d="M12.5 5v14L21 12z" />
    </Icon>
);

export const ZapIcon = () => (
    <Icon><path d="M13 2 4 14h7l-1 8 9-12h-7z" /></Icon>
);

export const ShuffleIcon = () => (
    <Icon>
        <path d="M16 3h5v5" />
        <path d="M4 20 21 3" />
        <path d="M21 16v5h-5" />
        <path d="m15 15 6 6" />
        <path d="M4 4l5 5" />
    </Icon>
);

export const GridIcon = () => (
    <Icon>
        <rect x="4" y="4" width="6" height="6" rx="1" />
        <rect x="14" y="4" width="6" height="6" rx="1" />
        <rect x="4" y="14" width="6" height="6" rx="1" />
        <rect x="14" y="14" width="6" height="6" rx="1" />
    </Icon>
);

export const FitIcon = () => (
    <Icon>
        <path d="M4 9V5a1 1 0 0 1 1-1h4" />
        <path d="M15 4h4a1 1 0 0 1 1 1v4" />
        <path d="M20 15v4a1 1 0 0 1-1 1h-4" />
        <path d="M9 20H5a1 1 0 0 1-1-1v-4" />
    </Icon>
);

export const FlameIcon = () => (
    <Icon>
        <path d="M12 3c1 3.5 5 5.5 5 10a5 5 0 0 1-10 0c0-2 1-3.5 2-4.5 0 2 1 3 2 3 0-3-1-5.5 1-8.5z" />
    </Icon>
);

export const ChevronIcon = ({ open }: { open: boolean }) => (
    <Icon
        width={14}
        height={14}
        style={{ transition: 'transform 160ms ease', transform: open ? 'rotate(90deg)' : 'none' }}
    >
        <path d="m9 6 6 6-6 6" />
    </Icon>
);

export const SparkIcon = () => (
    <Icon>
        <circle cx="6" cy="7" r="2.2" />
        <circle cx="18" cy="6" r="2.2" />
        <circle cx="12" cy="17" r="2.2" />
        <path d="M8 7.6 15.8 6.4M7.2 8.9l3.6 6.2M16.9 8l-3.8 7.1" />
    </Icon>
);

export const PanelIcon = () => (
    <Icon>
        <rect x="3.5" y="4" width="17" height="16" rx="2" />
        <path d="M14.5 4v16" />
    </Icon>
);

export const InfinityIcon = () => (
    <Icon>
        <path d="M12 12c-2-2.67-4-4-6-4a4 4 0 1 0 0 8c2 0 4-1.33 6-4Zm0 0c2 2.67 4 4 6 4a4 4 0 0 0 0-8c-2 0-4 1.33-6 4Z" />
    </Icon>
);

export const CheckIcon = () => (
    <Icon width={10} height={10} strokeWidth={3.5}>
        <path d="M5 12.5 10 17 19 7" />
    </Icon>
);

export const GaugeIcon = () => (
    <Icon width={14} height={14}>
        <path d="M12 14l4-4" />
        <path d="M3.34 19a10 10 0 1 1 17.32 0" />
    </Icon>
);

export const SpeedIcon = () => (
    <Icon>
        <path d="M4.5 17a8.5 8.5 0 1 1 15 0" />
        <path d="m12 13 4-5" />
    </Icon>
);
