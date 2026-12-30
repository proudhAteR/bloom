import { randomUUIDv7, type BunFile } from "bun";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
    BLOOM_TEMP_PATH,
    sanitizeFileName,
    type FileExtension,
} from "../../utils/file";
import type { PetalFormat } from "../BloomConfig";

/**
 * Holds parsed data, the validated source snapshot, and temporary-file metadata.
 *
 * Format-specific content classes extend this type with operations on their
 * parsed data. The base class owns common working-file lifecycle operations.
 *
 * @typeParam TData The parsed data represented by the content object.
 * @typeParam TPath The field-path format supported by the content type.
 * @typeParam TValue The default value type returned and accepted by field operations.

 */
export abstract class FileContent<TData, TPath = string, TValue = unknown> {
    /** The time at which this content object was created. */
    public readonly createdAt = Date.now();

    /** A filesystem-safe display name for the content. */
    public readonly name: string;

    /** The absolute path reserved for the temporary working file. */
    public readonly tmp: string;

    public abstract readonly format: PetalFormat;

    /**
     * The captured source bytes used for both parsing and creating the working file.
     */
    public readonly snapshot: ArrayBuffer;

    protected constructor(name: string, protected readonly document: TData, snapshot: ArrayBuffer) {
        this.name = sanitizeFileName(name);
        this.tmp = this.path("tmp");
        this.snapshot = snapshot;
    }

    /** The parsed document. Indexed formats can return a snapshot to protect their internal references. */
    public get data(): TData {
        return this.document;
    }

    private get file(): BunFile {
        return Bun.file(this.tmp);
    }

    /**
     * Reads parsed data held in memory without accessing the filesystem.
     *
     * Omitting `path` returns the complete parsed document. When a path is
     * provided, implementations resolve it using their format-specific path
     * syntax and return the matching value.
     *
     * @param path An optional format-specific path to a value.
     * @returns The complete parsed data when `path` is omitted, the value at the
     * path when it exists, or `undefined` when the path is not present.
     *
     * @example Read the complete document.
     * ```ts
     * const data = content.read();
     * ```
     *
     * @example Read one value by path.
     * ```ts
     * const items = content.read("items");
     * ```
     */
    public abstract read(): TData;
    public abstract read<TResult = TValue>(path: TPath): TResult | undefined;

    /**
     * Updates parsed data in memory without modifying a file.
     *
     * Changes remain in memory until {@link apply} is called.
     *
     * @param path The format-specific path to create or replace.
     * @param value The value to assign.
     * @returns This content object, allowing chained updates.
     *
     * @example
     * ```ts
     * content.set("enabled", true).set("port", 4000);
     * ```
     */
    public abstract set(path: TPath, value: TValue): this;

    /**
     * Serializes the current in-memory data to a destination file.
     *
     * Implementations control the output format. Calling this method is the
     * explicit persistence boundary for changes made through {@link set}.
     *
     * @param file The path or Bun file to overwrite with the current data.
     *
     * @example
     * ```ts
     * await content.apply("config.generated.json");
     * ```
     */
    public abstract apply(file: BunFile | string): Promise<void>;

    /**
     * Compares this content with another content instance.
     *
     * When `path` is omitted, the complete parsed documents are compared.
     * When provided, the values at the same path in both documents are compared.
     *
     * @param other The content instance to compare with this one.
     * @param path An optional format-specific path to compare.
     * @returns `true` when the documents or selected values are deeply equal.
     *
     * @example Compare complete documents.
     * ```ts
     * const equal = first.equals(second);
     * ```
     *
     * @example Compare values at the same path.
     * ```ts
     * const samePort = first.equals(
     *   second,
     *   ["servers", 0, "port"],
     * );
     * ```
     */
    public equals(other: this, path?: TPath): boolean {
        if (path === undefined) {
            return isDeepStrictEqual(this.read(), other.read());
        }

        return isDeepStrictEqual(this.read(path), other.read(path));
    }

    /**
     * Deletes the temporary working file if it exists.
     *
     * The operation is idempotent, so callers can safely invoke it during normal
     * disposal and error recovery.
     */
    public async cleanup(): Promise<void> {
        if (await this.file.exists()) {
            await this.file.delete();
        }
    }

    /**
     * Copies the current temporary working file to a unique backup file.
     *
     * The backup is stored in the system temporary directory. The caller owns the
     * returned file and is responsible for deleting it when it is no longer needed.
     *
     * @returns The absolute path of the newly created backup file.
     * @throws If the temporary working file does not exist or cannot be copied.
     */
    public async backup(): Promise<string> {
        if (!(await this.file.exists())) {
            throw new Error(
                `Cannot back up missing temporary file '${this.tmp}'.`,
            );
        }

        const destination = this.path("bak");
        await Bun.write(destination, this.file);
        return destination;
    }

    /**
     * Generates a unique path in the system temporary directory.
     *
     * @param ext The lifecycle-specific extension for the generated file.
     * @returns An absolute path containing the content name and a UUID.
     */
    private path(ext: FileExtension): string {
        return join(
            BLOOM_TEMP_PATH,
            this.name,
            `${this.name}.${randomUUIDv7()}.${ext}`,
        );
    }
}
