import defaults from "../../config/default-seeds.json";
import { JsonContent, type JsonObject, type JsonValue } from "../../models/Contents/JsonContent";
import { EffectiveConfig } from "../../models/EffectiveConfig";
import type { Palette, PaletteFile, PaletteMap } from "../../models/Palette";
import type { ComputedAvailability } from "../../models/Seed";
import { isRecord } from "../../utils/validation";
import { SeedResolver } from "../SeedResolver";

/**
 * Builds an effective read-only config view from a persisted Bloom config.
 *
 * The effective view is a separate JSON document containing the combined
 * inline and external palette definitions in `palettes` and, when
 * `theme.palette` selects a defined palette, that palette in `theme.active`.
 * The persisted content passed in is never modified, including when it contains
 * unrelated keys or literal keys with dots. External entries are never copied
 * into the persisted document.
 *
 * An explicitly saved `theme.active` is rejected instead of being shadowed.
 * Duplicate palette names across inline and external sources report both
 * locations.
 */
export class PaletteResolver {
    public constructor(
        private readonly config: JsonContent,
        private readonly externalPalettes: readonly PaletteFile[] = [],
        private readonly configPath: string = "the Bloom config",
    ) { }

    /**
     * Resolves the persisted config and palette sources into an effective view.
     *
     * @returns A read-only effective config whose palette lookups are resolved.
     * @throws If the config, palette definitions, or palette selection is
     * invalid or sources duplicate a palette name.
     *
     * @example Resolve inline and external palettes before applying mappings.
     * ```ts
     * const effective = new PaletteResolver(config, externalPalettes).resolve();
     * const theme = effective.readPath("theme.active.ghostty");
     * ```
     */
    public resolve(): EffectiveConfig {
        const original = this.config.read();
        if (!isRecord(original)) {
            throw new TypeError("The Bloom config must be a JSON object.");
        }

        const data = structuredClone(original);
        const theme = isRecord(data.theme) ? data.theme : undefined;

        const palettes = this.combinePalettes(this.readInlinePalettes(data));
        const selection = this.readSelection(theme);
        data.palettes = this.clone(palettes) as JsonValue;

        const content = new JsonContent("effective-config", data, new ArrayBuffer(0));
        const origin = "config/default-seeds.json";
        const seeds = new SeedResolver(
            content,
            [{ origin, seeds: defaults.seeds }],
            [{ origin, computed: defaults.computed }],
        );
        seeds.materialize(({ template, references }) => {
            if (!template.startsWith("palettes.") || !references.includes("theme.palette")) {
                return { state: "ready" };
            }
            return this.availabilty(selection, palettes);
        });
        return new EffectiveConfig(seeds);
    }

    /** Unrelated queries must still work when a selected palette has been removed. */
    private availabilty(selection: string | undefined, palettes: PaletteMap): ComputedAvailability {
        if (selection === undefined) return { state: "absent" };
        if (Object.hasOwn(palettes, selection)) return { state: "ready" };

        const names = Object.keys(palettes).sort();
        const available = names.length ? `Defined palettes: ${names.join(", ")}.` : "No palettes are defined.";
        return {
            state: "unavailable",
            reason: `Active palette '${selection}' is not defined in 'palettes'. ${available}`,
        };
    }

    /** Combines inline and external palette definitions, rejecting duplicates. */
    private combinePalettes(inline: PaletteMap): PaletteMap {
        const combined = new Map<string, { palette: Palette; location: string }>();

        for (const [name, palette] of Object.entries(inline)) {
            combined.set(name, {
                palette,
                location: `${this.configPath} ('palettes.${name}')`,
            });
        }

        for (const entry of this.externalPalettes) {
            if (!entry.name.trim()) {
                throw new TypeError(
                    `Invalid external palette from '${entry.path}': palette name must be nonblank.`,
                );
            }
            if (!isRecord(entry.palette)) {
                throw new TypeError(
                    `Invalid external palette '${entry.name}' from '${entry.path}': expected a JSON object.`,
                );
            }

            const existing = combined.get(entry.name);
            if (existing) {
                throw new TypeError(
                    `Duplicate palette name '${entry.name}' is defined in both `
                    + `${existing.location} and ${entry.path}. Rename or remove one definition.`,
                );
            }
            combined.set(entry.name, { palette: entry.palette, location: entry.path });
        }

        return Object.fromEntries(
            Array.from(combined, ([name, { palette }]) => [name, palette]),
        );
    }

    /** Validates and returns the inline top-level `palettes` definitions. */
    private readInlinePalettes(data: JsonObject): PaletteMap {
        const raw = data.palettes;
        if (raw === undefined) return {};

        if (!isRecord(raw)) {
            throw new TypeError(
                "The Bloom config 'palettes' section must be an object mapping palette names to palette objects.",
            );
        }

        const entries: Array<[string, Palette]> = [];
        for (const [name, value] of Object.entries(raw)) {
            if (!name.trim()) {
                throw new TypeError("Palette names in 'palettes' must be nonblank.");
            }
            if (!isRecord(value)) {
                throw new TypeError(
                    `Palette '${name}' in 'palettes' must be a JSON object.`,
                );
            }
            entries.push([name, value]);
        }

        return Object.fromEntries(entries);
    }

    /** Reads the selected palette name from an object-shaped `theme` section. */
    private readSelection(theme: JsonObject | undefined): string | undefined {
        if (!theme || !Object.hasOwn(theme, "palette")) return undefined;

        const selection = theme.palette;
        if (selection === undefined || selection === "") return undefined;
        if (typeof selection !== "string") {
            throw new TypeError(
                "The Bloom config 'theme.palette' must be a string palette name.",
            );
        }

        return selection;
    }

    /** Clones palette definitions without sharing mutable objects with the source. */
    private clone(palettes: PaletteMap): PaletteMap {
        return Object.fromEntries(
            Object.entries(palettes).map(([name, palette]) => [name, structuredClone(palette)]),
        );
    }
}
