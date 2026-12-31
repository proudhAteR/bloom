import { peekPaths, type PeekOptions } from "../cli/options";
import type { JsonContent } from "../models/Contents/JsonContent";
import type { EffectiveConfig } from "../models/EffectiveConfig";
import type { PetalContext } from "../models/Seed";
import type { EffectiveConfigResolver } from "./EffectiveConfigResolver";
import type { PeekFormatter, PeekSelection } from "./Formatters/PeekFormatter";

/**
 * Collects the results of one `bloom peek` invocation in display order.
 *
 * Resolution finishes before the caller prints anything, so a failed lookup
 * cannot leave a partial result on standard output. The caller owns the
 * temporary config clone and cleans it up after printing or on failure.
 */
export class PeekResolver {
    /**
     * @param config Parsed main document returned by bare `peek`.
     * @param resolver Builds the effective view from the same document.
     * @param formatter Filters displayed petal fields without changing source data.
     */
    public constructor(private readonly config: JsonContent, private readonly resolver: EffectiveConfigResolver, private readonly formatter: PeekFormatter) {}

    /**
     * Resolves a complete request using at most one effective configuration.
     *
     * Bare `peek` skips external files and seed validation. A standalone
     * `--petal` selects a definition. With queries or a seed listing, the
     * same option supplies the scope for every lookup in the request.
     *
     * @param options Parsed selections, paths and optional petal name.
     * @returns The requested results, including `undefined` for missing static paths.
     * @throws If options conflict, the petal is unknown or ambiguous, a source
     * cannot be loaded or a path fails to resolve.
     *
     * @example Inspect Zed's seed templates before its resolved palette.
     * ```ts
     * const values = await peek.resolve({ petal: "zed", seeds: true, paths: ["active_palette"] });
     * formatter.print(values);
     * ```
     */
    public async resolve(options: PeekOptions = {}): Promise<PeekSelection[]> {
        const paths = peekPaths(options);
        const singlePetal = this.isSinglePetal(options, paths);
        this.validate(options, singlePetal);

        if (!this.requiresEffectiveConfig(options, paths))
            return [this.config.read()];

        const effective = await this.resolver.load();
        const context = options.petal !== undefined ? effective.ctx(options.petal) : undefined;

        if (singlePetal && context)
            return [this.petal(effective, context, options)];

        return [
            ...this.listings(effective, options, context),
            ...this.values(effective, options, paths, context),
        ];
    }

    /**
     * Checks option combinations before reading external definitions.
     *
     * @throws If yargs collected multiple petal names or `--omit` has no
     * displayed petal definition to filter.
     */
    private validate(options: PeekOptions, singlePetal: boolean): void {
        if (Array.isArray(options.petal))
            throw new TypeError("Pass --petal only once.");

        if (options.omit?.length && !singlePetal && !options.flower)
            throw new TypeError("Use --omit when displaying a petal with --petal or --flower.");
    }

    /** Queries, petal names and user seed listings can all reference external files. */
    private requiresEffectiveConfig(options: PeekOptions, paths: readonly string[]): boolean {
        return paths.length > 0 || options.petal !== undefined || options.seeds === true;
    }

    /** A petal name selects its full definition only when no other output was requested. */
    private isSinglePetal(options: PeekOptions, paths: readonly string[]): boolean {
        return options.petal !== undefined && !options.seeds && paths.length === 0;
    }

    /**
     * Reads a definition by its position in the combined petal list without
     * evaluating the petal's mappings or local seed templates.
     *
     * @param context Exact match returned by {@link EffectiveConfig.ctx}.
     * @returns The selected definition with any requested top-level fields hidden.
     */
    private petal(effective: EffectiveConfig, context: PetalContext, options: PeekOptions): PeekSelection {
        const petal = effective.read(`petals[${context.index}]`);
        return this.formatter.petals(petal, options.omit);
    }

    /**
     * Collects unexpanded templates to display before path results.
     * A petal context limits local definitions while retaining global seeds.
     */
    private listings(effective: EffectiveConfig, options: PeekOptions, context?: PetalContext): PeekSelection[] {
        return options.seeds ? [effective.listSeeds(context)] : [];
    }

    /**
     * Reads each path in the order supplied by {@link peekPaths}.
     *
     * When present, `--flower` always occupies the first slot. Filtering only
     * that slot keeps an explicit `petals` query in the same command intact.
     *
     * @param paths Collection paths followed by legacy and positional queries.
     * @param context Petal scope shared by every lookup in this request.
     * @returns Ordered values with repeated queries preserved.
     * @throws If a path is invalid or a required selector cannot be resolved.
     */
    private values(effective: EffectiveConfig, options: PeekOptions, paths: readonly string[], context?: PetalContext): PeekSelection[] {
        const values = paths.map(path => effective.read(path, context));

        if (options.flower && options.omit?.length)
            values[0] = this.formatter.petals(values[0], options.omit);

        return values;
    }
}
