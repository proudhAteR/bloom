/**
 * Declares an alternative source for a missing seed target.
 *
 * Both paths support interpolation and petal context. Bloom validates both
 * templates when registering the seed and reads the fallback only after the
 * primary path expands successfully and selects a missing value.
 *
 * @example Use each app's defaults for fonts with no custom feature set.
 * ```ts
 * const features: SeedFallback = {
 *     path: "font.${petal.name}.features.${font.face}",
 *     fallback: "font.${petal.name}.features.default",
 * };
 * ```
 */
export interface SeedFallback {
    readonly path: string;
    readonly fallback: string;
}

/** A single source path or a pair of primary and fallback paths. */
export type SeedValue = string | SeedFallback;

/** Maps seed names to their declarations in a global or petal scope. */
export type SeedMap = Readonly<Record<string, SeedValue>>;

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
    /** Each computed destination accepts a single source template. */
    readonly computed: Readonly<Record<string, string>>;
    /** Source of the internal definitions, normally `config/default-seeds.json`. */
    readonly origin: string;
}

/** A validated path with the selectors needed to check its context before a read. */
export interface SeedTemplate {
    /** Source path as declared, retained for expansion and error reporting. */
    readonly template: string;
    /** Unescaped placeholder references in declaration order. */
    readonly references: readonly string[];
}

/** A registered primary template and its optional alternative in the same scope. */
export interface SeedDefinition extends SeedTemplate {
    /** Selected only when the primary target is absent, before reading any suffix. */
    readonly fallback?: SeedTemplate;
    /** Scope used to check for references to other seeds during registration. */
    readonly scope?: SeedScope;
}
