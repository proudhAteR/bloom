/**
 * Identifies the two paths in a direct collection selection before reading any data.
 *
 * For `palettes.${theme.palette}`, the collection is `palettes` and the
 * selector is `theme.palette`. The selector's value supplies the literal key.
 */
export interface ComputedSelection {
    /** Path to the object containing the named choices. */
    readonly collection: string;
    /** Root-relative path inside the placeholder, with surrounding whitespace removed. */
    readonly selector: string;
}

/**
 * Describes the outcome of resolving one optional name.
 *
 * A `ready` result carries the value, including a possible `null`. An `absent`
 * result leaves the computed destination unset. An `unavailable` result
 * carries the diagnostic to report when a dependent path is read.
 *
 * @typeParam T The type of the selected value on success.
 */
export type SelectionResult<T> =
    | { readonly state: "ready"; readonly value: T }
    | { readonly state: "absent" }
    | { readonly state: "unavailable"; readonly reason: string };
