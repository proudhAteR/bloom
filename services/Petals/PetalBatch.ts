import { realpath, rename, unlink, writeFile } from "node:fs/promises";
import { extname } from "node:path";
import type { Petal } from "../../models/BloomConfig";
import type { FileContent } from "../../models/Contents/FileContent";
import type { JsonValue } from "../../models/Contents/JsonContent";
import { fileFromPath, petalBackupPath, resolveFilePath } from "../../utils/file";
import { GhosttyEditor } from "../Editors/GhosttyEditor";
import { JsonEditor } from "../Editors/JsonEditor";
import { ShellEditor } from "../Editors/ShellEditor";
import { TomlEditor } from "../Editors/TomlEditor";

const editors = {
    json: new JsonEditor(),
    ghostty: new GhosttyEditor(),
    shell: new ShellEditor(),
    toml: new TomlEditor(),
};

/** A destination path paired with a copy of the value selected from Bloom's config. */
export interface ResolvedMapping {
    to: string;
    value: JsonValue;
}

/** Associates a petal with its pre-edit snapshot and rendered working file. */
interface StagedPetal {
    petal: Petal;
    content: FileContent<unknown>;
}

/**
 * Prepares the file changes for a single `bloom apply` run.
 *
 * Await each {@link stage} call in configuration order. Call {@link commit}
 * only after every petal stages successfully. Always call {@link cleanup},
 * including when preparation or writing fails.
 *
 * @example Apply a plan whose source paths have already been resolved.
 * ```ts
 * const batch = new PetalBatch();
 * try {
 *   for (const { petal, mappings } of plan) {
 *     await batch.stage(petal, mappings);
 *   }
 *   await batch.commit();
 * } finally {
 *   await batch.cleanup();
 * }
 * ```
 */
export class PetalBatch {
    private readonly staged: StagedPetal[] = [];
    private readonly latestByPath = new Map<string, StagedPetal>();

    /**
     * Applies a petal's mappings to a temporary copy of its destination.
     *
     * Petals that resolve to the same file must use the same format, even
     * through symlinks. Each starts from the previous petal's staged result.
     * The destination and its backup remain unchanged until {@link commit}.
     *
     * @param petal The application file to edit and the format to use.
     * @param mappings Resolved values in the order the editor should apply them.
     * @throws If the format is unknown or conflicts with an earlier petal,
     * the source cannot be read or parsed, or the editor cannot apply a
     * mapping or write the working file.
     */
    public async stage(petal: Petal, mappings: readonly ResolvedMapping[]): Promise<void> {
        const format = this.resolveFormat(petal);
        const path = await realpath(
            resolveFilePath(petal.path)
        );
        const previous = this.latestByPath.get(path);
        if (previous && previous.content.format !== format) {
            throw new TypeError(
                `Conflicting formats for '${path}': '${previous.petal.name}' (${previous.content.format}) ` +
                `and '${petal.name}' (${format}).`,
            );
        }
        const source = previous?.content.tmp ?? path;
        const content = await editors[format].clone(source, petal.name);
        const staged = { petal, content };
        this.staged.push(staged);
        for (const { to, value } of mappings) content.set(to, value);
        await content.apply(content.tmp);
        this.latestByPath.set(path, staged);
    }

    /**
     * Writes the staged files in configuration order.
     *
     * Each petal's backup holds the bytes it started from. For a shared file,
     * a later petal's backup therefore includes the earlier petal's edits.
     *
     * @throws If a backup or destination cannot be written. Writes that
     * already succeeded remain in place.
     */
    public async commit(): Promise<void> {
        for (const { petal, content } of this.staged) {
            const backup = content.tmp + ".backup";
            await writeFile(backup, new Uint8Array(content.snapshot), { flag: "wx", mode: 0o600 });
            try {
                await rename(backup, petalBackupPath(petal, content.format));
            } finally {
                await unlink(backup).catch(() => undefined);
            }
            await Bun.write(
                fileFromPath(petal.path), Bun.file(content.tmp)
            );
        }
    }

    /**
     * Deletes the batch's temporary copies, including any created by a failed
     * {@link stage} call. Backups and application files remain in place.
     *
     * @throws If a working file cannot be removed.
     */
    public async cleanup(): Promise<void> {
        await Promise.all(this.staged.map(({ content }) => content.cleanup()));
    }

    /**
     * Resolves the format for a petal. An empty or omitted format uses the
     * configured path's extension, even when the path is a symlink.
     * Annotated shell files need an explicit `shell` format unless the
     * configured path ends in `.shell`.
     *
     * @throws A {@link TypeError} if no editor supports the selected format.
     */
    private resolveFormat({ name, format, path }: Petal) {
        const extension = this.ext(path);
        const key = format || extension;
        if (!Object.hasOwn(editors, key)) {
            throw new TypeError(format
                ? `Unknown format '${format}' for petal '${name}'.`
                : `Unknown extension '.${extension}' for petal '${name}'. Set its format explicitly.`);
        }

        return key as keyof typeof editors;
    }

    private ext(path: string) {
        const extension = extname(path).slice(1).toLowerCase();
        return (!extension || extension === "jsonc" ? "json" : extension);
    }
}
