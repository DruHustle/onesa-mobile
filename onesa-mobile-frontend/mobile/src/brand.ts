/**
 * Onesa product lockup: [mark] onesa mobile (owner standard, 2026-12-11).
 * The same proportions as the website's public/brand/onesa-lockup.css:
 * the product name is 44% of the wordmark and shares its baseline, and the
 * mark is about the wordmark's height. All sizes derive from one font size.
 */
export const lockup = {
  name: "Onesa Mobile",
  word: "onesa",
  product: "mobile",
  productRatio: 0.44,
  wordTracking: -0.03,
  productGap: 0.28,
  markGap: 0.3,
  markWidth: 0.96,
  markHeight: 0.92,
  barWidth: 0.21,
  barGap: 0.1,
  barRadius: 0.1,
  barHeights: [0.44, 0.7, 1] as const,
  /** Text size grows with the device setting up to this factor; a logotype is exempt from text resize. */
  maxScale: 1.25,
  tones: {
    dark: { ink: "#FFFFFF", product: "#DBEBDF", mark: "#C7F5B5", background: "#001A33" },
    light: { ink: "#001A33", product: "#006F53", mark: "#001A33", background: "#F8F9F5" },
  },
} as const;

export type LockupTone = keyof typeof lockup.tones;

export function lockupMetrics(size: number, fontScale = 1) {
  const s = size * Math.min(Math.max(fontScale, 1), lockup.maxScale);
  const markHeight = s * lockup.markHeight;
  return {
    wordSize: s,
    productSize: s * lockup.productRatio,
    letterSpacing: s * lockup.wordTracking,
    productGap: s * lockup.productGap,
    markGap: s * lockup.markGap,
    markWidth: s * lockup.markWidth,
    markHeight,
    barWidth: s * lockup.barWidth,
    barGap: s * lockup.barGap,
    barRadius: s * lockup.barRadius,
    barHeights: lockup.barHeights.map((ratio) => markHeight * ratio),
  };
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** WCAG 2 contrast ratio between two #RRGGBB colours. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}
