import type { JsonObject } from "./Contents/JsonContent";
import type { SelectionResult } from "./Selection";

/** A named palette definition containing the values mappings can read. */
export type Palette = JsonObject;

/** Palette definitions keyed by literal palette name. */
export type PaletteMap = Record<string, Palette>;

/** A validated palette loaded from one external file. */
export interface PaletteFile {
    /** Literal palette name derived from the filename stem. */
    name: string;
    /** Parsed palette values. */
    palette: Palette;
    /** Absolute path of the palette source file. */
    path: string;
}

/**
 * Combined palette definitions and the outcome of the current selection.
 *
 * The collection is independent of the source files. A ready selection refers
 * to its entry in this collection until materialization makes a separate copy.
 */
export interface ResolvedPalettes {
    /** Inline and external definitions keyed by literal palette name. */
    readonly palettes: PaletteMap;
    /** Selected palette, absent choice or deferred missing-palette diagnostic. */
    readonly selection: SelectionResult<Palette>;
}
