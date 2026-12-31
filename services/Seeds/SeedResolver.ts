import { parsePath } from "dot-prop";
import type { JsonContent, JsonValue } from "../../models/Contents/JsonContent";
import type { Definition } from "../../models/Definition";
import type { ComputedSource, PetalContext, SeedDefinition, SeedReadContext, SeedScope, SeedSource, SeedTemplate, SeedValue } from "../../models/Seed";
import type { ComputedSelection, SelectionResult } from "../../models/Selection";
import { isNonEmptyString, isRecord, isSeedValue } from "../../utils/validation";
import { ConfigPathResolver } from "../ConfigPathResolver";
import { DefinitionRegistry } from "../Definitions/DefinitionRegistry";

type Registry = DefinitionRegistry<SeedDefinition>;
/**
 * Optional policy for a direct collection selection. Returning `undefined`
 * delegates the lookup to the regular computed path reader.
 */
type Select = (selection: ComputedSelection) => SelectionResult<JsonValue> | undefined;

/**
 * Resolves computed paths and named seeds for a single effective config.
 *
 * Construct the resolver with a separate in-memory clone, call {@link materialize}
 * once, then use {@link readPath} for queries and {@link readMapping} for mappings.
 * Computed values become part of the clone. A seed expands only when a read
 * uses its name, so each petal can use a different key.
 *
 * @example Define a computed profile and a seed for each petal's settings.
 * ```ts
 * const config = new JsonContent("effective", {
 *     selected: "work",
 *     profiles: { work: { zed: { size: 14 } } },
 * }, new ArrayBuffer(0));
 * const resolver = new SeedResolver(
 *     config,
 *     [{ origin: "defaults", seeds: { settings: "profile.current.${petal.name}" } }],
 *     [{ origin: "defaults", computed: { "profile.current": "profiles.${selected}" } }],
 * );
 * resolver.materialize();
 * const size = resolver.readPath("settings.size", "zed"); // 14
 * ```
 */
export class SeedResolver {
    private readonly paths: ConfigPathResolver;
    private readonly globals = this.createRegistry("seed");
    private readonly locals = new Map<SeedScope, Registry>();
    private readonly computed = this.createRegistry("computed path");
    private readonly unavailable = new Map<string, string>();

    /**
     * Registers definitions and checks their references before any reads.
     *
     * Definitions are copied into separate registries for computed paths,
     * global seeds and each petal's seeds. Registration inspects placeholder
     * syntax without requiring the referenced settings to exist yet.
     *
     * @param config Effective config clone that will receive computed values.
     * @param sources Global and petal-specific seed declarations with origins.
     * @param computedSources Internal paths to populate during {@link materialize}.
     * @throws A {@link TypeError} for invalid declarations, duplicate names
     * within a scope, malformed placeholders or direct seed chains.
     */
    public constructor(private readonly config: JsonContent, sources: readonly SeedSource[] = [], computedSources: readonly ComputedSource[] = []) {
        this.paths = new ConfigPathResolver(config);
        for (const source of sources) this.register(source);
        for (const source of computedSources) this.register(source);
        this.validateReferences();
    }

    /**
     * Populates computed paths on the effective clone in declaration order.
     *
     * A ready selection supplies its value directly. An absent selection leaves
     * the destination unset. An unavailable selection records a diagnostic for
     * reads of the destination or source template, allowing unrelated queries
     * to proceed. A saved destination is rejected even when its value is `null`
     * or no selection has been made.
     *
     * Each selected value is deep-cloned before insertion. If a later definition
     * fails, discard the partially populated clone. This method never writes a file.
     *
     * @param select Optional policy called for a direct collection selection.
     * Return `undefined` to use normal path resolution. Returning `absent`
     * instead skips the destination entirely.
     * @throws If a destination already exists, a source cannot be resolved,
     * the selection policy fails or the destination cannot be written.
     *
     * @example Skip an unset profile and delegate other lookups to the path reader.
     * ```ts
     * resolver.materialize(({ collection, selector }) => {
     *     if (collection !== "profiles" || selector !== "selected") return undefined;
     *     if (config.read(selector) === undefined) return { state: "absent" };
     *     return undefined;
     * });
     * ```
     */
    public materialize(select?: Select): void {
        for (const { name, origin, value: { template } } of this.computed.entries()) {
            if (this.config.read(name) !== undefined) {
                throw new TypeError(`Computed path '${name}' from '${origin}' is already defined.`);
            }

            const selection = this.paths.selection(template);
            const result = selection ? select?.(selection) : undefined;
            if (result?.state === "absent") continue;
            if (result?.state === "unavailable") {
                this.unavailable.set(name, result.reason);
                this.unavailable.set(template, result.reason);
                continue;
            }

            const value = result?.state === "ready" ? result.value : this.readComputed(template, selection);
            if (value !== undefined && typeof value !== "function") this.config.set(name, structuredClone(value));
        }
    }

