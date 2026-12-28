import type { BunFile } from "bun";
import {
    updateBordersOption,
    type BordersDocument,
    type BordersOption,
} from "../../utils/borders";
import { fileFromPath } from "../../utils/file";
import { FileContent } from "./FileContent";

/**
 * Holds a JankyBorders configuration script and its original source bytes.
 *
 * Values are addressed by Borders option name, such as `active_color` or
 * `width`. Updates change only the matching `key=value` token in the active
 * `borders` invocation or its referenced options array.
 */
export class BordersContent extends FileContent<BordersOption[], string, string> {
    public override readonly format = "borders";
    private document: BordersDocument;

    public constructor(
        name: string,
        document: BordersDocument,
        snapshot: ArrayBuffer,
    ) {
        super(name, optionsOf(document), snapshot);
        this.document = document;
    }

    /**
     * Reads all active options or looks up the last occurrence of one option.
     *
     * Commented options and unrelated script text are ignored. Repeated active
     * options are returned in source order, and lookup uses the last one.
     *
     * @param key An optional Borders option name such as `active_color`.
     * @returns All active options when `key` is omitted; otherwise the last
     * decoded value for that option, or `undefined` when it is absent.
     *
     * @example Inspect every active option.
     * ```ts
     * const options = content.read();
     * ```
     *
     * @example Read the focused-window border color.
     * ```ts
     * const color = content.read("active_color");
     * ```
     */
    public override read(): BordersOption[];
    public override read<TResult = string>(key: string): TResult | undefined;
    public override read<TResult = string>(
        key?: string,
    ): BordersOption[] | TResult | undefined {
        if (key === undefined) return this.data;

        const option = this.document.options.findLast((entry) => entry.key === key);
        return option?.value as TResult | undefined;
    }

    /**
     * Updates the last active occurrence of an option, or appends one if missing.
     *
     * Existing comments, unrelated script text, spacing, line endings, and the
     * option's quote style are preserved. Missing options are inserted into the
     * active options array or `borders` command without rewriting the script.
     * No file is written until {@link apply} is called.
     *
     * @param key The Borders option name to update or append.
     * @param input A string, number, or boolean to write as a single-line value.
     * @returns This content object, allowing chained updates.
     * @throws A {@link TypeError} if the key is not a shell identifier, the
     * value is not a scalar, or the value contains a line break.
     *
     * @example Configure the border width and active color in memory.
     * ```ts
     * content.set("width", 6).set("active_color", "0xffe2e2e3");
     * ```
     */
    public override set(key: string, input: unknown): this {
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
            throw new TypeError(`Invalid Borders option key '${key}'.`);
        }
        if (
            typeof input !== "string"
            && typeof input !== "number"
            && typeof input !== "boolean"
        ) {
            throw new TypeError(
                `Cannot convert the value for Borders option '${key}' to text.`,
            );
        }

        updateBordersOption(this.document, key, String(input));
        this.data = optionsOf(this.document);
        return this;
    }

    /**
     * Writes the current script to a destination using the original text of
     * every unchanged line and each line's stored ending.
     *
     * @param file The destination path or Bun file to overwrite.
     * @throws If the destination cannot be written.
     *
     * @example Write an edited configuration to a separate path.
     * ```ts
     * content.set("style", "square");
     * await content.apply("bordersrc.preview");
     * ```
     *
     * @example Write to a Bun file handle.
     * ```ts
     * await content.apply(Bun.file("bordersrc.preview"));
     * ```
     */
    public override async apply(file: BunFile | string): Promise<void> {
        const destination = typeof file === "string" ? fileFromPath(file) : file;
        await Bun.write(destination, this.document.source);
    }
}

function optionsOf(document: BordersDocument): BordersOption[] {
    return document.options.map(({ key, value }) => ({ key, value }));
}
