/**
 * Typography tokens (Tailwind CSS v4.3.5 defaults). Font sizes are stored
 * as px at the reference width and emitted in cqi, like spacing; the other
 * values keep their Tailwind units.
 */

export interface FontSizeToken {
  /** Size in px at the reference width (Tailwind rem × 16). */
  size: number;
  /** Default line height for the size, when it has one. */
  lineHeight?: string;
}

export const defaultFontSizeTokens: ReadonlyMap<string, FontSizeToken> = new Map([
  ["xs", { size: 12, lineHeight: "calc(1 / 0.75)" }],
  ["sm", { size: 14, lineHeight: "calc(1.25 / 0.875)" }],
  ["base", { size: 16, lineHeight: "calc(1.5 / 1)" }],
  ["lg", { size: 18, lineHeight: "calc(1.75 / 1.125)" }],
  ["xl", { size: 20, lineHeight: "calc(1.75 / 1.25)" }],
  ["2xl", { size: 24, lineHeight: "calc(2 / 1.5)" }],
  ["3xl", { size: 30, lineHeight: "calc(2.25 / 1.875)" }],
  ["4xl", { size: 36, lineHeight: "calc(2.5 / 2.25)" }],
  ["5xl", { size: 48, lineHeight: "1" }],
  ["6xl", { size: 60, lineHeight: "1" }],
  ["7xl", { size: 72, lineHeight: "1" }],
  ["8xl", { size: 96, lineHeight: "1" }],
  ["9xl", { size: 128, lineHeight: "1" }],
]);

export const defaultFontWeightTokens: ReadonlyMap<string, string> = new Map([
  ["thin", "100"], ["extralight", "200"], ["light", "300"],
  ["normal", "400"], ["medium", "500"], ["semibold", "600"],
  ["bold", "700"], ["extrabold", "800"], ["black", "900"],
]);

export const defaultLetterSpacingTokens: ReadonlyMap<string, string> = new Map([
  ["tighter", "-0.05em"], ["tight", "-0.025em"], ["normal", "0em"],
  ["wide", "0.025em"], ["wider", "0.05em"], ["widest", "0.1em"],
]);

/** Named line heights; `none` is a built-in Tailwind value. */
export const defaultLineHeightTokens: ReadonlyMap<string, string> = new Map([
  ["none", "1"], ["tight", "1.25"], ["snug", "1.375"],
  ["normal", "1.5"], ["relaxed", "1.625"], ["loose", "2"],
]);

/**
 * Tailwind's `--spacing` (0.25rem). Numeric line heights (`leading-7`,
 * `text-xl/7`) use it, so they stay in rem as in Tailwind.
 */
export const lineHeightStepRem = 0.25;
