/** A line of source text with the exact line ending that followed it. */
export interface SourceLine {
    text: string;
    ending: string;
}

/** Splits and joins source text while preserving exact line endings. */
export class SourceLines {
    /** Copies both the array and its editable lines, preserving text and line endings. */
    public static copy(lines: readonly SourceLine[]): SourceLine[] {
        return lines.map(({ text, ending }) => ({ text, ending }));
    }

    /**
     * Splits source text into lines without normalizing line endings.
     *
     * Every returned line retains its exact text and its original `\r\n`, `\n`,
     * `\r`, or empty final ending. Joining the result with {@link join} always
     * reproduces the original source byte for byte.
     *
     * @param source The complete source text to split.
     * @returns The source lines in order.
     *
     * @example Preserve mixed line endings.
     * ```ts
     * const lines = SourceLines.split("first\r\nsecond\nlast");
     * // [{ text: "first", ending: "\r\n" }, ...]
     * ```
     */
    public static split(source: string): SourceLine[] {
        return [...source.matchAll(/([^\r\n]*)(\r\n|\n|\r|$)/g)]
            .filter(([match]) => match !== "")
            .map(([, text = "", ending = ""]) => ({ text, ending }));
    }

    /**
     * Joins source lines using each line's stored text and ending.
     *
     * @param lines The source lines to concatenate.
     * @returns The original source text.
     *
     * @example Round-trip a parsed config.
     * ```ts
     * const source = SourceLines.join(SourceLines.split(input));
     * ```
     */
    public static join(lines: readonly SourceLine[]): string {
        return lines.map(({ text, ending }) => text + ending).join("");
    }
}
