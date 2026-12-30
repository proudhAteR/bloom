import type { BunFile } from "bun";
import { fileFromPath } from "../../utils/file";
import { ShellAnnotation } from "../Shell/ShellAnnotation";
import { SourceLines, type SourceLine } from "../SourceLines";
import { FileContent } from "./FileContent";

/** Links the original annotation to its editable line and current literal value. */
interface ShellTarget {
    readonly line: SourceLine;
    readonly annotation: ShellAnnotation;
    value: string;
}

/**
 * Holds an annotated shell document and its original bytes.
 * Each marker identifies one existing literal by its exact, case-sensitive key.
 */
export class ShellContent extends FileContent<SourceLine[], string, string> {
    public override readonly format = "shell";

    // Keep both references to editable lines private at runtime, including during object spread.
    readonly #lines: SourceLine[];
    readonly #targets = new Map<string, ShellTarget>();

    /**
     * @param name Display name for the temporary working copy.
     * @param lines Source lines without the optional byte order mark.
     * @param snapshot Original bytes, including any byte order mark.
     * @param bom The original UTF-8 byte order mark, if present.
     * @throws TypeError for duplicate keys, ambiguous line breaks or unsupported expressions.
     */
    public constructor(
        name: string,
        lines: SourceLine[],
        snapshot: ArrayBuffer,
        private readonly bom = "",
    ) {
        super(name, snapshot);
        this.#lines = SourceLines.copy(lines);
        this.collectAnnotations();
    }

    /** A detached snapshot so callers cannot remove or change lines held by the index. */
    public override get data(): SourceLine[] {
        return SourceLines.copy(this.#lines);
    }

    /** Indexes annotated lines once, leaving all other source text untouched. */
    private collectAnnotations(): void {
        for (const [index, line] of this.#lines.entries()) {
            const annotation = ShellAnnotation.parse(line.text);
            if (!annotation) continue;

            const { key, value } = annotation;
            // A lone CR can leave this text inside the previous shell comment.
            if (this.#lines[index - 1]?.ending === "\r") {
                throw new TypeError(`Shell annotation '${key}' follows a lone carriage return. Use LF or CRLF.`);
            }
            if (this.#targets.has(key)) {
                throw new TypeError(`Duplicate shell annotation '${key}'.`);
            }
            this.#targets.set(key, { line, annotation, value });
        }
    }

    /**
     * Reads the current lines or the literal associated with a marker.
     *
     * @param key An optional annotation key. Dots are part of the key.
     * @returns A copy of all lines when omitted, or the current value without quotes.
     * Missing keys return undefined.
     */
    public override read(): SourceLine[];
    public override read<TResult = string>(key: string): TResult | undefined;
    public override read<TResult = string>(key?: string): SourceLine[] | TResult | undefined {
        if (key === undefined) return this.data;
        return this.#targets.get(key)?.value as TResult | undefined;
    }

    /**
     * Replaces a single annotated literal in memory, retaining its surrounding text.
     *
     * @param key The exact marker key to update.
     * @param input A string, boolean or finite number to render as text.
     * @returns This content object for chained edits.
     * @throws TypeError if the key is missing or the value cannot be rendered.
     *
     * @example
     * content.set("font.face", "Geist Mono").set("width", 8);
     */
    public override set(key: string, input: unknown): this {
        const target = this.#targets.get(key);
        if (!target) {
            throw new TypeError(`Unknown shell annotation '${key}'.`);
        }

        const value = target.annotation.formatValue(input);
        target.line.text = target.annotation.render(value);
        target.value = value;
        return this;
    }

    /**
     * Writes the current document with its original byte order mark and line endings.
     * @param file The working file or preview destination to overwrite.
     */
    public override async apply(file: BunFile | string): Promise<void> {
        const destination = typeof file === "string" ? fileFromPath(file) : file;
        await Bun.write(destination, this.bom + SourceLines.join(this.#lines));
    }
}
