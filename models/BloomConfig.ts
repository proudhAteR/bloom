import type { JsonContent } from "./Contents/JsonContent";
import type { PaletteMap } from "./Palette";
import type { SeedMap } from "./Seed";

export interface BloomConfig {
    theme?: ThemeConfig;
    /** Inline palette definitions. External palettes combine at read time. */
    palettes?: PaletteMap;
    /** Source aliases shared by all petals and context-free queries. */
    seeds?: SeedMap;
    font: FontConfig;
    petals: Petal[];
}

export interface ThemeConfig {
    /** Selected palette name, targeted by `bloom apply -t`. */
    palette?: string;
    /** Selected palette variant, targeted by `bloom apply -v`. */
    variant?: string;
}

export interface Petal {
    name: string;
    path: string;
    /** Leave empty or omit to infer the editor from the path's extension. */
    format?: string;
    /** Local source aliases take precedence over global user seeds in this entry. */
    seeds?: SeedMap;
    mappings: PetalMapping[];
}

/**
 * Connects a value in Bloom's config to a setting in a petal's file.
 *
 * Bloom expands placeholders only in `from`. A leading `active_palette` segment
 * is a contextual seed for `theme.active.<petal.name>`, so a Starship petal
 * can read its palette entry with just `active_palette`. The destination editor
 * interprets `to` according to the petal's format and validates the selected
 * value.
 *
 * @example Use the active palette to select a Starship setting.
 * ```ts
 * const mapping: PetalMapping = {
 *   from: "active_palette",
 *   to: "palette",
 * };
 * ```
 */
export interface PetalMapping {
    /** A static or interpolated path relative to the root of Bloom's config. */
    from: string;
    /** A field path or setting name in the destination file. */
    to: string;
}

export interface FontConfig {
    face: string;
    size: number;
}

/** A validated petal loaded from one external file. */
export interface PetalFile {
    /** Literal petal name derived from the filename stem. */
    name: string;
    /** Parsed petal definition, including the derived name. */
    petal: Petal;
    /** Absolute path of the petal source file. */
    path: string;
}

/** Combined petals and their declaration sites, kept separate from the JSON data. */
export interface ResolvedPetals {
    /** Isolated document containing inline entries followed by external petals. */
    readonly content: JsonContent;
    /** One location per array entry, including blank starters and repeated names. */
    readonly origins: readonly string[];
}

export type PetalFormat = "json" | "toml" | "ghostty" | "shell";
