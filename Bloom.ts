import { peekPaths, type PeekOptions } from "./cli/options";
import type { BloomConfig, Petal } from "./models/BloomConfig";
import type { JsonContent, JsonValue } from "./models/Contents/JsonContent";
import type { EffectiveConfig } from "./models/EffectiveConfig";
import type { PetalContext } from "./models/Seed";
import { JsonEditor } from "./services/Editors/JsonEditor";
import { EffectiveConfigResolver } from "./services/EffectiveConfigResolver";
import { PeekFormatter, type PeekSelection } from "./services/Formatters/PeekFormatter";
import { PetalBatch, type ResolvedMapping } from "./services/Petals/PetalBatch";
import * as fh from "./utils/file";
import { isBlankPetal, isBloomConfig, isPetalList } from "./utils/validation";

/** Retains the local seed scope after skipping blank starter petals. */
type IndexedPetal = { readonly petal: Petal; readonly index: number; };

/**
 * Reads Bloom's JSON/JSONC config and applies mappings to JSON, Ghostty, and TOML petals.
 *
 * {@link create} makes a temporary config clone. {@link apply}, {@link open},
 * and {@link peek} clean it up automatically. If you only read {@link config},
 * call {@link clean} when you're done with the instance.
 */
export class Bloom {
    private readonly resolver: EffectiveConfigResolver;
    private readonly formatter = new PeekFormatter();

    private constructor(private readonly _config: JsonContent) {
        this.resolver = new EffectiveConfigResolver(_config);
    }

    /**
     * Creates a Bloom instance from the configured JSON file.
     *
     * Initializes the temporary directory and creates a starter config if the
     * file is missing, then parses and clones the config.
     *
     * @returns A Bloom instance backed by the parsed configuration clone.
     * @throws If the temporary directory cannot be initialized or the config
     * file cannot be read, parsed, or cloned.
     *
     * @example
     * ```ts
     * const bloom = await Bloom.create();
     * ```
     */
    public static async create(): Promise<Bloom> {
        await fh.init();
        const config = await new JsonEditor().clone(fh.CONFIG_PATH);
        return new Bloom(config);
    }

    /**
     * Prints the selections requested by `bloom peek` without opening an editor.
     *
     * With no selections, prints the on-disk config as parsed. Selected paths
     * use the combined config with external declarations and computed values.
     * All lookups finish before the first result is printed. The temporary
     * config clone is cleaned up even if a later lookup fails.
     *
     * @param options Controls which values are printed.
     * @param options.paths Positional paths or seeds to resolve in order.
     * @param options.seeds List user-defined templates (`--seeds` or `-s`).
     * @param options.petal Select a petal by name (`--petal` or `-p`). Used alone,
     * this prints the full definition. Otherwise it sets the scope for queries and seed listings.
     * @param options.flower Print all configured petals (`--flower` or `-f`).
     * @param options.omit Top-level fields to hide in displayed petal definitions
     * (`--omit` or `-o`). Queries and seed listings keep their original values.
     * @param options.themes Print all defined palettes (`--themes` or `-t`).
     * @param options.query Legacy query supplied through `--query` or `-q`.
     * @throws If the selection, petal context or configuration is invalid,
     * a path fails to resolve, or the temporary clone cannot be removed.
     *
     * @example Print the complete definition as in `bloom peek --petal zed`.
     * ```ts
     * const bloom = await Bloom.create();
     * await bloom.peek({ petal: "zed" });
     * ```
     *
     * @example List each petal without its mappings or seed templates.
     * ```ts
     * const bloom = await Bloom.create();
     * await bloom.peek({ flower: true, omit: ["mappings", "seeds"] });
     * ```
     *
     * @example Preview Zed's palette and font features in one invocation.
     * ```ts
     * const bloom = await Bloom.create();
     * await bloom.peek({ petal: "zed", paths: ["active_palette", "features"] });
     * ```
     */
    public async peek(options: PeekOptions = {}): Promise<void> {
        try {
            const values = await this.peekValues(options);
            this.formatter.print(values);
        } finally {
            await this.clean();
        }
    }

    /**
     * Applies configured values to every petal destination.
     *
     * Overrides are written to the persisted config clone before Bloom builds
     * the effective view and resolves placeholders in source paths. Only the
     * requested overrides can be saved; computed palette fields and external
     * palette or petal entries are never written back. Bloom saves overrides to its own
     * config only after every petal succeeds. A mapping error leaves all
     * destinations and backups unchanged. A write failure during the commit can
     * leave earlier destinations updated.
     *
     * @param args Config paths and optional JSON values to use for this run.
     * Entries whose value is `undefined` are ignored.
     * @returns A promise that resolves after all petals have been processed.
     * @throws If the configuration or a mapping is invalid, or a petal cannot be
     * cloned, backed up, updated, or cleaned up.
     *
     * @example Apply values exactly as configured.
     * ```ts
     * await bloom.apply();
     * ```
     *
     * @example Apply and save a new font face, as in `bloom apply -f "SF Mono"`.
     * ```ts
     * await bloom.apply({ "font.face": "SF Mono" });
     * ```
     */
    public async apply(args: Record<string, JsonValue | undefined> = {}): Promise<void> {
        try {
            let hasOverrides = false;
            for (const [path, value] of Object.entries(args)) {
                if (value === undefined) continue;
                this._config.set(path, value);
                hasOverrides = true;
            }

            const effective = await this.resolver.load();
            const petals = this.effectivePetals(effective);
            await this.batch(petals, effective);

            if (hasOverrides) await this._config.apply(fh.CONFIG_PATH);
        } finally {
            await this.clean();
        }
    }

