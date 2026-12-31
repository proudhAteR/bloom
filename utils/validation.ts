import type { BloomConfig, Petal } from "../models/BloomConfig";
import type { JsonValue } from "../models/Contents/JsonContent";
import type { SeedMap } from "../models/Seed";

export function isNonEmptyString(value: unknown): value is string {
    return typeof value === "string" && value.trim().length > 0;
}

export function isRecord(value: unknown): value is Record<string, JsonValue> {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Checks the JSON shape shared by global and petal seed maps.
 * Name collisions and path syntax require the effective view and are checked
 * when its definitions are registered.
 */
export function isSeedMap(value: unknown): value is SeedMap {
    return isRecord(value) && Object.values(value).every(isNonEmptyString);
}

/**
 * Reports a malformed map at its declaration site before generic petal validation.
 *
 * @param value The explicitly supplied `seeds` field. Omitted fields need no check.
 * @param origin Config location or external petal filename used in diagnostics.
 * @throws If the field is not an object or any entry lacks a nonblank source path.
 */
export function assertSeedMap(value: unknown, origin: string): asserts value is SeedMap {
    if (isSeedMap(value)) return;
    if (!isRecord(value)) throw new TypeError(`Expected 'seeds' in '${origin}' to be an object.`);
    const name = Object.keys(value).find(key => !isNonEmptyString(value[key]));
    throw new TypeError(`Invalid seed '${name}' in '${origin}': expected a nonblank source path.`);
}

/**
 * Identifies an unused petal in the starter config. Filling in any field
 * makes the entry subject to the usual path and mapping requirements.
 */
export function isBlankPetal(value: unknown): boolean {
    return isRecord(value)
        && (value.seeds === undefined || (isSeedMap(value.seeds) && Object.keys(value.seeds).length === 0))
        && value.name === ""
        && value.path === ""
        && (value.format === undefined || value.format === "")
        && Array.isArray(value.mappings)
        && value.mappings.length === 0;
}

export function isConfiguredPetal(petal: JsonValue): petal is Petal & JsonValue {
    return isRecord(petal)
        && (petal.seeds === undefined || isSeedMap(petal.seeds))
        && isNonEmptyString(petal.name)
        && isNonEmptyString(petal.path)
        && (petal.format === undefined || petal.format === "" || isNonEmptyString(petal.format))
        && Array.isArray(petal.mappings)
        && petal.mappings.length > 0
        && petal.mappings.every((mapping) =>
            isRecord(mapping)
            && isNonEmptyString(mapping.from)
            && isNonEmptyString(mapping.to)
        );
}

export function isPetalList(value: unknown): value is Petal[] {
    return Array.isArray(value)
        && value.every(petal => isBlankPetal(petal) || isConfiguredPetal(petal as JsonValue));
}

export function isBloomConfig(value: JsonValue): value is BloomConfig & JsonValue {
    return isRecord(value)
        && (value.seeds === undefined || isSeedMap(value.seeds))
        && isPetalList(value.petals);
}
