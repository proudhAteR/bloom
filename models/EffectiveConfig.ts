import type { SeedResolver } from "../services/Seeds/SeedResolver";
import { isRecord } from "../utils/validation";
import type { JsonValue } from "./Contents/JsonContent";
import type { PetalContext, SeedListing, SeedMap, SeedReadContext, SeedSource } from "./Seed";

/**
 * Exposes the resolved configuration to queries and petal mappings.
 *
 * The view provides a read API over the effective clone. Callers that intend
 * to edit a returned object or array should copy it first, as Bloom does
 * when preparing each destination mapping.
 */
export class EffectiveConfig {
    /**
     * Creates the view after computed values have been materialized.
     *
     * @param seeds Resolver bound to the effective config for this command.
     * @param sources Validated user declarations before adding bundled definitions.
     */
    public constructor(private readonly seeds: SeedResolver, private readonly sources: readonly SeedSource[]) { }

    /**
     * Reads a config path, computed value or scoped seed.
     *
     * A name binds contextual global seeds such as `active_palette`. Pass the
     * result of {@link ctx} to include local declarations. Queries
     * can return `undefined` even when a petal is selected.
     *
     * @param path Source path from a query or mapping.
     * @param context Optional name or indexed petal for this query.
     * @returns The selected JSON value or `undefined` for a missing static path.
     * @throws If the path or interpolation is invalid, or a required computed
     * value is unavailable.
     *
     * @example Read the same theme with and without a petal context.
     * ```ts
     * const fromQuery = effective.read("theme.active.ghostty");
     * const contextual = effective.read("active_palette", "ghostty");
     * ```
     */
    public read(path: string, context?: SeedReadContext): JsonValue | undefined {
        return this.seeds.readPath(path, context);
    }

    /**
     * Finds a petal by its literal name across inline and external entries.
     *
     * A name can occur more than once in the inline list. Apply knows each
     * entry's index, while a query by name needs a unique match. Entries
     * without local seeds still provide context for global templates.
     *
     * @param name Name supplied through `bloom peek --petal`.
     * @returns The name and original position used for local seed lookups.
     * @throws If the name is blank, unknown or ambiguous.
     *
     * @example Preview the local alias used by a Zed mapping.
     * ```ts
     * const zed = effective.ctx("zed");
     * const features = effective.read("features", zed);
     * ```
     */
    public ctx(name: string): PetalContext {
        if (!name.trim()) throw new TypeError("The petal name must be nonblank.");

        const petals = this.read("petals");
        let match: PetalContext | undefined;
        if (Array.isArray(petals)) {
            for (const [index, petal] of petals.entries()) {
                if (!isRecord(petal) || petal.name !== name) continue;
                if (match) throw new TypeError(`Petal '${name}' is ambiguous. Multiple entries share this name.`);
                match = { name, index };
            }
        }

        if (!match) throw new TypeError(`Unknown petal '${name}'.`);
        return match;
    }

    /**
     * Lists user templates without evaluating any selector or seed target.
     *
     * Global definitions remain visible alongside local overrides. Copy the
     * nested fallback declarations so callers can edit a listing without
     * changing the original templates or subsequent listings.
     *
     * @param context Optional petal that limits which local definitions appear.
     * @returns Global declarations and nonempty local maps in configuration order.
     *
     * @example Inspect the templates available to Ghostty.
     * ```ts
     * const templates = effective.listSeeds(effective.ctx("ghostty"));
     * ```
     */
    public listSeeds(context?: PetalContext): SeedListing {
        const global = this.sources.find(source => source.petal === undefined);
        const petals: { name: string; seeds: SeedMap; }[] = [];

        for (const source of this.sources) {
            if (source.petal === undefined) continue;
            if (context && source.petalIndex !== context.index) continue;
            petals.push({ name: source.petal, seeds: source.seeds });
        }

        return structuredClone({ global: global?.seeds ?? {}, petals });
    }

    /**
     * Reads a required source from the declaring petal's scope.
     *
     * @param path Static or interpolated source from a mapping.
     * @param context Name and index in the combined list before filtering blank entries.
     * @returns The original typed value. Copy objects and arrays before editing.
     * @throws If the source is missing or resolution fails. Seed errors include
     * the declaring file or inline index and the original template.
     *
     * @example Read a local alias from the second petal.
     * ```ts
     * const family = effective.readMapping("family", { name: "ghostty", index: 1 });
     * ```
     */
    public readMapping(path: string, context: PetalContext): JsonValue {
        return this.seeds.readMapping(path, context);
    }
}
