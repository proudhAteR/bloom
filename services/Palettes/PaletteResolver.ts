import defaults from "../../config/default-seeds.json";
import { JsonContent, type JsonObject, type JsonValue } from "../../models/Contents/JsonContent";
import { EffectiveConfig } from "../../models/EffectiveConfig";
import type { Palette, PaletteFile, PaletteMap } from "../../models/Palette";
import { isRecord } from "../../utils/validation";
import { DefinitionRegistry } from "../Definitions/DefinitionRegistry";
import { SelectionResolver } from "../Definitions/SelectionResolver";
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
    /**
     * Prepares to combine the main config and palettes loaded from disk.
     *
     * @param config Parsed config with any command overrides and external petals
     * already applied in memory. Resolution works on a separate clone.
     * @param externalPalettes Loaded definitions in file order, with source paths.
     * @param configPath Main config location used to identify inline declarations.
     */
    public constructor(private readonly config: JsonContent, private readonly externalPalettes: readonly PaletteFile[] = [], private readonly configPath = "the Bloom config") { }

    /**
     * Builds the effective view and materializes the bundled computed paths.
     *
     * The selected palette is copied into the effective document. An empty
     * selection leaves `theme.active` absent. If a named palette is missing,
     * the resolver defers the error until a read needs that palette. A query
     * such as `font.face` can still succeed.
     *
     * @returns A view over combined palette data and registered seeds.
     * @throws If the config or a palette is malformed, the selection has an
     * invalid type, a name conflicts across sources, or a computed destination
     * is already present in the saved config.
     *
     * @example Read a selected palette directly and through its scoped seed.
     * ```ts
     * const effective = new PaletteResolver(config, externalPalettes).resolve();
     * const palette = effective.read("theme.active");
     * const terminalTheme = effective.read("active_palette", "ghostty");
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
        const selections = new SelectionResolver(palettes, this.missingPalette);
        seeds.materialize(({ collection, selector }) => {
            if (collection === "palettes" && selector === "theme.palette") return selections.resolve(selection);
            return undefined;
        });
        return new EffectiveConfig(seeds);
    }

    /** Formats an unknown selection using the sorted names supplied by the selection resolver. */
    private missingPalette(selection: string, names: readonly string[]): string {
        const available = names.length ? `Defined palettes: ${names.join(", ")}.` : "No palettes are defined.";
        return `Active palette '${selection}' is not defined in 'palettes'. ${available}`;
    }

    /**
     * Registers inline palettes before external palettes without replacing either source.
     *
     * @param inline Validated palettes from the main config.
     * @returns A name-to-palette object whose values still refer to the declarations.
     * @throws If an external definition is invalid or a name is duplicated.
     * Conflict errors identify both declaration sites.
     */
    private combinePalettes(inline: PaletteMap): PaletteMap {
        const registry = new DefinitionRegistry<Palette>("palette name");
        for (const [name, palette] of Object.entries(inline)) {
            registry.register(name, palette, `${this.configPath} ('palettes.${name}')`);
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

            registry.register(entry.name, entry.palette, entry.path);
        }

        return registry.toRecord();
    }

    /**
     * Reads the optional palettes section and validates its immediate entries.
     *
     * @param data Cloned root of the Bloom config.
     * @returns A map of literal names to palette objects, empty when the section is absent.
     * @throws If the section or an entry is not an object, or a name is blank.
     */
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

    /**
     * Reads the selected name before checking whether the palette exists.
     *
     * @param theme The object-valued theme section, if present.
     * @returns The literal name, or `undefined` for an absent or empty selection.
     * @throws If a supplied selection has a non-string value.
     */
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

    /** Deep-clones each palette so edits to the effective view cannot change loaded source objects. */
    private clone(palettes: PaletteMap): PaletteMap {
        return Object.fromEntries(
            Object.entries(palettes).map(([name, palette]) => [name, structuredClone(palette)]),
        );
    }
}
