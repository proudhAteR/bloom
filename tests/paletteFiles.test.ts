import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
    chmod,
    lstat,
    mkdir,
    mkdtemp,
    readFile,
    readdir,
    rm,
    symlink,
    writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JsonContent, type JsonObject, type JsonValue } from "../models/Contents/JsonContent";
import { PaletteLoader } from "../services/Palettes/PaletteLoader";
import { PaletteResolver } from "../services/Palettes/PaletteResolver";

let root: string;

beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "bloom-palette-files-"));
});

afterEach(async () => {
    await chmod(root, 0o700).catch(() => undefined);
    await rm(root, { recursive: true, force: true });
});

function config(data: JsonValue) {
    return new JsonContent("config", data, new ArrayBuffer(0));
}

async function snapshotFiles(files: Record<string, string>) {
    return Promise.all(
        Object.keys(files).map(async name => ({
            name,
            bytes: await readFile(name),
        })),
    );
}

describe("external palette files", () => {
    test("treats a missing directory as empty without creating it", async () => {
        const missing = join(root, "missing", "palettes");

        expect(await new PaletteLoader(missing).load()).toEqual([]);
        await expect(lstat(missing)).rejects.toThrow();
    });

    test("treats an empty directory as empty", async () => {
        const directory = join(root, "palettes");
        await mkdir(directory);

        expect(await new PaletteLoader(directory).load()).toEqual([]);
        expect(await readdir(directory)).toEqual([]);
    });

    test("reads direct JSON files in deterministic order and ignores other entries", async () => {
        const directory = join(root, "palettes");
        await mkdir(join(directory, "nested"), { recursive: true });
        await mkdir(join(directory, "directory.json"));

        const files = {
            [join(directory, "zebra.json")]: '{"ghostty": "Zebra", "zed": {"regular": "Z"}}',
            [join(directory, "alpha.json")]:
                '{\n  // Palette comments and trailing commas are allowed.\n  "ghostty": "Alpha",\n}',
            [join(directory, "night.v2.json")]: '{"ghostty": "Night v2"}',
            [join(directory, "notes.md")]: "not json",
            [join(directory, "config.jsonc")]: '{"ghostty": "Ignored"}',
            [join(directory, "backup.json.bak")]: '{"ghostty": "Ignored"}',
            [join(directory, "nested", "inner.json")]: '{"ghostty": "Nested"}',
        };
        for (const [path, contents] of Object.entries(files)) {
            await writeFile(path, contents);
        }
        const before = await snapshotFiles(files);
        const listing = (await readdir(directory)).sort();

        const palettes = await new PaletteLoader(directory).load();

        expect(palettes.map(entry => entry.name)).toEqual(["alpha", "night.v2", "zebra"]);
        expect(palettes[0]).toEqual({
            name: "alpha",
            palette: { ghostty: "Alpha" },
            path: join(directory, "alpha.json"),
        });
        expect(palettes[1]).toEqual({
            name: "night.v2",
            palette: { ghostty: "Night v2" },
            path: join(directory, "night.v2.json"),
        });
        expect(palettes[2]).toEqual({
            name: "zebra",
            palette: { ghostty: "Zebra", zed: { regular: "Z" } },
            path: join(directory, "zebra.json"),
        });
        expect(await snapshotFiles(files)).toEqual(before);
        expect((await readdir(directory)).sort()).toEqual(listing);
    });

    test("resolves external-only and mixed sources without changing files or config", async () => {
        const directory = join(root, "palettes");
        await mkdir(directory);
        const catppuccinPath = join(directory, "catppuccin.json");
        const kanagawaPath = join(directory, "kanagawa.json");
        await writeFile(
            catppuccinPath,
            '{\n  // Keep this comment.\n  "ghostty": "Catppuccin Mocha",\n'
            + '  "zed": {"regular": "Catppuccin Mocha", "italic": "Catppuccin Mocha Italic"},\n}\n',
        );
        await writeFile(
            kanagawaPath,
            '{"ghostty": "Kanagawa Dragon", "zed": {"regular": "Kanagawa Dragon", "italic": "Kanagawa Dragon Italic"}}\n',
        );
        const sourceBytes = await snapshotFiles({
            [catppuccinPath]: "",
            [kanagawaPath]: "",
        });
        const externalPalettes = await new PaletteLoader(directory).load();
        const configPath = join(root, "config.json");

        const externalOnlySource: JsonObject = {
            theme: { palette: "catppuccin", variant: "italic" },
            petals: [],
        };
        const externalOnly = new PaletteResolver(
            config(externalOnlySource),
            externalPalettes,
            configPath,
        ).resolve();
        expect(externalOnly.readPath("theme.active.zed.${theme.variant}")).toBe(
            "Catppuccin Mocha Italic",
        );
        expect(externalOnly.readPath("palettes.${theme.palette}.ghostty")).toBe(
            "Catppuccin Mocha",
        );
        expect(Object.keys(externalOnly.readPath("palettes") as Record<string, JsonValue>)).toEqual([
            "catppuccin",
            "kanagawa",
        ]);
        expect(externalOnlySource).toEqual({
            theme: { palette: "catppuccin", variant: "italic" },
            petals: [],
        });

        const mixedSource: JsonObject = {
            theme: { palette: "kanagawa", variant: "regular" },
            palettes: {
                "inline-only": { ghostty: "Inline Ghostty" },
                solarized: { ghostty: "Solarized", zed: { regular: "Inline Solarized" } },
            },
            petals: [],
        };
        const mixedBefore = structuredClone(mixedSource);
        const mixed = new PaletteResolver(
            config(mixedSource),
            externalPalettes,
            configPath,
        ).resolve();
        expect(mixed.readPath("theme.active.zed.${theme.variant}")).toBe(
            "Kanagawa Dragon",
        );
        expect(mixed.readPath("palettes.catppuccin.ghostty")).toBe("Catppuccin Mocha");
        expect(mixed.readPath("palettes.inline-only.ghostty")).toBe("Inline Ghostty");
        expect(mixed.readPath("palettes.solarized.ghostty")).toBe("Solarized");
        expect(mixed.readPath("palettes.${theme.palette}.ghostty")).toBe(
            "Kanagawa Dragon",
        );
        expect(Object.keys(mixed.readPath("palettes") as Record<string, JsonValue>)).toEqual([
            "inline-only",
            "solarized",
            "catppuccin",
            "kanagawa",
        ]);
        expect(mixedSource).toEqual(mixedBefore);
        expect(
            ((mixedBefore.palettes as JsonObject).solarized as JsonObject).ghostty,
        ).toBe("Solarized");

        for (const snapshot of sourceBytes) {
            expect(await readFile(snapshot.name)).toEqual(snapshot.bytes);
        }
        expect((await readdir(directory)).sort()).toEqual(["catppuccin.json", "kanagawa.json"]);
        expect(await lstat(join(root, "missing")).catch(() => undefined)).toBeUndefined();
    });

    test("rejects duplicate names across inline and external sources with both locations", async () => {
        const directory = join(root, "palettes");
        await mkdir(directory);
        const filePath = join(directory, "catppuccin.json");
        await writeFile(filePath, '{"ghostty": "External Catppuccin"}');
        const source = {
            theme: { palette: "catppuccin" },
            palettes: { catppuccin: { ghostty: "Inline Catppuccin" } },
            petals: [],
        };
        const before = structuredClone(source);
        const configPath = join(root, "config.json");

        let message = "";
        try {
            new PaletteResolver(
                config(source),
                await new PaletteLoader(directory).load(),
                configPath,
            ).resolve();
        } catch (error) {
            message = error instanceof Error ? error.message : String(error);
        }

        expect(message).toContain("Duplicate palette name 'catppuccin'");
        expect(message).toContain(configPath);
        expect(message).toContain("'palettes.catppuccin'");
        expect(message).toContain(filePath);
        expect(source).toEqual(before);
    });

    test("reports malformed, non-object, and invalid-name files by path", async () => {
        const cases: Array<{ filename: string; contents: string; message: string }> = [
            {
                filename: "broken.json",
                contents: '{"ghostty": ',
                message: "Invalid palette file",
            },
            {
                filename: "empty.json",
                contents: "",
                message: "Invalid palette file",
            },
            {
                filename: "array.json",
                contents: '["Catppuccin Mocha"]',
                message: "expected one JSON object",
            },
            {
                filename: "null.json",
                contents: "null",
                message: "expected one JSON object",
            },
            {
                filename: "string.json",
                contents: '"Mocha"',
                message: "expected one JSON object",
            },
            {
                filename: "trailing.json",
                contents: '{"ghostty": "Mocha"} trailing',
                message: "Invalid palette file",
            },
            {
                filename: ".json",
                contents: '{"ghostty": "Nameless"}',
                message: "nonblank palette name",
            },
        ];

        for (const [index, entry] of cases.entries()) {
            const directory = join(root, `case-${index}`);
            await mkdir(directory);
            const path = join(directory, entry.filename);
            await writeFile(path, entry.contents);
            const before = await readFile(path);

            let error: unknown;
            try {
                await new PaletteLoader(directory).load();
            } catch (caught) {
                error = caught;
            }
            const message = error instanceof Error ? error.message : String(error);
            expect(message).toContain(path);
            expect(message).toContain(entry.message);
            expect(await readFile(path)).toEqual(before);
        }
    });

    test("reports filesystem errors instead of hiding the directory or files", async () => {
        const notDirectory = join(root, "palettes-file");
        await writeFile(notDirectory, "not a directory");
        await expect(new PaletteLoader(notDirectory).load()).rejects.toThrow(
            `Cannot read palette directory '${notDirectory}'`,
        );
        expect(await readFile(notDirectory, "utf8")).toBe("not a directory");

        const brokenDirectory = join(root, "broken-link");
        await mkdir(brokenDirectory);
        const brokenPath = join(brokenDirectory, "missing.json");
        await symlink(join(root, "does-not-exist.json"), brokenPath);
        await expect(new PaletteLoader(brokenDirectory).load()).rejects.toThrow(
            `Cannot read palette file '${brokenPath}'`,
        );

        if (process.getuid?.() !== 0) {
            const unreadableDirectory = join(root, "unreadable");
            await mkdir(unreadableDirectory);
            await chmod(unreadableDirectory, 0o000);
            try {
                await expect(new PaletteLoader(unreadableDirectory).load()).rejects.toThrow(
                    `Cannot read palette directory '${unreadableDirectory}'`,
                );
            } finally {
                await chmod(unreadableDirectory, 0o700);
            }

            const fileDirectory = join(root, "unreadable-file");
            await mkdir(fileDirectory);
            const unreadableFile = join(fileDirectory, "secret.json");
            await writeFile(unreadableFile, '{"ghostty": "Secret"}');
            await chmod(unreadableFile, 0o000);
            try {
                await expect(new PaletteLoader(fileDirectory).load()).rejects.toThrow(
                    `Cannot read palette file '${unreadableFile}'`,
                );
            } finally {
                await chmod(unreadableFile, 0o600);
            }
        }
    });
});
