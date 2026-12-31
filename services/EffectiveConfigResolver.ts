import defaults from "../config/default-seeds.json";
import type { PetalFile } from "../models/BloomConfig";
import type { JsonContent } from "../models/Contents/JsonContent";
import { EffectiveConfig } from "../models/EffectiveConfig";
import type { PaletteFile } from "../models/Palette";
import type { SeedSource } from "../models/Seed";
import * as fh from "../utils/file";
import { isRecord } from "../utils/validation";
import { PaletteLoader } from "./Palettes/PaletteLoader";
import { PaletteResolver } from "./Palettes/PaletteResolver";
import { PetalLoader } from "./Petals/PetalLoader";
import { PetalResolver } from "./Petals/PetalResolver";
import { SeedResolver } from "./Seeds/SeedResolver";
import { SeedSourceResolver } from "./Seeds/SeedSourceResolver";

/**
 * Builds a separate view of the current config for each command that needs lookups.
 *
 * Use {@link load} to read external files or {@link resolve} to supply definitions
 * directly. Both start from the latest in-memory overrides. Combined definitions
 * and computed values stay on the working document, so saving the original config
 * cannot accidentally persist them.
 */
export class EffectiveConfigResolver {
    private static readonly DEFAULTS_PATH = "config/default-seeds.json";

    /**
     * Keeps a reference to the main config so overrides made before resolution are visible.
     *
     * @param config Parsed configuration for the current command.
     * @param configPath Location used to identify inline definitions in conflict diagnostics.
     */
    public constructor(private readonly config: JsonContent, private readonly configPath = fh.CONFIG_PATH) { }

    /**
     * Loads both optional directories concurrently and resolves their contents together.
     *
     * Missing directories contribute no definitions. Each call reads the directories
     * again so a previous view cannot hide edits to an external file.
     *
     * @param palettesDir Directory of JSON files named after palettes.
     * @param petalsDir Directory of JSON files named after petals.
     * @returns A fresh view for all queries or mappings in the command.
     * @throws If a source cannot be read or parsed, or {@link resolve} rejects a definition.
     *
     * @example Load the standard directories and query the selected palette.
     * ```ts
     * const resolver = new EffectiveConfigResolver(config);
     * const effective = await resolver.load();
     * const palette = effective.read("theme.active");
     * ```
     */
    public async load(palettesDir = fh.PALETTES_DIR, petalsDir = fh.PETALS_DIR): Promise<EffectiveConfig> {
        const [palettes, petals] = await Promise.all([
            new PaletteLoader(palettesDir).load(),
            new PetalLoader(petalsDir).load(),
        ]);
        return this.resolve(palettes, petals);
    }

    /**
     * Combines in-memory definitions without reading or writing any files.
     *
     * Petal resolution creates an isolated document. Palette resolution supplies
     * the combined collection and the selection used to materialize the bundled
     * computed path. If a selected palette is missing, only dependent reads fail.
     *
     * @param palettes External palette definitions in declaration order.
     * @param petals External petals to append after the inline entries.
     * @returns A view of the combined document with scoped seed lookups enabled.
     * @throws If the config or a definition is invalid, names conflict across
     * sources, or a computed destination already exists in the saved config.
     *
     * @example Resolve only inline definitions and read a petal's theme.
     * ```ts
     * const effective = new EffectiveConfigResolver(config).resolve();
     * const theme = effective.read("active_palette", "ghostty");
     * ```
     */
    public resolve(palettes: readonly PaletteFile[] = [], petals: readonly PetalFile[] = []): EffectiveConfig {
        const { content, origins } = new PetalResolver(this.config, petals, this.configPath).resolveWithOrigins();
        const resolved = new PaletteResolver(content, palettes, this.configPath).resolve();
        content.set("palettes", resolved.palettes);

        const data = content.read();
        if (!isRecord(data))
            throw new TypeError("The Bloom config must be a JSON object.");

        const sources = new SeedSourceResolver(data, defaults.seeds).collect(this.configPath, origins);
        const seeds = this.createSeeds(content, sources);
        seeds.materialize(({ collection, selector }) => {
            if (collection === "palettes" && selector === "theme.palette") return resolved.selection;
            return undefined;
        });
        return new EffectiveConfig(seeds, sources);
    }

    /**
     * Registers bundled and user definitions on the isolated document. The static
     * JSON import embeds the defaults in standalone executables.
     *
     * @param content Effective document containing the combined petals and palettes.
     * @param sources User declarations retained separately for seed listings.
     * @returns A resolver ready to materialize computed paths.
     * @throws If a seed or computed definition is invalid or conflicts with another name.
     */
    private createSeeds(content: JsonContent, sources: readonly SeedSource[]): SeedResolver {
        const origin = EffectiveConfigResolver.DEFAULTS_PATH;

        return new SeedResolver(
            content,
            [{ origin, seeds: defaults.seeds }, ...sources],
            [{ origin, computed: defaults.computed }],
        );
    }
}
