import type { JsonContent, JsonObject } from "../../models/Contents/JsonContent";
import type { Palette, PaletteFile, PaletteMap, ResolvedPalettes } from "../../models/Palette";
import { isRecord } from "../../utils/validation";
import { DefinitionRegistry } from "../Definitions/DefinitionRegistry";
import { SelectionResolver } from "../Definitions/SelectionResolver";

/**
 * Combines inline and external palettes and resolves the selected name.
 *
 * The returned collection is independent of the input document and loaded
 * files. The caller decides when to surface an unavailable selection.
 */
export class PaletteResolver {
    /**
     * Prepares to combine the main config and palettes loaded from disk.
     *
     * @param config Parsed config containing any in-memory selection overrides.
     * @param externalPalettes Loaded definitions in file order, with source paths.
     * @param configPath Main config location used to identify inline declarations.
     */
    public constructor(private readonly config: JsonContent, private readonly externalPalettes: readonly PaletteFile[] = [], private readonly configPath = "the Bloom config") { }

    /**
     * Validates the palette collection and resolves `theme.palette` against it.
     *
     * An omitted or empty name produces an absent selection. An unknown name
     * produces an unavailable selection with a diagnostic so unrelated queries
     * can still use the other palette definitions.
     *
     * @returns Cloned definitions and the selected value or availability state.
     * @throws If the root, palette shape or selection type is invalid, or a
     * name is defined in multiple sources.
     *
     * @example Inspect a selected palette before creating the effective view.
     * ```ts
     * const { selection } = new PaletteResolver(config, files).resolve();
     * if (selection.state === "ready") console.log(selection.value.ghostty);
     * ```
     */
    public resolve(): ResolvedPalettes {
        const data = this.config.read();
        if (!isRecord(data)) {
            throw new TypeError("The Bloom config must be a JSON object.");
        }

        const theme = isRecord(data.theme) ? data.theme : undefined;
        const inline = this.readInlinePalettes(data);
        const palettes = this.clone(this.combinePalettes(inline));
        const selection = this.readSelection(theme);
        const resolver = new SelectionResolver(palettes, this.missingPalette);
        return { palettes, selection: resolver.resolve(selection) };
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
     * @param data Root of the Bloom config, read without mutation.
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
