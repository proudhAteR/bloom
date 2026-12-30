import { JsonContent, type JsonObject, type JsonValue } from "../../models/Contents/JsonContent";
import type { Petal, PetalFile } from "../../models/BloomConfig";
import { isConfiguredPetal, isRecord } from "../../utils/validation";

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
    public constructor(
        private readonly config: JsonContent,
        private readonly externalPetals: readonly PetalFile[] = [],
        private readonly configPath: string = "the Bloom config",
    ) { }

    /**
     * Resolves inline and external petals into a separate JSON document.
     *
     * @returns A cloned config whose `petals` array includes the external files.
     * @throws If the config root or petals section is invalid, an external petal
     * is malformed, or a name is duplicated across sources.
     */
    public resolve(): JsonContent {
        const original = this.config.read();
        if (!isRecord(original)) {
            throw new TypeError("The Bloom config must be a JSON object.");
        }

        const data = structuredClone(original);
        const inline = this.readInlinePetals(data);
        const combined = inline.map((petal, index) => ({
            petal,
            location: `${this.configPath} ('petals[${index}]')`,
        }));

        for (const entry of this.externalPetals) {
            if (!entry.name.trim()) {
                throw new TypeError(
                    `Invalid external petal from '${entry.path}': petal name must be nonblank.`,
                );
            }
            if (!isConfiguredPetal(entry.petal as unknown as JsonValue)) {
                throw new TypeError(
                    `Invalid external petal '${entry.name}' from '${entry.path}': expected a valid petal definition.`,
                );
            }

            const existing = combined.find(({ petal }) => petal.name === entry.name);
            if (existing) {
                throw new TypeError(
                    `Duplicate petal name '${entry.name}' is defined in both `
                    + `${existing.location} and ${entry.path}. Rename or remove one definition.`,
                );
            }
            combined.push({ petal: entry.petal, location: entry.path });
        }

        if (data.petals !== undefined || this.externalPetals.length > 0) {
            data.petals = combined.map(({ petal }) => structuredClone(petal)) as unknown as JsonValue;
        }

        return new JsonContent("effective-config", data, new ArrayBuffer(0));
    }

    /** Validates and returns the inline `petals` array, preserving absent as empty. */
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
