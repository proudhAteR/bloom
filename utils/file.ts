import type { BunFile } from "bun";
import { lstat, mkdir, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, extname, join } from "node:path";
import type { Petal, PetalFormat } from "../models/BloomConfig";
import baseConfig from "../config/base.json";

/** Extensions used by Bloom-managed temporary files. */
export type FileExtension = "tmp" | "bak";

/** Fallback name used when a file has no usable display name. */
export const UNKNOWN_FILE_NAME = "unknown";

export const BLOOM_TEMP_PATH = join(tmpdir(), `bloom-${process.getuid?.() ?? "user"}`);

export async function ensurePrivateDirectory(path: string): Promise<void> {
    try {
        await mkdir(path, { mode: 0o700 });
    } catch (error) {
        if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
    }
    const info = await lstat(path);
    if (!info.isDirectory() || (process.getuid &&
        (info.uid !== process.getuid() || (info.mode & 0o077) !== 0))) {
        throw new Error(`Refusing unsafe Bloom directory: ${path}`);
    }
}

export const CONFIG_PATH = join(homedir(), ".config", "bloom", "config.json");

/** Optional directory holding one JSON palette definition per file. */
export const PALETTES_DIR = join(homedir(), ".config", "bloom", "palettes");

/** Optional directory holding one JSON petal definition per file. */
export const PETALS_DIR = join(homedir(), ".config", "bloom", "petals");

/** Returns the directory containing one petal's temporary files and backup. */
export function petalTempPath(name: string): string {
    return join(BLOOM_TEMP_PATH, sanitizeFileName(name));
}

/** Preserve the configured extension, falling back to the editor for extensionless files. */
export function petalBackupPath({ name, path }: Petal, format: PetalFormat): string {
    const extension = extname(path);
    const suffix = extension.length > 1 ? extension : `.${format}`;
    return join(petalTempPath(name), `previous${suffix}`);
}

/**
 * Ask the backup filesystem about the generated name before any destination
 * changes. A long extension can fit on the source but not after "previous".
 */
export async function checkPetalBackupPath(petal: Petal, format: PetalFormat): Promise<void> {
    try {
        const entry = await lstat(petalBackupPath(petal, format));
        if (entry.isDirectory()) throw new Error("Backup path is a directory");
    } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "ENOENT") return;
        throw new Error(`Cannot check backup for petal '${petal.name}': ${error}`);
    }
}


/**
 * Expands a leading standalone home-directory marker in a path.
 *
 * Only `~`, `~/`, and `~\\` prefixes are expanded. Embedded tildes and named
 * user paths such as `~other/config.json` are left unchanged.
 *
 * @param path The path to resolve.
 * @returns The path with a supported home-directory marker expanded.
 */
export function resolveFilePath(path: string): string {
    return path.replace(/^~(?=$|[\\/])/, () => homedir());
}

/**
 * Creates a lazy Bun file handle for a resolved path.
 *
 * This function does not create a filesystem file. A leading standalone `~`
 * is expanded before the handle is constructed.
 *
 * @param path The path represented by the Bun file handle.
 * @returns A Bun file handle for the resolved path.
 */
export function fileFromPath(path: string): BunFile {
    return Bun.file(resolveFilePath(path));
}

/**
 * Converts an arbitrary display name into a safe filename component.
 *
 * @param value The display name to sanitize.
 * @returns A non-empty filename component containing only safe characters.
 */
export function sanitizeFileName(value: string): string {
    const name = value.trim().replace(/[^a-zA-Z0-9._-]/g, "-");
    return name && name !== "." && name !== ".." ? name : UNKNOWN_FILE_NAME;
}

/** Opens the original config in the user's editor and waits for it to exit. */
export async function open(ps: string | undefined, path: string = CONFIG_PATH): Promise<void> {
    const editor = ps || process.env.VISUAL?.trim() || process.env.EDITOR?.trim();
    if (!editor)
        throw new Error("Set VISUAL or EDITOR to an editor executable, such as nano.");

    const editorArgs = Bun.which(editor) ? [editor] : editor.split(/\s+/);
    const child = Bun.spawn([...editorArgs, path], {
        stdin: "inherit",
        stdout: "inherit",
        stderr: "inherit",
    });

    const exitCode = await child.exited;
    if (exitCode !== 0)
        throw new Error(`Editor ${editor} exited with code ${exitCode}.`);
}

/**
 * Creates Bloom's working directories and seeds a missing config from
 * `config/base.json`. The template is bundled into the standalone executable.
 *
 * Exclusive creation leaves an existing config untouched, even when two
 * commands initialize Bloom at the same time.
 *
 * @throws If a directory or the initial config cannot be created.
 */
export async function init(): Promise<void> {
    await ensurePrivateDirectory(BLOOM_TEMP_PATH);
    await mkdir(dirname(CONFIG_PATH), { recursive: true, mode: 0o700 });

    try {
        await writeFile(CONFIG_PATH, `${JSON.stringify(baseConfig, null, 4)}\n`, { flag: "wx", mode: 0o600 });
    } catch (error) {
        if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) {
            throw error;
        }
    }
}
