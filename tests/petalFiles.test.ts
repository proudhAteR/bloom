import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmod, lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JsonContent, type JsonObject, type JsonValue } from "../models/Contents/JsonContent";
import { PetalLoader } from "../services/Petals/PetalLoader";
import { PetalResolver } from "../services/Petals/PetalResolver";

let root: string;

beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "bloom-petal-files-"));
});

afterEach(async () => {
    await chmod(root, 0o700).catch(() => undefined);
    await rm(root, { recursive: true, force: true });
});

function config(data: JsonValue) {
    return new JsonContent("config", data, new ArrayBuffer(0));
}

describe("external petal files", () => {
    test("treats a missing directory as empty without creating it", async () => {
        const missing = join(root, "missing", "petals");

        expect(await new PetalLoader(missing).load()).toEqual([]);
        await expect(lstat(missing)).rejects.toThrow();
    });

    test("reads JSON files in filename order, derives names, and ignores other entries", async () => {
        const directory = join(root, "petals");
        await mkdir(join(directory, "nested"), { recursive: true });
        await mkdir(join(directory, "directory.json"));

        const files = {
            [join(directory, "zebra.json")]: '{"path":"~/zebra.json","mappings":[{"from":"active_palette","to":"theme"}]}',
            [join(directory, "alpha.json")]:
                '{\n  // Petal comments and trailing commas are allowed.\n  "path": "~/alpha.json",\n  "mappings": [{"from": "font.face", "to": "font"}],\n}',
            [join(directory, "night.v2.json")]:
                '{"path":"~/night.json","format":"json","mappings":[{"from":"active_palette","to":"theme"}]}',
            [join(directory, "notes.md")]: "not json",
            [join(directory, "config.jsonc")]: '{"path":"~/ignored.json","mappings":[]}',
            [join(directory, "backup.json.bak")]: '{"path":"~/ignored.json","mappings":[]}',
            [join(directory, "nested", "inner.json")]: '{"path":"~/nested.json","mappings":[]}',
        };
        for (const [path, contents] of Object.entries(files)) await writeFile(path, contents);
        const before = await Promise.all(Object.keys(files).map(async name => ({ name, bytes: await readFile(name) })));
        const listing = (await readdir(directory)).sort();

        const petals = await new PetalLoader(directory).load();

        expect(petals.map(entry => entry.name)).toEqual(["alpha", "night.v2", "zebra"]);
        expect(petals[0]).toEqual({
            name: "alpha",
            petal: {
                name: "alpha",
                path: "~/alpha.json",
                mappings: [{ from: "font.face", to: "font" }],
            },
            path: join(directory, "alpha.json"),
        });
        expect(petals[1]!.petal.name).toBe("night.v2");
        expect(petals[2]!.petal.name).toBe("zebra");
        const after = await Promise.all(before.map(async item => ({
            name: item.name,
            bytes: await readFile(item.name),
        })));
        expect(after).toEqual(before);
        expect((await readdir(directory)).sort()).toEqual(listing);
    });

    test("accepts a matching name field but rejects a mismatched one", async () => {
        const directory = join(root, "petals");
        await mkdir(directory);
        await writeFile(
            join(directory, "zed.json"),
            '{"name":"zed","path":"~/zed.json","mappings":[{"from":"font.face","to":"font"}]}',
        );
        expect((await new PetalLoader(directory).load())[0]!.name).toBe("zed");

        await writeFile(
            join(directory, "ghostty.json"),
            '{"name":"other","path":"~/ghostty","mappings":[{"from":"font.face","to":"font"}]}',
        );
        await expect(new PetalLoader(directory).load()).rejects.toThrow(
            "the filename supplies petal name 'ghostty'",
        );
    });

    test("combines inline and external petals without modifying sources", async () => {
        const directory = join(root, "petals");
        await mkdir(directory);
        const path = join(directory, "ghostty.json");
        await writeFile(path, '{"path":"~/ghostty","format":"ghostty","mappings":[{"from":"active_palette","to":"theme"}]}');
        const external = await new PetalLoader(directory).load();
        const source: JsonObject = {
            theme: { palette: "catppuccin" },
            petals: [
                { name: "", path: "", format: "", mappings: [] },
                { name: "zed", path: "~/zed.json", mappings: [{ from: "active_palette", to: "theme" }] },
            ],
        };
        const before = structuredClone(source);

        const resolved = new PetalResolver(config(source), external, join(root, "config.json")).resolve();

        expect(resolved.read("petals")).toEqual([
            { name: "", path: "", format: "", mappings: [] },
            { name: "zed", path: "~/zed.json", mappings: [{ from: "active_palette", to: "theme" }] },
            { name: "ghostty", path: "~/ghostty", format: "ghostty", mappings: [{ from: "active_palette", to: "theme" }] },
        ]);
        expect(source).toEqual(before);
        expect(await readFile(path, "utf8")).toContain('"from":"active_palette"');
    });

    test("rejects duplicate names across inline and external sources with both locations", async () => {
        const directory = join(root, "petals");
        await mkdir(directory);
        const filePath = join(directory, "zed.json");
        await writeFile(filePath, '{"path":"~/external-zed.json","mappings":[{"from":"font.face","to":"font"}]}');
        const source = {
            petals: [{ name: "zed", path: "~/inline-zed.json", mappings: [{ from: "font.face", to: "font" }] }],
        };
        const configPath = join(root, "config.json");

        expect(() => new PetalResolver(
            config(source),
            [{
                name: "zed",
                petal: {
                    name: "zed",
                    path: "~/external-zed.json",
                    mappings: [{ from: "font.face", to: "font" }],
                },
                path: filePath,
            }],
            configPath,
        ).resolve()).toThrow(/Duplicate petal name 'zed'.*config\.json.*petals\[0\].*zed\.json/);
    });

    test("reports malformed, non-object, and invalid files by path", async () => {
        const cases: Array<{ filename: string; contents: string; message: string }> = [
            { filename: "broken.json", contents: '{"path": ', message: "Invalid petal file" },
            { filename: "empty.json", contents: "", message: "Invalid petal file" },
            { filename: "array.json", contents: "[]", message: "expected one JSON object" },
            { filename: "null.json", contents: "null", message: "expected one JSON object" },
            { filename: "string.json", contents: '"zed"', message: "expected one JSON object" },
            { filename: "trailing.json", contents: '{"path":"~/app","mappings":[]} trailing', message: "Invalid petal file" },
            { filename: ".json", contents: '{"path":"~/app","mappings":[]}', message: "nonblank petal name" },
            {
                filename: "incomplete.json",
                contents: '{"path":"","mappings":[]}',
                message: "nonblank 'path'",
            },
        ];

        for (const [index, entry] of cases.entries()) {
            const directory = join(root, `case-${index}`);
            await mkdir(directory);
            const path = join(directory, entry.filename);
            await writeFile(path, entry.contents);
            let error: unknown;
            try {
                await new PetalLoader(directory).load();
            } catch (caught) {
                error = caught;
            }
            const message = error instanceof Error ? error.message : String(error);
            expect(message).toContain(path);
            expect(message).toContain(entry.message);
        }
    });

    test("reports filesystem errors instead of hiding them", async () => {
        const notDirectory = join(root, "petals-file");
        await writeFile(notDirectory, "not a directory");
        await expect(new PetalLoader(notDirectory).load()).rejects.toThrow(
            `Cannot read petal directory '${notDirectory}'`,
        );

        const brokenDirectory = join(root, "broken-link");
        await mkdir(brokenDirectory);
        const brokenPath = join(brokenDirectory, "missing.json");
        await symlink(join(root, "does-not-exist.json"), brokenPath);
        await expect(new PetalLoader(brokenDirectory).load()).rejects.toThrow(
            `Cannot read petal file '${brokenPath}'`,
        );
    });
});

