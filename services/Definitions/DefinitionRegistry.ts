import type { Definition } from "../../models/Definition";

type DuplicateMessage = (name: string, first: string, second: string) => string;

/**
 * Tracks named definitions and their declaration sites within a single scope.
 *
 * Register definitions in the order they should be processed. The first
 * declaration owns its name for the lifetime of the registry. Use separate
 * registries when the same name can have different meanings in two scopes,
 * as with a global seed and a petal's local override.
 *
 * @typeParam T The value supplied by the caller, such as a validated palette.
 *
 * @example Combine definitions from the main config and an external file.
 * ```ts
 * const palettes = new DefinitionRegistry<{ zed: string }>("palette name");
 * palettes.register("dawn", { zed: "Light" }, "config.json");
 * palettes.register("night.v2", { zed: "Dark" }, "palettes/night.v2.json");
 *
 * const theme = palettes.get("night.v2")?.zed; // "Dark"
 * const source = palettes.entry("dawn")?.origin; // "config.json"
 * ```
 */
export class DefinitionRegistry<T> {
    private readonly definitions = new Map<string, Definition<T>>();

    /**
     * Creates an empty registry.
     *
     * @param kind Label for duplicate diagnostics, such as `"petal name"`.
     * @param duplicateMessage Optional formatter receiving the name, original
     * location and conflicting location, in that order.
     */
    public constructor(private readonly kind: string, private readonly duplicateMessage?: DuplicateMessage) { }

    /**
     * Records one validated value and where it came from.
     *
     * The registry freezes the declaration itself. Objects stored as values
     * remain shared with the caller. Clone them before editing a working copy.
     *
     * @param name Literal key within this scope. Dots and brackets are preserved.
     * @param value The value to associate with the name.
     * @param origin A source filename or config location for diagnostics.
     * @throws A {@link TypeError} if the name is already registered. The first
     * value and its position in the registry remain unchanged.
     */
    public register(name: string, value: T, origin: string): void {
        const existing = this.definitions.get(name);
        if (existing) {
            const message = this.duplicateMessage?.(name, existing.origin, origin)
                ?? `Duplicate ${this.kind} '${name}' is defined in both ${existing.origin} and ${origin}. Rename or remove one definition.`;
            throw new TypeError(message);
        }
        this.definitions.set(name, Object.freeze({ name, value, origin }));
    }

    /**
     * Checks whether a declaration exists, even if its value is `undefined`.
     *
     * @param name Exact name to check.
     * @returns `true` if the name has been registered in this scope.
     */
    public has(name: string): boolean {
        return this.definitions.has(name);
    }

    /**
     * Looks up a value by its literal name.
     *
     * @param name Exact name supplied to {@link register}.
     * @returns The original value or `undefined` for an unknown name. Use
     * {@link entry} when the caller also needs the source location.
     */
    public get(name: string): T | undefined {
        return this.definitions.get(name)?.value;
    }

    /**
     * Looks up the complete declaration for diagnostics.
     *
     * @param name Exact name to retrieve.
     * @returns The frozen declaration or `undefined` if the name is unknown.
     */
    public entry(name: string): Definition<T> | undefined {
        return this.definitions.get(name);
    }

    /**
     * Iterates over names, values and origins in registration order.
     *
     * @returns A live iterator over the declarations. Use {@link values} for
     * an array of the values registered at the time of the call.
     */
    public entries(): IterableIterator<Definition<T>> {
        return this.definitions.values();
    }

    /**
     * Collects the registered values in declaration order.
     *
     * @returns A new array. Reordering it leaves the registry unchanged.
     * The elements themselves are shared with the registry.
     */
    public values(): T[] {
        return Array.from(this.entries(), entry => entry.value);
    }

    /**
     * Builds a name-to-value object suitable for the effective config.
     *
     * @returns A new object with one own property per name and the original
     * values. Use {@link entries} when registration order matters, since
     * JavaScript enumerates integer-like object keys in numeric order.
     */
    public toRecord(): Record<string, T> {
        return Object.fromEntries(Array.from(this.entries(), ({ name, value }) => [name, value]));
    }
}
