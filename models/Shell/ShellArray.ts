import type { ShellWord } from "./ShellWord";

/** An ordinary Bash array declaration with implicitly indexed elements. */
export class ShellArray {
    public constructor(
        /** Name of the declared array. */
        public readonly name: string,
        /** Element words in source order, before any shell expansion. */
        public readonly elements: readonly ShellWord[],
    ) {}

    /**
     * Retrieves an element by its position in the declaration.
     *
     * @param index Zero-based source index.
     * @returns The element word or `undefined` for a missing index.
     *
     * @example Decode the first element of `colors=(red blue)`.
     * ```ts
     * array.at(0)?.value; // "red"
     * ```
     */
    public at(index: number): ShellWord | undefined {
        return this.elements[index];
    }
}