    /**
     * Reads a computed source when no domain policy supplied a result.
     *
     * For a direct selection, look up the literal own key first. This preserves
     * names containing dots, brackets or placeholder text. Other templates and
     * unresolved selections use the usual interpolation rules and diagnostics.
     *
     * @param template Original computed source path.
     * @param selection Parsed collection and selector for a direct selection.
     * @returns The source value before cloning, or `undefined` for a missing static path.
     * @throws If path traversal or interpolation fails.
     */
    private readComputed(template: string, selection?: ComputedSelection): JsonValue | undefined {
        if (selection) {
            const collection = this.paths.readConcrete(selection.collection);
            const key = this.paths.readConcrete(selection.selector);
            if (isRecord(collection) && isNonEmptyString(key) && Object.hasOwn(collection, key)) {
                return collection[key];
            }
        }
        return this.paths.read(template);
    }

    /**
     * Reads a path after resolving at most one leading seed name.
     *
     * A petal's local seed takes precedence over the global seed of the same
     * name. If either template references `${petal.name}`, the seed is inactive
     * without a petal and Bloom reads the original path as ordinary config
     * data. Only a whole leading segment matches, so a seed named `font`
     * cannot capture `font_size`.
     *
     * @param path Static or interpolated query or mapping source.
     * @param context Petal name for contextual templates or the combined petal
     * entry for local overrides. Omit for a context-free query.
     * @returns The selected JSON value, or `undefined` for a missing static
     * path or an absent petal entry in a contextual lookup.
     * @throws If interpolation fails, both seed targets are missing or a read
     * depends on an unavailable computed value. Seed failures include the
     * seed name, origin and declared templates.
     *
     * @example Read the selected variant for the Zed petal.
     * ```ts
     * const theme = resolver.readPath("active_palette.${theme.variant}", "zed");
     * ```
     */
    public readPath(path: string, context?: SeedReadContext): JsonValue | undefined {
        return this.lookup(path, context, false);
    }

    /**
     * Resolves a required mapping source for one entry in the combined petal list.
     *
     * The index selects the local aliases and the name binds `${petal.name}`.
     * Missing static children fail here so diagnostics retain the seed template
     * and its declaration site. JSON `null` is a valid mapping value.
     *
     * @param path Source from the mapping's `from` field.
     * @param context Name and original array index of the declaring petal.
     * @returns The selected value before the caller copies it for editing.
     * @throws If the path is absent, invalid or depends on an unavailable selection.
     *
     * @example Resolve the first entry's local font settings.
     * ```ts
     * const features = resolver.readMapping("features", { name: "zed", index: 0 });
     * ```
     */
    public readMapping(path: string, context: PetalContext): JsonValue {
        return this.lookup(path, context, true);
    }

    /**
     * Expands the leading seed in the selected scope for both queries and mappings.
     *
     * A query can preview the same local value as a mapping. Only a required
     * mapping turns a missing static child into an error inside the seed's
     * diagnostic context. Failed interpolations always raise an error.
     *
     * @param path Original source path, including any suffix.
     * @param context Optional petal binding for this read alone.
     * @param required Whether a missing value would prevent a destination edit.
     * @returns The selected JSON value or `undefined` for an optional static miss.
     * @throws If expansion fails or a required value is missing.
     */
    private lookup(path: string, context: PetalContext, required: true): JsonValue;
    private lookup(path: string, context: SeedReadContext | undefined, required: false): JsonValue | undefined;
    private lookup(path: string, context: SeedReadContext | undefined, required: boolean): JsonValue | undefined {
        const indexed = typeof context === "object";
        const petalName = indexed ? context.name : context;
        const scope = indexed && this.locals.has(context.index) ? context.index : petalName;
        const name = this.leadingName(path);
        let seed = name ? this.find(name, scope) : undefined;
        const contextual = seed?.value.references.includes("petal.name")
            || seed?.value.fallback?.references.includes("petal.name");
        if (!petalName?.trim() && contextual) seed = undefined;

        try {
            if (!seed) this.checkTemplate(path);
            const value = seed
                ? this.readSeed(seed.value, path.slice(seed.name.length), petalName)
                : this.paths.read(path);
            if (required && value === undefined) {
                throw new TypeError(`Bloom config path '${path}' does not exist.`);
            }
            return value;
        } catch (error) {
            if (!seed) throw error;
            const reason = error instanceof Error ? error.message : String(error);
            const { template, fallback } = seed.value;
            const alternative = fallback ? ` with fallback '${fallback.template}'` : "";
            throw new TypeError(
                `Seed '${seed.name}' from '${seed.origin}' using '${template}'${alternative}: ${reason}`,
                { cause: error },
            );
        }
    }

