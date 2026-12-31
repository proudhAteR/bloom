import { escapePath, parsePath } from "dot-prop";
import type { JsonContent, JsonValue } from "../models/Contents/JsonContent";
import type { ComputedSelection } from "../models/Selection";

/**
 * Context supplied when expanding a seed definition.
 *
 * Omitting the context keeps all references rooted in the config, including
 * `${petal.name}`. Supplying a context reserves that reference for the petal.
 */
export interface PathContext {
    /** Literal petal name for this read. Required when the definition uses `${petal.name}`. */
    readonly petalName?: string;
}

/**
 * Interprets static and interpolated source paths against one in-memory document.
 *
 * Use {@link read} to retrieve a value in one step. When a seed and its
 * suffix use different contexts, call {@link expand} on each part and pass
 * the combined path to {@link readConcrete}. This prevents characters in an
 * inserted key from being interpreted as a second round of placeholders.
 */
export class ConfigPathResolver {
    /**
     * Creates a path reader for the current effective configuration.
     *
     * @param config The in-memory document. Later reads see values added during
     * computed path materialization.
     */
    public constructor(private readonly config: JsonContent) { }

    /**
     * Reads a static path or expands its placeholders once before lookup.
     *
     * A placeholder selects a literal string key or a nonnegative integer index.
     * The final value keeps its JSON type, even when it contains placeholder text.
     *
     * @param template Source path with optional root-relative references.
     * @param context Optional petal binding for a seed definition.
     * @returns The selected value, or `undefined` for a missing static path.
     * @throws If the path is invalid, a placeholder cannot be resolved, or
     * the expanded path does not exist.
     *
     * @example Read a variant when `theme.variant` is `"italic"`.
     * ```ts
     * const paths = new ConfigPathResolver(config);
     * const theme = paths.read("theme.active.zed.${theme.variant}");
     * ```
     */
    public read(template: string, context?: PathContext): JsonValue | undefined {
        if (!template.includes("${")) return this.config.read(template);

        const path = this.expand(template, context);
        const value = this.lookup(path, template);
        if (value === undefined) {
            throw new TypeError(`Bloom config path '${path}' resolved from '${template}' does not exist.`);
        }
        return value;
    }

    /**
     * Reads a path that has already been expanded.
     *
     * Dot and index syntax still apply. Any `${...}` text introduced by a literal
     * petal name is passed straight to the JSON reader.
     *
     * @param path Concrete path returned by {@link expand}, optionally with a suffix.
     * @returns The selected value, or `undefined` for missing keys and functions
     * such as an inherited `toString`.
     * @throws If the JSON reader rejects the path or document root.
     */
    public readConcrete(path: string): JsonValue | undefined {
        const value = this.config.read(path);
        return typeof value === "function" ? undefined : value;
    }

    /**
     * Resolves placeholders without reading the final destination.
     *
     * Selected string keys are escaped for the JSON path reader. For example,
     * a petal named `night.v2` occupies one segment. The resulting path can
     * still point to a missing value.
     *
     * @param template Whole path or path suffix to expand.
     * @param context Optional binding for `${petal.name}` in a seed definition.
     * @returns A path ready for {@link readConcrete}.
     * @throws If interpolation fails or a required petal name is missing.
     *
     * @example Expand the definition and read its value without a second pass.
     * ```ts
     * const path = paths.expand("profiles.${petal.name}", { petalName: "night.v2" });
     * const profile = paths.readConcrete(path);
     * ```
     */
    public expand(template: string, context?: PathContext): string {
        return this.interpolate(template, key => this.resolveReference(key, template, context));
    }

    /**
     * Lists the references a template would read without looking up their values.
     *
     * Seed registration uses this to detect whether a petal is required before
     * a mapping runs. Unused definitions can refer to choices that are still unset.
     *
     * @param template Source template to inspect.
     * @returns Trimmed references in occurrence order, including repeats.
     * Escaped placeholders are omitted.
     * @throws A {@link TypeError} if the placeholder syntax is malformed.
     */
    public references(template: string): string[] {
        const references: string[] = [];
        this.interpolate(template, key => {
            references.push(key);
            return "";
        });
        return references;
    }