describe("Petal registration", () => {
    test("keeps blank and repeated inline entries in order and reports the first conflicting origin", () => {
        const blank = { name: "", path: "", mappings: [] };
        const zed = { name: "zed", path: "first.json", mappings: [{ from: "font", to: "font" }] };
        const petals = [blank, zed, blank, { ...zed, path: "second.json" }];
        const source = config({ petals });
        const other = { name: "app", path: "app.json", petal: { ...zed, name: "app" } };

        const effective = new PetalResolver(source, [other]).resolve();
        expect(effective.read("petals")).toEqual([...petals, other.petal]);
        expect(effective.read("petals[4]")).not.toBe(other.petal);
        expect(source.read("petals")).toHaveLength(4);

        const duplicate = { name: "zed", path: "zed.json", petal: zed };
        expect(() => new PetalResolver(source, [duplicate], "config.json").resolve())
            .toThrow(/config\.json.*petals\[1\].*zed\.json/);
    });
});

describe("External petal seeds", () => {
    test("reports malformed templates before the generic petal shape error", async () => {
        const path = join(root, "zed.json");
        await writeFile(path, JSON.stringify({ seeds: { family: 3 } }));
        await expect(new PetalLoader(root).load()).rejects.toThrow(`Invalid seed 'family' in '${path}'`);
    });

    test("keeps a prototype key visible for validation and retains the external origin", async () => {
        const path = join(root, "zed.json");
        await writeFile(path, JSON.stringify({
            path: "~/editor.json", seeds: { ["__proto__"]: "font.face" },
            mappings: [{ from: "font.face", to: "family" }],
        }));
        const files = await new PetalLoader(root).load();
        const source = config({ petals: [{ name: "", path: "", mappings: [] }] });
        const { content, origins } = new PetalResolver(source, files, "main.json").resolveWithOrigins();
        expect(origins).toEqual(["main.json ('petals[0]')", path]);
        expect(Object.hasOwn(content.read<JsonObject>("petals[1].seeds")!, "__proto__")).toBe(true);
    });
});