    /**
     * Expands a template and reads its target without interpreting absence.
     *
     * @param source Primary or fallback template validated during registration.
     * @param petalName Literal key to bind inside the template for this read.
     * @returns The expanded path and its value, including `undefined` for a miss.
     * @throws If a selector is missing or invalid, or the path depends on an
     * unavailable computed value. These failures stop resolution immediately.
     */
    private target(source: SeedTemplate, petalName?: string) {
        this.checkTemplate(source.template, source.references);
        const path = this.paths.expand(source.template, { petalName });
        this.assertAvailable(path);
        return { path, value: this.paths.readConcrete(path) };
    }

    /**
     * Selects the primary target or, only when absent, its fallback.
     *
     * Every JSON value, including `null`, selects the entire primary target.
     * A missing child of that target cannot cause a second lookup on the
     * fallback. Single-path seeds retain their existing static and dynamic
     * lookup rules.
     *
     * @param seed Registered definition for the selected scope.
     * @param petalName Petal context shared by both templates.
     * @returns The selected path and value for subsequent suffix traversal.
     * @throws If both targets are missing, a required dynamic path is absent,
     * or a template cannot be expanded.
     */
    private resolveTarget(seed: SeedDefinition, petalName?: string) {
        const primary = this.target(seed, petalName);
        if (primary.value !== undefined) return primary;

        if (seed.fallback) {
            const fallback = this.target(seed.fallback, petalName);
            if (fallback.value !== undefined) return fallback;
            throw new TypeError(`Neither '${primary.path}' nor fallback '${fallback.path}' exists.`);
        }

        if (seed.references.some(ref => ref !== "petal.name")) {
            throw new TypeError(`Bloom config path '${primary.path}' resolved from '${seed.template}' does not exist.`);
        }
        return primary;
    }

    /**
     * Resolves the seed target before traversing any remaining path segments.
     *
     * Only the definition receives the petal binding. Suffix placeholders
     * read from the config root, and the expanded target is never interpolated
     * again. This keeps a missing static child distinct from a failed selector.
     *
     * @param seed Parsed definition chosen for the current scope.
     * @param suffix Text following the seed name, including its leading dot or index.
     * @param petalName Literal name to bind inside the definition.
     * @returns The target itself for an empty suffix, otherwise the selected child.
     * @throws If a required dynamic lookup fails or a dependency is unavailable.
     */
    private readSeed(seed: SeedDefinition, suffix: string, petalName?: string): JsonValue | undefined {
        const { path, value } = this.resolveTarget(seed, petalName);
        if (value === undefined || !suffix) return value;

        // Only the definition has petal context. Suffix selectors always read the config root.
        this.checkTemplate(suffix);
        const resolved = path + this.paths.expand(suffix);
        this.assertAvailable(resolved);
        const result = this.paths.readConcrete(resolved);
        if (result === undefined && this.paths.references(suffix).length > 0) {
            throw new TypeError(`Bloom config path '${resolved}' does not exist.`);
        }
        return result;
    }

    /**
     * Checks the original path and its selectors for deferred diagnostics.
     *
     * @param template Unexpanded path, seed template or mapping suffix.
     * @param references Cached references for a seed definition. Only these
     * treat `petal.name` as contextual rather than a config dependency.
     * @throws If the template or a selector requires an unavailable computed value.
     */
    private checkTemplate(template: string, references?: readonly string[]): void {
        if (this.unavailable.size === 0) return;
        this.assertAvailable(template);
        for (const reference of references ?? this.paths.references(template)) {
            if (references && reference === "petal.name") continue;
            this.assertAvailable(reference);
        }
    }

    /**
     * Reports a deferred error for a computed path or one of its descendants.
     *
     * A dot or array index must separate a descendant from the matched prefix,
     * so an unavailable `theme.active` does not block `theme.activeLabel`.
     *
     * @param path Source or destination path to check.
     * @throws A {@link TypeError} with the original selection diagnostic on a match.
     */
    private assertAvailable(path: string): void {
        for (const [prefix, reason] of this.unavailable) {
            if (path === prefix || path.startsWith(prefix + ".") || path.startsWith(prefix + "[")) {
                throw new TypeError(reason);
            }
        }
    }

