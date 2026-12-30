import { printParseErrorCode, parse, type ParseError } from "jsonc-parser";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { JsonValue } from "../../models/Contents/JsonContent";
import type { PaletteFile } from "../../models/Palette";
import { isRecord } from "../../utils/validation";

/**
 * Loads optional one-palette JSON files from a directory.
 *
 * Only direct `.json` children are read, in deterministic filename order. The
 * filename stem is the palette name. Files use the same JSON-with-comments and
 * trailing-comma syntax as Bloom's main config, and each must contain a single
 * non-null, non-array palette object. Non-JSON files and subdirectories are
 * ignored.
 *
 * A missing directory is valid and returns no palettes. This class never
 * creates the directory or modifies any palette source file. Other filesystem
 * or validation failures report the affected path.
 */
export class PaletteLoader {
    public constructor(private readonly directory: string) { }

    /**
     * Loads every palette file in the configured directory.
     *
     * @returns Validated palette entries ordered by filename.
     * @throws If the directory cannot be read, a `.json` file cannot be read or
     * parsed, or a file does not contain one palette object.
     *
     * @example Load palettes from a directory.
     * ```ts
     * const palettes = await new PaletteLoader(directory).load();
     * ```
     */
    public async load(): Promise<PaletteFile[]> {
        const palettes: PaletteFile[] = [];
        for (const filename of await this.filenames()) {
            palettes.push(await this.loadFile(filename));
        }

        return palettes;
    }

    /** Lists direct `.json` children in filename order, treating a missing directory as empty. */
    private async filenames(): Promise<string[]> {
        try {
            const entries = await readdir(this.directory, { withFileTypes: true });
            return entries
                .filter(entry => !entry.isDirectory() && entry.name.endsWith(".json"))
                .map(entry => entry.name)
                .sort();
        } catch (error) {
            if (this.isMissing(error)) return [];

            const reason = error instanceof Error ? error.message : String(error);
            throw new Error(`Cannot read palette directory '${this.directory}': ${reason}`, { cause: error });
        }
    }

    /** Reads and validates one palette file by its filename. */
    private async loadFile(filename: string): Promise<PaletteFile> {
        const path = join(this.directory, filename);
        const name = filename.slice(0, -".json".length);
        if (!name.trim()) {
            throw new TypeError(
                `Invalid palette file '${path}': the filename must supply a nonblank palette name.`,
            );
        }

        let source: string;
        try {
            source = await readFile(path, "utf8");
        } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            throw new Error(`Cannot read palette file '${path}': ${reason}`, { cause: error });
        }

        const errors: ParseError[] = [];
        const value = parse(source, errors, { allowTrailingComma: true }) as JsonValue | undefined;
        if (errors.length > 0) {
            const first = errors[0]!;
            throw new SyntaxError(
                `Invalid palette file '${path}': ${printParseErrorCode(first.error)} at offset ${first.offset}.`,
            );
        }
        if (!isRecord(value)) {
            throw new TypeError(
                `Invalid palette file '${path}': expected one JSON object containing a palette definition.`,
            );
        }

        return { name, palette: value, path };
    }

    /** Identifies a missing optional palette directory without hiding other errors. */
    private isMissing(error: unknown): boolean {
        return error instanceof Error
            && "code" in error
            && error.code === "ENOENT";
    }
}
