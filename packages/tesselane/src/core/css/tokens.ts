/**
 * Theme Tokens: the base values utilities resolve to. Projects override
 * them with `css.utilities` in `tesselane.config.ts` (see theme.ts); nothing
 * here needs to be edited in node_modules.
 */
export {
  colorPalette as defaultColorPalette,
  tailwindColorLicense,
} from "../css-color-palette.js";

export interface SpacingTokens {
  /** Column inline size (px) at which `p-1` equals `baseStep` px. */
  referenceWidth: number;
  /** Pixel size of one spacing step at the reference width. */
  baseStep: number;
}

/** 1280px column, 4px step: `p-1` is 0.3125cqi (4px at 1280px). */
export const defaultSpacingTokens: Readonly<SpacingTokens> = {
  referenceWidth: 1280,
  baseStep: 4,
};

/** Tailwind CSS v4 radius scale. */
export const defaultRadiusTokens: ReadonlyMap<string, string> = new Map([
  ["none", "0"], ["xs", "0.125rem"], ["sm", "0.25rem"],
  ["md", "0.375rem"], ["lg", "0.5rem"], ["xl", "0.75rem"],
  ["2xl", "1rem"], ["3xl", "1.5rem"], ["4xl", "2rem"],
  ["full", "calc(infinity * 1px)"],
]);

/** Value of bare `rounded`. */
export const defaultRadius = "0.25rem";