    /** Extracts a complete leading identifier before a dot, an array index or the end of the path. */
    private leadingName(path: string): string | undefined {
        return /^[A-Za-z_][A-Za-z0-9_]*(?=\.|\[|$)/.exec(path)?.[0];
    }

    /** Looks in the current petal's registry first, then falls back to the global declaration. */
    private find(name: string, scope?: SeedScope): Definition<SeedDefinition> | undefined {
        const local = scope === undefined ? undefined : this.locals.get(scope)?.entry(name);
        return local ?? this.globals.entry(name);
    }

    /** Creates an independent registry with duplicate diagnostics naming both declaration sites. */
    private createRegistry(kind: string): Registry {
        return new DefinitionRegistry<SeedDefinition>(kind, (name, first, second) =>
            `Duplicate ${kind} '${name}' in '${first}' and '${second}'.`,
        );
    }

    /** Returns the registry for one petal scope, creating it on the first declaration. */
    private localRegistry(scope: SeedScope): Registry {
        let registry = this.locals.get(scope);
        if (!registry) {
            registry = this.createRegistry("seed");
            this.locals.set(scope, registry);
        }
        return registry;
    }

    /**
     * Checks a source path without looking up its selectors.
     *
     * @param template Original path retained for expansion and diagnostics.
     * @returns A frozen template with its references in declaration order.
     * @throws If the source path or a selector has invalid syntax.
     */
    private template(template: string): SeedTemplate {
        const references = Object.freeze(this.paths.validateTemplate(template));
        return Object.freeze({ template, references });
    }

    /**
     * Copies a declaration into the registry's immutable representation.
     *
     * Both templates are checked at registration, even when the current
     * configuration would always satisfy the primary lookup.
     *
     * @param value A source path or a pair of primary and fallback paths.
     * @param scope The declaring petal's scope, omitted for global definitions.
     * @returns The validated definition, independent of the caller's object.
     * @throws If either template contains an invalid path.
     */
    private definition(value: SeedValue, scope?: SeedScope): SeedDefinition {
        if (typeof value === "string")
            return Object.freeze({ ...this.template(value), scope });

        return Object.freeze({
            ...this.template(value.path),
            fallback: this.template(value.fallback),
            scope,
        });
    }

    /**
     * Validates one source and records its definitions in the appropriate registry.
     *
     * Computed names are destination paths. Lookup seeds require simple
     * identifiers. Both retain the original template and parsed references.
     *
     * @param source One group of declarations from a shared origin and scope.
     * @throws If the source, name, template or petal scope is invalid, or a
     * definition conflicts with one already registered in that scope.
     */
    private register(source: SeedSource | ComputedSource): void {
        const computed = "computed" in source;
        const definitions = computed ? source.computed : source.seeds;
        const petal = computed ? undefined : source.petal;
        const scope = computed ? undefined : source.petalIndex ?? petal;
        const { origin } = source;
        if (!isRecord(definitions)) throw new TypeError(`Expected a definition map in '${origin}'.`);
        if (petal !== undefined && !isNonEmptyString(petal)) {
            throw new TypeError(`Expected a nonblank petal name in '${origin}'.`);
        }

        const registry = computed ? this.computed : scope === undefined ? this.globals : this.localRegistry(scope);
        const kind = computed ? "computed path" : "seed";
        for (const [name, value] of Object.entries(definitions)) {
            let definition: SeedDefinition;
            try {
                if (!computed && this.leadingName(name) !== name) {
                    throw new TypeError("Expected a simple identifier.");
                }
                const segments = parsePath(name);
                if (!name.trim() || segments.length === 0 || segments.includes("") || name.includes("${")) {
                    throw new TypeError("Invalid or unsafe destination name.");
                }
                if (computed && !isNonEmptyString(value)) throw new TypeError("Expected a nonblank source path.");
                if (!isSeedValue(value)) throw new TypeError("Expected a nonblank path or a pair of 'path' and 'fallback' strings.");
                definition = this.definition(value, scope);
            } catch (error) {
                const reason = error instanceof Error ? error.message : String(error);
                throw new TypeError(`Invalid ${kind} '${name}' in '${origin}': ${reason}`, { cause: error });
            }
            registry.register(name, definition, origin);
        }
    }

    /**
     * Rejects a primary or fallback path that starts with a visible seed.
     *
     * Run after all registrations so forward references and cycles are checked
     * in either declaration order. Placeholder references remain config reads.
     *
     * @throws A {@link TypeError} identifying the declaration and referenced seed.
     */
    private validateReferences(): void {
        for (const registry of [this.globals, this.computed, ...this.locals.values()]) {
            for (const entry of registry.entries()) {
                this.validateReference(entry, entry.value.template);
                if (entry.value.fallback) this.validateReference(entry, entry.value.fallback.template);
            }
        }
    }

    /** Checks one template against the seeds visible in the declaring scope. */
    private validateReference(entry: Definition<SeedDefinition>, template: string): void {
        const target = this.leadingName(template);
        if (target && this.find(target, entry.value.scope)) {
            throw new TypeError(`Definition '${entry.name}' in '${entry.origin}' cannot reference seed '${target}'.`);
        }
    }
}
