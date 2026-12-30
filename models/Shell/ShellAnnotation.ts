import { BloomAnnotation, type AnnotationParts } from "../BloomAnnotation";

/** A shell literal carries the same validation rule through every render. */
interface ShellAnnotationParts extends AnnotationParts {
    readonly allowed: RegExp;
}

/**
 * A single shell literal followed by an inline Bloom marker.
 *
 * Only the annotated line is inspected. Callers must keep annotations outside
 * multiline strings, here-documents and continued commands.
 */
export class ShellAnnotation extends BloomAnnotation {
    private static readonly patterns = {
        // A space after NAME= can put the next word in command position.
        assignment: /^[ \t]*[A-Za-z_]\w*=/,
        variable: /^[ \t]*\$[A-Za-z_]\w*[ \t]*=[ \t]*/,
        setting: /^[ \t]*set[ \t]+((?:-[a-zA-Z]+[ \t]+)*)[A-Za-z_]\w*[ \t]+/,
        // At most one scope and one export mode, in either order.
        settingFlags: /^(?:[lfgU][xu]?|[xu][lfgU]?)?$/,

        quoted: /^[a-zA-Z0-9_.,:/#@+ -]*$/,
        numeric: /^-?\d+(?:\.\d+)?$/,
        bare: /^[a-zA-Z0-9_.,:/@+-]+$/,
    } as const;

    private readonly allowed: RegExp;

    private constructor({ allowed, ...parts }: ShellAnnotationParts) {
        super(parts);
        this.allowed = allowed;
        this.validate(this.value);
    }

    /**
     * Extracts a literal without evaluating any shell expressions.
     *
     * @param line One source line without its line ending.
     * @returns The annotation, or undefined for comments and lines without a valid marker.
     * @throws TypeError if a marked line has an unsupported expression.
     *
     * @example
     * const color = ShellAnnotation.parse('set -g COLOR "red"  # bloom:accent');
     * color?.render("blue"); // 'set -g COLOR "blue"  # bloom:accent'
     */
    public static parse(line: string): ShellAnnotation | undefined {
        const marker = this.findMarker(line, "#");
        if (!marker) return undefined;

        const { key, source, suffix } = marker;
        const prefix = this.findPrefix(source);
        if (prefix === undefined) {
            throw new TypeError(`Unsupported shell annotation '${key}'.`);
        }

        const literal = source.slice(prefix.length);
        const quote = this.findQuote(literal);
        return new ShellAnnotation({
            key,
            value: quote ? literal.slice(1, -1) : literal,
            prefix: prefix + quote,
            suffix: quote + suffix,
            allowed: this.literalPattern(prefix, quote),
        });
    }

    /** Matches a complete assignment or setting prefix, including indentation. */
    private static findPrefix(source: string): string | undefined {
        const { assignment, variable, setting, settingFlags } = this.patterns;
        const prefix = assignment.exec(source) ?? variable.exec(source);
        if (prefix) return prefix[0];

        const match = setting.exec(source);
        if (!match) return undefined;

        // Check grouped and separate flags together without changing the prefix.
        const flags = match[1]!.replace(/[- \t]/g, "");
        return settingFlags.test(flags) ? match[0] : undefined;
    }

    /** Keeps a matching pair of single or double quotes outside the editable value. */
    private static findQuote(literal: string): string {
        const first = literal[0];
        if (literal.length >= 2 && (first === '"' || first === "'") && literal.endsWith(first)) {
            return first;
        }
        return "";
    }

    /** Selects one rule for both the original literal and all replacements. */
    private static literalPattern(prefix: string, quote: string): RegExp {
        const { quoted, numeric, bare } = this.patterns;
        if (quote) return quoted;

        // Bare words after $Name = can invoke a command. Only allow decimal numbers there.
        return prefix.trimStart().startsWith("$") ? numeric : bare;
    }

    /** Accepts only literals that can be inserted without shell-specific escaping. */
    protected override validate(value: string): void {
        if (typeof value !== "string" || !this.allowed.test(value))
            throw new TypeError(`Unsupported shell value for '${this.key}'.`);
    }
}
