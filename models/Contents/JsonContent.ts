import type { BunFile } from "bun";
import { getProperty, parsePath, setProperty } from "dot-prop";
import {
    applyEdits,
    modify,
    type FormattingOptions,
} from "jsonc-parser";
import { fileFromPath } from "../../utils/file";
import { FileContent } from "./FileContent";

/** A value that can be represented by valid JSON. */
export type JsonValue =
    | null
    | boolean
    | number
    | string
    | JsonValue[]
    | { [key: string]: JsonValue; };

export type JsonObject = { [key: string]: JsonValue; };
export type JsonPathSegment = string | number;
export type JsonPath = string | readonly JsonPathSegment[];

/**
 * Represents validated JSON data, its source snapshot, and its working file.
 */
export class JsonContent extends FileContent<JsonValue, JsonPath, JsonValue> {
    public override readonly format = "json";
    private readonly mutations: Array<{
        path: JsonPathSegment[];
        value: JsonValue;
    }> = [];

    public constructor(
        name: string,
        public override data: JsonValue,
        snapshot: ArrayBuffer,
    ) {
        super(name, snapshot);
    }

    /**
     * Reads the complete in-memory JSON document or a value at a given path.
     *
     * Omit `path` to return all parsed data. String paths use dot notation, such
     * as `compilerOptions.strict`. Use an array path when a key contains a dot or
     * when traversing an array, such as `["servers", 0, "port"]`. This method
     * never reads from the source or working file.
     *
     * @param path An optional top-level field or nested path to retrieve.
     * @returns The complete document when `path` is omitted, the current value
     * when the path exists, or `undefined` when it is not present.
     * @throws If the supplied path is empty or the JSON document root is not an
     * object.
     *
     * @example Read the complete JSON document.
     * ```ts
     * const data = content.read();
     * ```
     *
     * @example Read an object field with dot notation.
     * ```ts
     * const strict = content.read("compilerOptions.strict");
     * ```
     *
     * @example Read an array value.
     * ```ts
     * const servers = content.read("servers");
     * ```
     */
    public override read(): JsonValue;
    public override read<TResult = JsonValue>(path: JsonPath): TResult | undefined;
    public override read<TResult = JsonValue>(path?: JsonPath): JsonValue | TResult | undefined {
        if (path === undefined) return this.data;

        return getProperty(this.object(), this.segments(path)) as TResult | undefined;
    }

    /**
     * Sets a value on the in-memory JSON object.
     *
     * String paths use dot notation. Array paths support array indexes and keys
     * containing dots. Missing intermediate objects are created automatically;
     * existing primitive values are never replaced during traversal. The working
     * file remains unchanged until {@link apply} is called.
     *
     * @param path The top-level field or nested path to create or replace.
     * @param value The JSON value to assign.
     * @returns This content object, allowing chained updates.
     * @throws If the path is empty, an array index is invalid, an intermediate
     * value is not an object or array, or the document root is not an object.
     *
     * @example Update nested values in memory.
     * ```ts
     * content
     *   .set("compilerOptions.strict", false)
     *   .set(["servers", 0, "port"], 4000);
     * ```
     *
     * @example Create missing intermediate objects.
     * ```ts
     * content.set("logging.level", "debug");
     * ```
     */
    public override set(path: JsonPath, value: JsonValue): this {
        const data = this.object();
        const segments = this.segments(path);

        for (let index = 0; index < segments.length; index++) {
            const prefix = segments.slice(0, index);
            const parent = index === 0
                ? data
                : getProperty(data, prefix) as JsonValue | undefined;
            const segment = segments[index]!;

            if (Array.isArray(parent) && !this.validArrayIndex(segment)) {
                throw new TypeError(`'${segment}' is not a valid array index.`);
            }

            if (index === segments.length - 1) continue;

            const currentPath = [...prefix, segment];
            const current = getProperty(data, currentPath) as JsonValue | undefined;

            if (current !== undefined && !this.container(current)) {
                throw new TypeError(
                    `Cannot traverse non-container value at '${currentPath.join(".")}'.`,
                );
            }
        }

        setProperty(data, segments, value);
        this.mutations.push({ path: segments, value });
        return this;
    }

    /**
     * Applies in-memory field changes to a destination file.
     *
     * Changes are replayed against the original snapshot so JSONC comments and
     * unrelated formatting remain intact. Neither the original snapshot nor the
     * temporary working file is modified unless explicitly supplied as the
     * destination.
     *
     * @param file The path or Bun file to overwrite with the current data.
     * @throws If the destination cannot be written.
     *
     * @example Apply changes to a path.
     * ```ts
     * content.set("compilerOptions.strict", false);
     * await content.apply("tsconfig.updated.json");
     * ```
     *
     * @example Apply changes to a Bun file.
     * ```ts
     * await content.apply(Bun.file("config.updated.json"));
     * ```
     */
    public override async apply(file: BunFile | string): Promise<void> {
        const destination = typeof file === "string" ? fileFromPath(file) : file;
        let serialized = new TextDecoder().decode(this.snapshot);
        const formattingOptions = this.formattingOptions(serialized);

        for (const mutation of this.mutations) {
            serialized = applyEdits(
                serialized,
                modify(serialized, mutation.path, mutation.value, { formattingOptions }),
            );
        }

        await Bun.write(destination, serialized);
    }

    /** Detects the source's indentation and line-ending style for inserted values. */
    private formattingOptions(source: string): FormattingOptions {
        const indentation = source.match(/^[ \t]+(?=["}])/m)?.[0];
        const usesTabs = indentation?.includes("\t") ?? false;

        return {
            insertSpaces: !usesTabs,
            tabSize: usesTabs ? 1 : indentation?.length ?? 4,
            eol: source.includes("\r\n") ? "\r\n" : "\n",
        };
    }

    /** Normalizes and validates a path using `dot-prop` path semantics. */
    private segments(path: JsonPath): JsonPathSegment[] {
        const segments = typeof path === "string" ? parsePath(path) : [...path];
        if (segments.length === 0 || segments.some((segment) => segment === "")) {
            throw new TypeError("JSON paths cannot be empty.");
        }

        return segments;
    }

    /** Determines whether a path segment is a supported array index. */
    private validArrayIndex(segment: JsonPathSegment): boolean {
        return typeof segment === "number"
            && Number.isInteger(segment)
            && segment >= 0;
    }

    /** Determines whether a JSON value can contain child values. */
    private container(value: JsonValue): value is JsonObject | JsonValue[] {
        return Array.isArray(value) || this.isObject(value);
    }

    /** Determines whether a JSON value is a non-array object. */
    private isObject(value: JsonValue | undefined): value is JsonObject {
        return value !== null && !Array.isArray(value) && typeof value === "object";
    }

    /** Returns the document root as an object for field-based operations. */
    private object(): JsonObject {
        if (!this.isObject(this.data)) {
            throw new TypeError(
                "JSON field access requires the document root to be an object.",
            );
        }

        return this.data;
    }
}
