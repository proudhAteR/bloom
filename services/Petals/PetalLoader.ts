import { getNodeValue, parseTree, printParseErrorCode, type ParseError } from "jsonc-parser";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { PetalFile } from "../../models/BloomConfig";
import type { JsonValue } from "../../models/Contents/JsonContent";
import { assertSeedMap, isConfiguredPetal, isRecord } from "../../utils/validation";

/**
 * Loads optional one-petal JSON files from a directory.
 *
 * Only direct `.json` children are read, in deterministic filename order. The
 * filename stem supplies the petal name, so files do not need a `name` field;
 * if present, it must match the filename stem. Files use the same
 * JSON-with-comments and trailing-comma syntax as Bloom's main config, and each
 * must contain one valid petal object. Non-JSON files and subdirectories are
 * ignored.
 *
 * A missing directory is valid and returns no petals. This class never creates
 * the directory or modifies any petal source file. Other filesystem or
 * validation failures report the affected path.
 */
export class PetalLoader {
    public constructor(private readonly directory: string) { }

    /**
     * Loads every petal file in the configured directory.
     *
     * @returns Validated petal entries ordered by filename.
     * @throws If the directory cannot be read, a `.json` file cannot be read or
     * parsed, or a file does not contain one valid petal definition.
     *
     * @example Load petals from a directory.
     * ```ts
     * const petals = await new PetalLoader(directory).load();
     * ```
     */
    public async load(): Promise<PetalFile[]> {
        const petals: PetalFile[] = [];
        for (const filename of await this.filenames()) {
            petals.push(await this.loadFile(filename));
        }

        return petals;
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
            throw new Error(`Cannot read petal directory '${this.directory}': ${reason}`, { cause: error });
        }
    }

    /** Reads and validates one petal file by its filename. */
    private async loadFile(filename: string): Promise<PetalFile> {
        const path = join(this.directory, filename);
        const name = filename.slice(0, -".json".length);
        if (!name.trim()) {
            throw new TypeError(
                `Invalid petal file '${path}': the filename must supply a nonblank petal name.`,
            );
        }

        let source: string;
        try {
            source = await readFile(path, "utf8");
        } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            throw new Error(`Cannot read petal file '${path}': ${reason}`, { cause: error });
        }

        const errors: ParseError[] = [];
        // Tree decoding preserves own keys such as __proto__ for seed validation.
        const tree = parseTree(source, errors, { allowTrailingComma: true });
        if (errors.length > 0) {
            const first = errors[0]!;
            throw new SyntaxError(
                `Invalid petal file '${path}': ${printParseErrorCode(first.error)} at offset ${first.offset}.`,
            );
        }
        const value = tree && getNodeValue(tree) as JsonValue;
        if (!isRecord(value)) {
            throw new TypeError(
                `Invalid petal file '${path}': expected one JSON object containing a petal definition.`,
            );
        }

        if (Object.hasOwn(value, "name") && value.name !== name) {
            throw new TypeError(
                `Invalid petal file '${path}': the filename supplies petal name '${name}'; `
                + `remove 'name' or set it to '${name}'.`,
            );
        }

        if (value.seeds !== undefined) assertSeedMap(value.seeds, path);
        const petal = { ...value, name };
        if (!isConfiguredPetal(petal)) {
            throw new TypeError(
                `Invalid petal file '${path}': expected a nonblank 'path', a valid optional `
                + `'format', and at least one mapping with nonblank 'from' and 'to' fields.`,
            );
        }

        return { name, petal, path };
    }

    /** Identifies a missing optional petal directory without hiding other errors. */
    private isMissing(error: unknown): boolean {
        return error instanceof Error
            && "code" in error
            && error.code === "ENOENT";
    }
}