    /**
     * Validates a complete definition before any selector values are available.
     *
     * Substitute a numeric segment so both `items[${index}]` and `items.${key}`
     * can be parsed. Each selector is itself a config path. Actual keys and
     * array bounds are checked only when a read expands the template.
     *
     * @param template Complete source path from a seed or computed definition.
     * @returns The references used to determine context and dependencies.
     * @throws If a placeholder, selector path or static path is malformed or unsafe.
     */
    public validateTemplate(template: string): string[] {
        const references: string[] = [];
        const path = this.interpolate(template, key => {
            references.push(key);
            return "0";
        });
        for (const candidate of [path, ...references]) {
            const segments = parsePath(candidate);
            if (!segments.length || segments.includes("")) {
                throw new TypeError(`Invalid or unsafe path in '${template}'.`);
            }
        }
        return references;
    }

    /**
     * Recognizes a collection path ending in one complete placeholder segment.
     *
     * The selection policy applies only when a single key selects the final
     * value. A suffix, an escaped separator or another placeholder leaves the
     * whole template to ordinary path resolution.
     *
     * @param template Computed source template to inspect without reading the config.
     * @returns The collection and selector paths, or `undefined` for other templates.
     * @throws If placeholder parsing encounters malformed syntax.
     *
     * @example Distinguish a selected profile from one of its fields.
     * ```ts
     * paths.selection("profiles.${selected}"); // { collection: "profiles", selector: "selected" }
     * paths.selection("profiles.${selected}.size"); // undefined
     * ```
     */
    public selection(template: string): ComputedSelection | undefined {
        const references: string[] = [];
        const marker = "\0";
        if (template.includes(marker)) return undefined;
        const path = this.interpolate(template, key => {
            references.push(key);
            return marker;
        });
        if (references.length !== 1 || !path.endsWith("." + marker)) return undefined;

        const collection = path.slice(0, -2);
        // An escaped dot joins key text instead of separating the selector from a collection.
        const trailingSlashes = collection.match(/\\+$/)?.[0].length ?? 0;
        if (!collection || trailingSlashes % 2 !== 0) return undefined;
        return { collection, selector: references[0]! };
    }

    /**
     * Walks placeholders once for expansion, reference discovery and selection detection.
     *
     * @param template Path text to scan. Escaped placeholders pass through unchanged.
     * @param resolve Supplies replacement text for each trimmed reference.
     * @returns The template with each unescaped reference replaced once.
     * @throws If a placeholder is empty, nested or malformed, or the callback fails.
     */
    private interpolate(template: string, resolve: (key: string) => string): string {
        if (!template.includes("${")) return template;

        return template.replace(/\\\$\{[^{}]*\}|\$\{([^{}]*)\}|[{}]/g, (token, key?: string) => {
            if (token.startsWith("\\")) return token;
            const reference = key?.trim();
            if (!reference) throw new TypeError(`Malformed placeholder in '${template}'.`);
            return resolve(reference);
        });
    }

    /**
     * Converts one reference into a safe path segment.
     *
     * Contextual petal names are literal keys. Ordinary selectors come from the
     * config root and cannot request another round of interpolation.
     *
     * @param reference Trimmed key between the placeholder braces.
     * @param template Original path included in lookup errors.
     * @param context Optional binding for the current petal.
     * @returns An escaped string key or the decimal form of a nonnegative safe integer.
     * @throws If the reference is missing, recursive or has an unsupported value.
     */
    private resolveReference(reference: string, template: string, context?: PathContext): string {
        if (context !== undefined && reference === "petal.name") {
            if (!context.petalName?.trim()) throw new TypeError(`Missing petal context in '${template}'.`);
            return escapePath(context.petalName);
        }

        const selector = this.lookup(reference, template);
        if (selector === undefined) {
            throw new TypeError(`Missing reference '${reference}' in '${template}'.`);
        }
        if (typeof selector === "number" && Number.isSafeInteger(selector) && selector >= 0) {
            return String(selector);
        }
        if (typeof selector !== "string" || !selector.trim()) {
            throw new TypeError(
                `Reference '${reference}' in '${template}' must be a nonblank string or a nonnegative integer.`,
            );
        }
        if (selector.includes("${")) {
            throw new TypeError(`Recursive interpolation through '${reference}' in '${template}' is not supported.`);
        }
        return escapePath(selector);
    }

    /**
     * Reads a concrete selector or expanded path while retaining the original
     * template and underlying parser error for diagnostics.
     */
    private lookup(path: string, template: string): JsonValue | undefined {
        try {
            return this.readConcrete(path);
        } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            throw new TypeError(`Invalid path '${path}' in '${template}'. ${reason}`, { cause: error });
        }
    }
}
