/**
 * Maps a seed name to a source path template.
 *
 * Keys are simple identifiers for lookup seeds and destination paths for
 * computed definitions. The containing source determines which rules apply.
 */
export type SeedMap = Readonly<Record<string, string>>;

/**
 * Identifies one petal for a query or mapping in the combined petal list.
 *
 * Two inline entries can share a name. The index selects the local registry
 * while the literal name supplies `${petal.name}` inside a seed template.
 */
export interface PetalContext {
    readonly name: string;
    readonly index: number;
}

/** A name binds contextual templates. An indexed context also selects a config entry's local seeds. */
export type SeedReadContext = string | PetalContext;

/**
 * User-defined templates returned by `bloom peek --seeds`.
 *
 * Keeping global and local declarations separate reveals both sides of a
 * local override. An ordered array preserves repeated inline petal names.
 */
export interface SeedListing {
    /** Templates from the main configuration, excluding bundled definitions. */
    readonly global: SeedMap;
    /** Only petals with at least one local declaration, in configuration order. */
    readonly petals: readonly {
        readonly name: string;
        readonly seeds: SeedMap;
    }[];
}

/** Config entries use array positions. Independently supplied sources can use a name. */
export type SeedScope = number | string;

/**
 * Groups lookup seeds declared together in one scope.
 *
 * The resolver records the origin for duplicate diagnostics. A petal can
 * override a global seed without changing other petals' lookups.
 */
export interface SeedSource {
    /** Names and path templates available within this scope. */
    readonly seeds: SeedMap;
    /** Location of the declarations, such as a config filename or inline petal index. */
    readonly origin: string;
    /** Name of the owning petal. Omit for definitions visible across petals. */
    readonly petal?: string;
    /** Combined array position for config declarations, including repeated names. */
    readonly petalIndex?: number;
}

/**
 * Declares internal values to populate on an effective config clone.
 *
 * Each key is a destination such as `theme.active`. Its template identifies
 * the value to copy into the clone before any query or mapping runs.
 */
export interface ComputedSource {
    /** Destination paths mapped to their source templates. */
    readonly computed: SeedMap;
    /** Source of the internal definitions, normally `config/default-seeds.json`. */
    readonly origin: string;
}

/**
 * Parsed template stored as the value of a registry entry.
 *
 * The registry retains the name and origin. Keeping the references here
 * lets the resolver check context requirements without evaluating selectors.
 */
export interface SeedDefinition {
    /** Source path as declared, retained for expansion and error reporting. */
    readonly template: string;
    /** Unescaped placeholder references in declaration order. */
    readonly references: readonly string[];
    /** Scope used to check for references to other seeds during registration. */
    readonly scope?: SeedScope;
}
