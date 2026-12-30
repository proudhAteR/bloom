import type { BunFile } from "bun";
import { fileFromPath } from "../../utils/file";
import type { GhosttyLine } from "../../utils/ghostty";
import { FileContent } from "./FileContent";

/** Represents the parsed lines and original snapshot of a Ghostty config. */
export class GhosttyContent extends FileContent<GhosttyLine[], string, string> {
    public override readonly format = "ghostty";

    public constructor(name: string, public override data: GhosttyLine[], snapshot: ArrayBuffer) {
        super(name, snapshot);
    }

    /**
     * Reads the lines of this config in order, or looks up a single setting.
     *
     * @param key An optional setting name. Lookup skips comments and returns the
     * last active assignment in this file without resolving included configs.
     * @returns All parsed lines when `key` is omitted; otherwise, the assigned
     * string (including an empty string), or `undefined` if the key is absent.
     *
     * @example Inspect all lines, including comments and repeated assignments.
     * ```ts
     * const lines = content.read();
     * ```
     *
     * @example Read a setting as text, even when it represents a number.
     * ```ts
     * const fontSize = content.read("font-size"); // e.g. "14"
     * ```
     */
    public override read(): GhosttyLine[];
    public override read<TResult = string>(key: string): TResult | undefined;
    public override read<TResult = string>(key?: string): GhosttyLine[] | TResult | undefined {
        if (key === undefined) return this.data;

        const assignment = this.data.findLast((line) => line.kind === "assignment" && line.key === key);
        if (assignment?.kind !== "assignment") return undefined;
        return assignment.value as TResult;
    }

    /**
     * Updates the last active assignment for a key, or appends one if missing.
     * Earlier assignments, comments, and spacing around the existing value are
     * preserved. No file is written until {@link apply} is called.
     *
     * @param key The setting name to create or update.
     * @param input A string, number, or boolean to write as single-line text.
     * @returns This content object, allowing chained updates.
     * @throws A {@link TypeError} if the key is empty, starts with `#`, contains
     * `=` or a line break, has surrounding whitespace, or the value is invalid.
     *
     * @example Set multiple assignments in memory.
     * ```ts
     * content.set("font-family", "JetBrains Mono").set("font-size", 14);
     * ```
     */
    public override set(key: string, input: unknown): this {
        if (!key || key !== key.trim() || key.startsWith("#") || /[=\r\n]/.test(key)) {
            throw new TypeError(`Invalid Ghostty setting key '${key}'.`);
        }
        if (typeof input !== "string" && typeof input !== "number" && typeof input !== "boolean") {
            throw new TypeError(`Cannot convert the value for Ghostty setting '${key}' to text.`);
        }

        const value = String(input);
        if (/[\r\n]/.test(value) || value !== value.trim()) {
            throw new TypeError(`Ghostty setting '${key}' requires a single-line string without surrounding whitespace.`);
        }

        const assignment = this.data.findLast((line) => line.kind === "assignment" && line.key === key);
        if (assignment?.kind === "assignment") {
            const separator = assignment.text.indexOf("=");
            const suffix = assignment.text.slice(separator + 1);
            const start = separator + 1 + suffix.length - suffix.trimStart().length;
            assignment.text = assignment.text.slice(0, start) + value + assignment.text.slice(start + assignment.value.length);
            assignment.value = value;
        } else {
            const last = this.data.at(-1);
            const ending = this.data.find((line) => line.ending)?.ending ?? "\n";
            const newEnding = last?.ending ?? ending;
            if (last && !last.ending) last.ending = ending;
            this.data.push({ kind: "assignment", key, value, text: `${key} = ${value}`, ending: newEnding });
        }

        return this;
    }

    /**
     * Writes the current config to a destination using each line's stored text
     * and line ending. The original snapshot stays unchanged.
     *
     * @param file The path or Bun file to overwrite with the current config.
     * @throws If the destination cannot be written.
     *
     * @example Write an edited config to a separate path.
     * ```ts
     * content.set("theme", "Koda");
     * await content.apply("ghostty.preview.conf");
     * ```
     *
     * @example Write to a Bun file handle.
     * ```ts
     * await content.apply(Bun.file("ghostty.preview.conf"));
     * ```
     */
    public override async apply(file: BunFile | string): Promise<void> {
        const destination = typeof file === "string" ? fileFromPath(file) : file;
        await Bun.write(destination, this.data.map(({ text, ending }) => text + ending).join(""));
    }
}
