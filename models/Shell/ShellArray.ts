import { ShellTarget } from "./ShellTarget";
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

    /**
     * Retrieves an editable element by zero-based source index.
     * @returns The target or undefined if the element is absent.
     * @throws TypeError when the selected word requires shell evaluation.
     */
    public element(index: number): ShellTarget | undefined {
        return this.at(index)?.editable();
    }

    /**
     * Retrieves the value of a unique named array option.
     * @throws TypeError for duplicate keys or non-static elements.
     */
    public assignment(key: string): ShellTarget | undefined {
        return ShellTarget.find(this.elements, key);
    }
}
