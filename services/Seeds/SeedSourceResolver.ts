import type { JsonObject } from "../../models/Contents/JsonContent";
import type { PetalContext, SeedMap, SeedSource } from "../../models/Seed";
import { assertSeedMap, isNonEmptyString, isRecord } from "../../utils/validation";

/**
 * Collects user declarations from a combined config without reading their targets.
 *
 * A source retains its declaration site for errors. Each petal gets a separate
 * scope even if two inline entries have the same name. The seed registry checks
 * path syntax and references after all sources have been collected.
 */
export class SeedSourceResolver {
    private readonly reserved: ReadonlySet<string>;

    /**
     * @param config Effective document with external petals and palettes included.
     * @param defaults Bundled aliases that user declarations cannot replace.
     */
    public constructor(private readonly config: JsonObject, defaults: SeedMap) {
        this.reserved = new Set(Object.keys(defaults));
    }

    /**
     * Collects global definitions followed by local definitions in petal order.
     *
     * Empty maps contribute no source. Skipping them leaves the original petal
     * indices intact so each mapping can select its own local definitions.
     *
     * @param configPath Filename for global and inline diagnostics.
     * @param origins Declaration sites returned by PetalResolver.resolveWithOrigins().
     * @returns Nonempty user sources ready for registration alongside the defaults.
     * @throws If a declaration has an invalid shape, lacks an owner or hides a reserved name.
     *
     * @example Collect sources without requiring a font selection.
     * ```ts
     * const sources = new SeedSourceResolver(data, defaults.seeds).collect("config.json", origins);
     * ```
     */
    public collect(configPath: string, origins: readonly string[]): SeedSource[] {
        const sources: SeedSource[] = [];
        const global = this.resolve(this.config.seeds, configPath);
        if (global) sources.push(global);

        const petals = this.config.petals;
        if (!Array.isArray(petals)) return sources;
        for (const [index, petal] of petals.entries()) {
            if (!isRecord(petal) || typeof petal.name !== "string") continue;
            const origin = origins[index] ?? `${configPath} ('petals[${index}]')`;
            const local = this.resolve(petal.seeds, origin, { name: petal.name, index });
            if (local) sources.push(local);
        }
        return sources;
    }

    /**
     * Validates one optional map and attaches its scope to the source.
     *
     * Local seeds may shadow global user declarations. Both scopes must leave
     * ordinary config fields and the bundled aliases accessible.
     *
     * @param value Raw `seeds` field from the main config or a petal.
     * @param origin Filename or indexed inline location of the declaration.
     * @param context Owner of a local map. Omit for a global map.
     * @returns The scoped source, or `undefined` for an omitted or empty map.
     * @throws If a populated map has no valid owner or a name collides.
     */
    public resolve(value: unknown, origin: string, context?: PetalContext): SeedSource | undefined {
        if (value === undefined) return undefined;
        assertSeedMap(value, origin);
        const names = Object.keys(value);
        if (!names.length) return undefined;
        if (context && !isNonEmptyString(context.name)) {
            throw new TypeError(`Invalid seed '${names[0]}' in '${origin}': expected a nonblank petal name.`);
        }
        for (const name of names) this.validateName(name, origin);
        if (!context) return { seeds: value, origin };
        return { seeds: value, origin, petal: context.name, petalIndex: context.index };
    }

    /** Protects bundled names and root fields, including the list used to choose apply destinations. */
    private validateName(name: string, origin: string): void {
        if (this.reserved.has(name)) {
            throw new TypeError(`Invalid seed '${name}' in '${origin}': the name is reserved by a bundled seed.`);
        }
        if (name === "petals" || Object.hasOwn(this.config, name)) {
            throw new TypeError(`Invalid seed '${name}' in '${origin}': the name conflicts with a config root key.`);
        }
    }
}
