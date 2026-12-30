import type { SelectionResult } from "../../models/Selection";

type MissingMessage = (selection: string, available: readonly string[]) => string;

/**
 * Resolves an optional selection against a collection of named values.
 *
 * The caller decides when to report a missing name. For example, Bloom can
 * still answer a font query when the configured palette has been removed.
 * The palette diagnostic is needed only if a read depends on that selection.
 *
 * @typeParam T The value stored under each name in the collection.
 */
export class SelectionResolver<T> {
    /**
     * Binds the resolver to one collection and its diagnostic formatter.
     *
     * @param collection Named choices, read directly on each call to {@link resolve}.
     * @param missingMessage Formats an unknown selection using the requested
     * name and a sorted list of the collection's own enumerable names.
     */
    public constructor(private readonly collection: Readonly<Record<string, T>>, private readonly missingMessage: MissingMessage) { }

    /**
     * Looks up a literal key and returns the selected value in the same operation.
     *
     * Only own properties count. A key such as `night.v2` is a single name,
     * and a stored `false`, `0`, empty string or `null` is a successful selection.
     *
     * @param selection Name supplied by the config, or `undefined` if omitted.
     * @returns `absent` for an omitted or empty name, `ready` with the original
     * value for a match, or `unavailable` with a diagnostic for an unknown name.
     *
     * @example Select a palette without interpreting its name as a path.
     * ```ts
     * const palettes = new SelectionResolver(
     *     { "night.v2": { zed: "Night" } },
     *     (name, choices) => name + " is missing. Choose from " + choices.join(", "),
     * );
     * const result = palettes.resolve("night.v2");
     * if (result.state === "ready") console.log(result.value.zed); // "Night"
     * ```
     */
    public resolve(selection: string | undefined): SelectionResult<T> {
        if (selection === undefined || selection === "") return { state: "absent" };
        if (Object.hasOwn(this.collection, selection)) {
            return { state: "ready", value: this.collection[selection]! };
        }

        return {
            state: "unavailable",
            reason: this.missingMessage(selection, Object.keys(this.collection).sort()),
        };
    }
}