    /**
     * Opens the original Bloom config and waits for the editor process to exit.
     *
     * @param editor An editor command, optionally including arguments. Pass
     * `undefined` to use `VISUAL`, falling back to `EDITOR`.
     * @throws If no editor is configured, the process cannot start, or it
     * exits with a nonzero status.
     */
    public async open(editor: string | undefined) {
        try {
            await fh.open(editor);
        }
        finally {
            await this.clean();
        }
    }

    /** Deletes the temporary Bloom config clone if it still exists. */
    public async clean() {
        await this._config.cleanup();
    }

    /**
     * Returns the validated in-memory Bloom configuration.
     *
     * Blank starter petals remain visible in the config and are skipped by
     * {@link apply}. Every other petal requires a name, destination path, and
     * at least one mapping with nonblank `from` and `to` fields.
     *
     * @returns The parsed and validated Bloom configuration.
     * @throws A {@link TypeError} when petals or mappings are malformed.
     *
     * @example
     * ```ts
     * for (const petal of bloom.config.petals) {
     *   console.log(petal.name);
     * }
     * ```
     */
    public get config(): BloomConfig {
        const data: JsonValue = this._config.read();

        if (!isBloomConfig(data))
            throw new TypeError("The Bloom config must define valid petals and mappings.");

        return data;
    }

    /**
     * Resolves every requested value before handing the results to {@link PeekFormatter.print}.
     *
     * Bare `peek` bypasses external files and seed validation. All other
     * selections share one effective view. With only `--petal`, return the
     * combined list entry without evaluating its mappings or seeds. A seed
     * listing appears first, followed by the values in {@link peekPaths} order.
     *
     * @param options Selections and petal name for the current invocation.
     * @returns Values in display order, including `undefined` for static misses.
     * @throws If the petal selection is invalid, a source cannot be loaded,
     * or interpolation fails for any query.
     */
    private async peekValues(options: PeekOptions): Promise<PeekSelection[]> {
        const paths = peekPaths(options);

        if (Array.isArray(options.petal))
            throw new TypeError("Pass --petal only once.");

        const hasSelections = paths.length > 0 || options.seeds;
        const singlePetal = options.petal !== undefined && !hasSelections;

        if (options.omit?.length && !singlePetal && !options.flower)
            throw new TypeError("Use --omit when displaying a petal with --petal or --flower.");

        if (!hasSelections && options.petal === undefined)
            return [this._config.read()];

        const effective = await this.resolver.load();
        const context = options.petal !== undefined
            ? effective.ctx(options.petal)
            : undefined;

        if (singlePetal && context) {
            const petal = effective.read(`petals[${context.index}]`);
            return [this.formatter.petals(petal, options.omit)];
        }

        const values = paths.map(path => effective.read(path, context));
        // Only the leading --flower selection is filtered. Explicit queries can read the same path.
        if (options.flower && options.omit?.length)
            values[0] = this.formatter.petals(values[0], options.omit);

        return options.seeds ? [effective.listSeeds(context), ...values] : values;
    }

    /**
     * Validates the combined list and preserves original indices for local seeds.
     *
     * @param config The view used to register all petal declarations.
     * @returns Configured petals in apply order, excluding blank starter entries.
     * @throws If a petal or one of its mappings is malformed.
     */
    private effectivePetals(config: EffectiveConfig): IndexedPetal[] {
        const petals = config.read("petals");
        if (!isPetalList(petals))
            throw new TypeError("The Bloom config must define valid petals and mappings.");

        return petals
            .map((petal, index) => ({ petal, index }))
            .filter(({ petal }) => !isBlankPetal(petal));
    }

    /**
     * Resolves a petal's source paths against the effective Bloom config.
     *
     * Each mapping receives its own copy of the selected value. This keeps
     * edits to a nested destination from changing a preset used elsewhere.
     *
     * @param entry The declaring petal and its original position in the combined list.
     * @param config The effective config for this command.
     * @returns Destination paths paired with their values in declaration order.
     * @throws A {@link TypeError} identifying the petal and destination if a
     * source path is missing or interpolation fails.
     */
    private resolveMappings(entry: IndexedPetal, config: EffectiveConfig): ResolvedMapping[] {
        const { petal, index } = entry;
        const context: PetalContext = { name: petal.name, index };
        return petal.mappings.map(({ from, to }) => {
            try {
                const value = config.readMapping(from, context);
                return { to, value: structuredClone(value) };
            } catch (error) {
                const reason = error instanceof Error ? error.message : String(error);
                throw new TypeError(`Petal '${petal.name}', target '${to}': ${reason}`, { cause: error });
            }
        });
    }

    /**
     * Resolves all source paths before opening any application files, then
     * prepares every edit before writing the first backup.
     *
     * @param petals The petals in configuration order. When several target the
     * same file, each sees the edits prepared by the previous ones.
     * @param config The effective config used to resolve mapping sources.
     * @throws If any mapping fails to resolve or the batch cannot be staged,
     * committed, or cleaned up.
     */
    private async batch(petals: IndexedPetal[], config: EffectiveConfig): Promise<void> {
        const plan = petals.map(entry => ({ petal: entry.petal, mappings: this.resolveMappings(entry, config) }));
        const batch = new PetalBatch();

        try {
            for (const { petal, mappings } of plan) {
                await batch.stage(petal, mappings);
            }
            await batch.commit();
        } finally {
            await batch.cleanup();
        }
    }
}
