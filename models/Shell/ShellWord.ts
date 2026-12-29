import { ShellTarget } from "./ShellTarget";

const SAFE_UNQUOTED_VALUE = /^[A-Za-z0-9_@%+=:,./-]+$/;
const OPTION_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** The quote character surrounding a shell word, if any. */
export type ShellQuote = "" | "'" | '"';

/** A static `key=value` argument or array element. */
export interface ShellAssignment {
    key: string;
    value: string;
    quote: ShellQuote;
}

/** A single shell word and its exact range in the original script. */
export class ShellWord {
    private elementTarget?: ShellTarget;
    private optionTarget?: ShellTarget;

    public constructor(
        /** Original spelling, including quotes and escapes. */
        public readonly raw: string,
        /** Decoded text for supported static words. */
        public readonly value: string | undefined,
        /** Inclusive UTF-16 source offset. */
        public readonly start: number,
        /** Exclusive UTF-16 source offset. */
        public readonly end: number,
        /** Quote style of the whole word or its assignment value. */
        public readonly quote: ShellQuote,
        /** Distinguishes `"key=value"` from `key="value"`. */
        public readonly wholeQuoted: boolean,
    ) {}

    /** Whether the word has a decoded, single-line literal value. */
    public get isStatic(): boolean {
        return this.value !== undefined;
    }

    /**
     * Retrieves a stable target for the whole word or its named option.
     * Inspecting either form does not reserve the word for editing.
     *
     * @param key The original option key, if editing just its value.
     * @throws TypeError for unsupported words or a mismatched key.
     */
    public editable(key?: string): ShellTarget {
        if (key === undefined) return this.elementTarget ??= new ShellTarget(this);
        if (this.assignment()?.key !== key) {
            throw new TypeError(`Invalid shell assignment '${key}'.`);
        }
        return this.optionTarget ??= new ShellTarget(this, key);
    }

    /** The sole modified target, if either representation has a pending edit. */
    public get pending(): ShellTarget | undefined {
        if (this.elementTarget?.modified) return this.elementTarget;
        if (this.optionTarget?.modified) return this.optionTarget;
        return undefined;
    }

    /** Encodes a replacement with this word's original quote style. */
    public encode(value: string): string {
        return ShellWord.quote(value, this.quote);
    }

    /**
     * Interprets a static word as a named option, splitting at the first equals sign.
     *
     * @returns The assignment or `undefined` for a plain word or invalid key.
     * @throws TypeError when the word has no supported static value.
     *
     * @example Inspect the argument `title="Hello World"`.
     * ```ts
     * word.assignment(); // { key: "title", value: "Hello World", quote: '"' }
     * ```
     */
    public assignment(): ShellAssignment | undefined {
        if (this.value === undefined) {
            throw new TypeError("Expected a static single-line shell word.");
        }

        const separator = this.value.indexOf("=");
        if (separator <= 0) return undefined;

        const key = this.value.slice(0, separator);
        if (!OPTION_KEY.test(key)) return undefined;

        return {
            key,
            value: this.value.slice(separator + 1),
            quote: this.quote,
        };
    }

    /**
     * Renders a value as a shell word.
     *
     * @param value The single-line value to encode.
     * @param quote The preferred quote style; an empty style writes unquoted
     * values when shell-safe and falls back to single quotes otherwise.
     * @returns A shell-safe word containing only the encoded value.
     * @throws A {@link TypeError} if the value contains a line break or NUL.
     *
     * @example Encode a value containing shell syntax.
     * ```ts
     * ShellWord.quote("gradient(a,b)"); // "'gradient(a,b)'"
     * ```
     */
    public static quote(value: string, quote: ShellQuote = ""): string {
        if (/[\r\n\0]/.test(value)) {
            throw new TypeError("Shell values cannot contain line breaks or NUL characters.");
        }
        if (quote === "'") return singleQuote(value);
        if (quote === '"') {
            return `"${value.replace(/[\\"$`]/g, "\\$&")}"`;
        }
        return SAFE_UNQUOTED_VALUE.test(value) ? value : singleQuote(value);
    }
}

function singleQuote(value: string): string {
    return `'${value.replaceAll("'", "'\\''")}'`;
}
