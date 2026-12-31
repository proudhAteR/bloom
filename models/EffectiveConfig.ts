import type { SeedResolver } from "../services/Seeds/SeedResolver";
import type { JsonValue } from "./Contents/JsonContent";
import type { PetalContext } from "./Seed";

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
     */
    public constructor(private readonly seeds: SeedResolver) { }

    /**
     * Reads a config path, computed value or scoped seed.
     *
     * A name can bind contextual global seeds such as `active_palette`. Use
     * {@link readMapping} to select a specific entry's local declarations.
     *
     * @param path Source path from a query or mapping.
     * @param petalName Optional name to bind inside contextual global seeds.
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
    public read(path: string, petalName?: string): JsonValue | undefined {
        return this.seeds.readPath(path, petalName);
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
