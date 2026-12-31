import { colorize } from "json-colorizer";
import type { JsonObject, JsonValue } from "../../models/Contents/JsonContent";
import type { SeedListing } from "../../models/Seed";
import { isRecord } from "../../utils/validation";

/** A config value, seed listing or missing static path returned by peek. */
export type PeekSelection = JsonValue | SeedListing | undefined;

/**
 * Prepares petal definitions for display and prints completed peek results.
 *
 * Filtering takes place on copies so another query in the same command can
 * still read every field of the original definition. Call {@link print} after
 * all lookups succeed to keep a failed query from producing partial output.
 */
export class PeekFormatter {
    /**
     * Prints each selected value separately as indented JSON.
     *
     * Missing static paths print `undefined`. Highlighting respects the terminal
     * capabilities and the `NO_COLOR` and `TERM` environment variables.
     *
     * @param values Resolved results in the order they should appear.
     *
     * @example Print a value and a missing path as two separate results.
     * ```ts
     * new PeekFormatter().print(["Lilex", undefined]);
     * ```
     */
    public print(values: readonly PeekSelection[]): void {
        const highlight = Bun.enableANSIColors
            && !process.env.NO_COLOR
            && process.env.TERM !== "dumb";

        for (const value of values) {
            const serialized = JSON.stringify(value, null, 2);
            console.log(serialized === undefined ? serialized
                : highlight ? colorize(serialized) : serialized);
        }
    }

    /**
     * Filters one petal definition or the ordered list selected by `--flower`.
     *
     * Each field is a literal top-level key. Missing keys are ignored so the
     * same exclusions work across definitions with different optional fields.
     * Nested values retain their original contents.
     *
     * @param value A single definition, the combined petal list or an absent section.
     * @param fields Field names supplied by repeated `--omit` options.
     * @returns A selection of the same shape, unchanged when no fields were requested.
     *
     * @example Display a summary of every configured petal.
     * ```ts
     * const summary = formatter.petals(effective.read("petals"), ["mappings", "seeds"]);
     * formatter.print([summary]);
     * ```
     */
    public petals(value: JsonValue | undefined, fields: readonly string[] = []): JsonValue | undefined {
        if (!fields.length) return value;

        if (Array.isArray(value)) {
            return value.map(petal => isRecord(petal) ? this.omit(petal, fields) : petal);
        }

        return isRecord(value) ? this.omit(value, fields) : value;
    }

    /** Copies the retained fields without deleting keys from the effective configuration. */
    private omit(value: JsonObject, fields: readonly string[]): JsonObject {
        return Object.fromEntries(
            Object.entries(value).filter(([key]) => !fields.includes(key)),
        );
    }
}
