import { patch } from "@decimalturn/toml-patch";
import { getProperty, setProperty } from "dot-prop";
import { fileFromPath } from "../../utils/file";
import { FileContent } from "./FileContent";
import type { JsonValue } from "./JsonContent";

/** A TOML scalar, array, or table. TOML has no equivalent for JSON `null`. */
export type TomlValue =
    | string
    | number
    | boolean
    | Date
    | TomlValue[]
    | TomlTable;

/** The document root or a nested table such as `[font.normal]`. */
export interface TomlTable {
    [key: string]: TomlValue;
}

/**
 * Holds a petal's editable TOML table alongside its original source bytes.
 * Reads and writes use `dot-prop` paths relative to the document root.
 */
export class TomlContent extends FileContent<TomlTable, string, TomlValue> {
    public override readonly format = "toml";

    public constructor(name: string, public override data: TomlTable, snapshot: ArrayBuffer) {
        super(name, snapshot);
    }

    /**
     * Reads the current table or a value from it, including any pending edits.
     *
     * @param path An optional path such as `font.normal.family` or `servers[0].port`.
     * @returns The root table when omitted, the selected value, or `undefined`
     * if the path is missing.
     *
     * @example Read the `family` key in the `[font.normal]` table.
     * ```ts
     * const family = content.read("font.normal.family");
     * ```
     */
    public override read(): TomlTable;
    public override read<TResult = TomlValue>(path: string): TResult | undefined;
    public override read<TResult = TomlValue>(path?: string): TomlTable | TResult | undefined {
        if (path === undefined) return this.data;

        return getProperty(this.data, path) as TResult | undefined;
    }

    /**
     * Sets a value in memory, creating missing intermediate tables as needed.
     *
     * @param path The destination path from a petal mapping's `to` field.
     * @param value A native TOML value or a value mapped from Bloom's JSON config.
     * @returns This content object for chaining edits before {@link apply}.
     * @throws A {@link TypeError} if the value is or contains `null`.
     *
     * @example Update a nested string and a numeric setting.
     * ```ts
     * content.set("font.normal.family", "JetBrains Mono").set("font.size", 13);
     * ```
     */
    public override set(path: string, value: JsonValue | TomlValue): this {
        this.assertTomlValue(value, path);
        setProperty(this.data, path, value);
        return this;
    }

    /**
     * Patches the original TOML text with the current table using
     * `@decimalturn/toml-patch` to retain comments. Whitespace can change.
     * Each call starts from the captured snapshot, so external edits made since
     * cloning are not merged into the output.
     *
     * @param file The destination path or Bun file to overwrite.
     * @throws If the patch cannot be generated or the destination cannot be written.
     */
    public override async apply(file: Bun.BunFile | string): Promise<void> {
        const destination = typeof file === "string" ? fileFromPath(file) : file;
        const serialized = new TextDecoder().decode(this.snapshot);

        await Bun.write(destination, patch(serialized, this.data));
    }

    /** Reject JSON nulls before changing the table or replacing the petal's backup. */
    private assertTomlValue(value: JsonValue | TomlValue, path: string): asserts value is TomlValue {
        if (value === null) throw new TypeError(`TOML cannot represent null at '${path}'.`);
        if (typeof value !== "object" || value instanceof Date) return;

        if (Array.isArray(value)) {
            value.forEach((item, index) => this.assertTomlValue(item, `${path}[${index}]`));
        } else {
            for (const [key, item] of Object.entries(value)) {
                this.assertTomlValue(item, `${path}.${key}`);
            }
        }
    }
}
