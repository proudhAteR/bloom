/** The original literal and the exact text surrounding it on an annotated line. */
export interface AnnotationParts {
    readonly key: string;
    readonly value: string;
    readonly prefix: string;
    readonly suffix: string;
}

/** A trailing Bloom marker, including its whitespace, and the source before it. */
interface AnnotationMarker {
    readonly key: string;
    readonly source: string;
    readonly suffix: string;
}

/**
 * An editable literal on a single annotated line.
 *
 * Subclasses identify the literal and keep any delimiters in the surrounding
 * text so that rendering preserves the original layout and annotation.
 */
export abstract class BloomAnnotation {
    protected constructor(private readonly parts: AnnotationParts) {}

    /** The literal key following `bloom:`. */
    public get key(): string {
        return this.parts.key;
    }

    /** The original value without its delimiters. */
    public get value(): string {
        return this.parts.value;
    }

    /**
     * Splits a trailing Bloom marker from the source a subclass will parse.
     *
     * @param line One source line without its line ending.
     * @param comment The format's literal line comment delimiter, such as `#` or `--`.
     * @returns The marker and source, or undefined for comments and unmarked lines.
     */
    protected static findMarker(line: string, comment: string): AnnotationMarker | undefined {
        if (!line.includes(`${comment} bloom:`) || line.trimStart().startsWith(comment)) return undefined;

        const delimiter = RegExp.escape(comment);
        const pattern = new RegExp(String.raw`[ \t]+${delimiter} bloom:([\w.-]+)[ \t]*$`);
        const match = pattern.exec(line);
        if (!match) return undefined;

        return {
            key: match[1]!,
            source: line.slice(0, match.index),
            suffix: match[0],
        };
    }

    /**
     * Checks whether a literal fits the original format and delimiters.
     * @throws TypeError if the value is unsupported.
     */
    protected abstract validate(value: string): void;

    /**
     * Replaces only the literal, leaving the original annotation unchanged.
     *
     * @param value The replacement without its surrounding delimiters.
     * @returns The complete updated line without a line ending.
     * @throws TypeError if the replacement fails format validation.
     */
    public render(value: string): string {
        this.validate(value);
        return this.parts.prefix + value + this.parts.suffix;
    }
}
