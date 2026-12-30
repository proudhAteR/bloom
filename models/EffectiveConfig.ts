import type { SeedResolver } from "../services/SeedResolver";
import type { JsonValue } from "./Contents/JsonContent";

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
     * Queries omit the petal name. A mapping supplies it so a source such as
     * `active_palette` can select the current application's palette entry.
     *
     * @param path Source path from a query or mapping.
     * @param petalName Optional petal declaring the mapping.
     * @returns The selected JSON value or `undefined` for a missing static path.
     * @throws If the path or interpolation is invalid, or a required computed
     * value is unavailable.
     *
     * @example Read the same theme with and without a petal context.
     * ```ts
     * const fromQuery = effective.read("theme.active.ghostty");
     * const fromMapping = effective.read("active_palette", "ghostty");
     * ```
     */
    public read(path: string, petalName?: string): JsonValue | undefined {
        return this.seeds.readPath(path, petalName);
    }
}
