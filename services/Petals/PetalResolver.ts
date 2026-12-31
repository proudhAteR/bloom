import { JsonContent, type JsonObject, type JsonValue } from "../../models/Contents/JsonContent";
import type { Petal, PetalFile, ResolvedPetals } from "../../models/BloomConfig";
import { assertSeedMap, isConfiguredPetal, isRecord } from "../../utils/validation";
import { DefinitionRegistry } from "../Definitions/DefinitionRegistry";

/**
 * Combines inline petals with optional external petal files into a clone of the
 * persisted config.
 *
 * The persisted content passed in is never modified. External petal files use
 * their filename as the petal name, and duplicate names across inline and
 * external definitions are rejected with both locations. Non-petal config data
 * is preserved so palette resolution can continue on the returned document.
 */
export class PetalResolver {
    /**
     * Prepares to combine inline petals and files already read by the petal loader.
     *
     * @param config Parsed main config, including any in-memory overrides.
     * @param externalPetals Loaded petals in the order they should follow inline entries.
     * @param configPath Main config location used in duplicate diagnostics.
     */
    public constructor(private readonly config: JsonContent, private readonly externalPetals: readonly PetalFile[] = [], private readonly configPath = "the Bloom config") { }

    /**
     * Builds the ordered list of petals on a separate configuration clone.
     *
     * All inline entries retain their positions, including blank starter entries
     * and repeated names. The registry tracks the first named inline entry for
     * conflict reporting. Each external name must be unique across both sources.
     * Bloom validates complete inline mappings before applying them.
     *
     * @returns A cloned document containing inline petals followed by external
     * petals. If neither source supplies a petals section, it stays absent.
     * @throws If the root or inline list is malformed, an external petal is invalid,
     * or an external name conflicts with a previously registered declaration.
     *
     * @example Combine the sources before resolving palettes.
     * ```ts
     * const combined = new PetalResolver(config, externalPetals, "config.json").resolve();
     * const firstName = combined.read("petals[0].name");
     * ```
     */
    public resolve(): JsonContent {
        return this.resolveWithOrigins().content;
    }

    /**
     * Combines petals while retaining their declaration sites for seed diagnostics.
     *
     * Keep the original indices when skipping blank entries during apply. An
     * external entry's origin is its source file, never its destination path.
     *
     * @returns The same clone as {@link resolve} and an aligned list of origins.
     * @throws If either source is invalid or an external name conflicts.
     *
     * @example Locate a definition without adding metadata to the config.
     * ```ts
     * const { content, origins } = resolver.resolveWithOrigins();
     * const first = content.read("petals[0]");
     * const declaredAt = origins[0];
     * ```
     */
    public resolveWithOrigins(): ResolvedPetals {
        const original = this.config.read();
        if (!isRecord(original)) {
            throw new TypeError("The Bloom config must be a JSON object.");
        }

        const data = structuredClone(original);
        const combined = this.readInlinePetals(data);
        const origins = combined.map((_, index) => `${this.configPath} ('petals[${index}]')`);
        const registry = new DefinitionRegistry<Petal>("petal name");

        // Keep every inline entry in order. External conflicts cite the first matching inline petal.
        for (const [index, petal] of combined.entries()) {
            if (!petal.name.trim() || registry.has(petal.name)) continue;
            registry.register(petal.name, petal, origins[index]!);
        }

        for (const entry of this.externalPetals) {
            this.validateExternalPetal(entry);
            registry.register(entry.name, entry.petal, entry.path);
            combined.push(entry.petal);
            origins.push(entry.path);
        }

        if (data.petals !== undefined || this.externalPetals.length > 0) {
            data.petals = structuredClone(combined) as unknown as JsonValue;
        }

        return { content: new JsonContent("effective-config", data, new ArrayBuffer(0)), origins };
    }

    /**
     * Checks that a loaded file describes a configured petal before registration.
     *
     * @param entry External definition with the name derived from its filename.
     * @throws A {@link TypeError} identifying the file if its name is blank or
     * the destination, format or mappings fail validation.
     */
    private validateExternalPetal(entry: PetalFile): void {
        if (!entry.name.trim()) {
            throw new TypeError(`Invalid external petal from '${entry.path}': petal name must be nonblank.`);
        }
        if (entry.petal?.seeds !== undefined) assertSeedMap(entry.petal.seeds, entry.path);
        if (!isConfiguredPetal(entry.petal as unknown as JsonValue)) {
            throw new TypeError(
                `Invalid external petal '${entry.name}' from '${entry.path}': expected a valid petal definition.`,
            );
        }
    }

    /**
     * Checks the structure needed to preserve order and identify name conflicts.
     *
     * @param data Cloned main config.
     * @returns An ordered list of inline entries, empty when `petals` is absent.
     * @throws If `petals` is not an array or an entry lacks a string name.
     */
    private readInlinePetals(data: JsonObject): Petal[] {
        const raw = data.petals;
        if (raw === undefined) return [];

        if (!Array.isArray(raw)) {
            throw new TypeError("The Bloom config 'petals' section must be an array.");
        }

        const petals: Petal[] = [];
        for (const [index, value] of raw.entries()) {
            if (!isRecord(value) || typeof value.name !== "string") {
                throw new TypeError(
                    `Invalid inline petal at 'petals[${index}]': expected an object with a string 'name'.`,
                );
            }
            petals.push(value as unknown as Petal);
        }
        return petals;
    }
}
