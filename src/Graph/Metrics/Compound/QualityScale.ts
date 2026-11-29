/**
 * Maps a raw metric value onto a quality in [0, 1], where 1 is best, so
 * metrics with different units and directions can be averaged.
 */
export interface QualityScale {
    /** Short formula for display, e.g. "1 / (1 + x / 0.015)" */
    readonly label: string;
    toQuality(x: number): number;
}

const clamp01 = (q: number) => (q < 0 ? 0 : q > 1 ? 1 : q);

/** Ready-made scaling functions */
export const QualityScales = {
    /** For values already in [0, 1] where higher is better */
    identity: (): QualityScale => ({ label: 'x', toQuality: (x) => clamp01(x) }),

    /** For values in [0, 1] where lower is better */
    complement: (): QualityScale => ({ label: '1 − x', toQuality: (x) => clamp01(1 - x) }),

    /**
     * For unbounded values ≥ 0 where lower is better, with a long tail:
     * 1 at 0, ½ at `halfAt`, and still distinguishing large values.
     */
    hyperbolic: (halfAt: number): QualityScale => ({
        label: `1 / (1 + x / ${halfAt})`,
        toQuality: (x) => clamp01(1 / (1 + Math.max(0, x) / halfAt)),
    }),

    /** For unbounded values ≥ 0 where lower is better, halving every `halfLife` */
    exponential: (halfLife: number): QualityScale => ({
        label: `2^(−x / ${halfLife})`,
        toQuality: (x) => clamp01(2 ** (-Math.max(0, x) / halfLife)),
    }),

    /**
     * For values in [0, 1] where higher is better. Exponents below 1 lift low
     * values, for metrics that rarely get near 1 even on good layouts.
     */
    power: (exponent: number): QualityScale => ({
        label: `x^${exponent}`,
        toQuality: (x) => clamp01(Math.max(0, x) ** exponent),
    }),

    /** S-curve through ½ at `mid`; negative `width` for lower-is-better */
    logistic: (mid: number, width: number): QualityScale => ({
        label: `σ((x − ${mid}) / ${width})`,
        toQuality: (x) => 1 / (1 + Math.exp(-(x - mid) / width)),
    }),
};
