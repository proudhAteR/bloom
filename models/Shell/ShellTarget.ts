import type { ShellWord } from "./ShellWord";

/**
 * An editable whole word or the value of a named `key=value` option.
 * Replacements are kept separately from the parsed source until rendering.
 */
export class ShellTarget {
    private readonly original: string;
    private replacement?: string;

    /**
     * @param word Original word supplying the source span and quote style.
     * @param key Option name when only the right-hand side should change.
     * @throws TypeError for dynamic words or a mismatched option name.
     */
    public constructor(
        public readonly word: ShellWord,
        private readonly key?: string,
    ) {
        if (word.value === undefined) {
            throw new TypeError("Cannot edit a dynamic or multiline shell word.");
        }

        if (key === undefined) {
            this.original = word.value;
        } else {
            const assignment = word.assignment();
            if (assignment?.key !== key) {
                throw new TypeError(`Invalid shell assignment '${key}'.`);
            }
            this.original = assignment.value;
        }
    }

    /**
     * Finds a unique named option in a command or array.
     *
     * @returns The shared target, or undefined when the key is absent.
     * @throws TypeError if the key repeats or dynamic words prevent static lookup.
     */
    public static find(words: readonly ShellWord[], key: string): ShellTarget | undefined {
        const matches = words.filter(word => word.assignment()?.key === key);
        if (matches.length > 1) {
            throw new TypeError(`Ambiguous shell assignment '${key}'.`);
        }
        return matches[0]?.editable(key);
    }

    /** Whether this target has a replacement different from its original value. */
    public get modified(): boolean {
        return this.replacement !== undefined;
    }

    /**
     * Reads the current decoded value, including edits through an array index or key.
     * @throws TypeError if a whole-element replacement removed this option.
     */
    public read(): string {
        const pending = this.word.pending;
        if (!pending || pending === this) return this.replacement ?? this.original;

        // An array element and its named option can refer to the same word.
        const value = pending.replacement!;
        if (this.key === undefined) return `${pending.key}=${value}`;
        const prefix = `${this.key}=`;
        if (!value.startsWith(prefix)) {
            throw new TypeError(`The edited element no longer contains '${this.key}'.`);
        }
        return value.slice(prefix.length);
    }

    /**
     * Stages a decoded value. Setting the original value cancels the edit.
     *
     * @param value A single-line string without NUL characters.
     * @returns This target for chained changes.
     * @throws TypeError for invalid values or incompatible edits to the same word.
     */
    public set(value: string): this {
        if (typeof value !== "string" || /[\r\n\0]/.test(value)) {
            throw new TypeError("Shell values must be single-line strings without NUL characters.");
        }
        const pending = this.word.pending;
        if (pending && pending !== this) {
            throw new TypeError("Conflicting edits target the same shell word.");
        }
        this.replacement = value === this.original ? undefined : value;
        return this;
    }

    /** Encodes the updated word, preserving whole-word or value-only quotes. */
    public render(): string {
        if (this.replacement === undefined) return this.word.raw;
        if (this.key === undefined) return this.word.encode(this.replacement);

        const prefix = `${this.key}=`;
        return this.word.wholeQuoted
            ? this.word.encode(prefix + this.replacement)
            : prefix + this.word.encode(this.replacement);
    }
}
