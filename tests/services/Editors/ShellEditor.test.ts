import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { ShellEditor } from "../../../services/Editors/ShellEditor";
import { petalTempPath } from "../../../utils/file";

describe("ShellEditor", () => {
    const editor = new ShellEditor();
    let directory: string;
    let source: string;
    let app: string;

    beforeEach(async () => {
        directory = await mkdtemp(join(tmpdir(), "bloom-shell-editor-"));
        source = join(directory, "config.fish");
        app = basename(directory);
    });

    afterEach(async () => {
        await rm(directory, { recursive: true, force: true });
        await rm(petalTempPath(app), { recursive: true, force: true });
    });

    test("clones exact bytes and writes only the selected literals to the working copy", async () => {
        const text = '\uFEFFset -g COLOR "red"  # bloom:color\r\n'
            + "# 🌿 Café\n\tset -g SIZE 12\t# bloom:size\rstarship init fish | source";
        const original = Buffer.from(text);
        await writeFile(source, original);

        const content = await editor.clone(source, app);
        try {
            expect(content.name).toBe(app);
            expect(content.read("color")).toBe("red");
            expect(await readFile(content.tmp)).toEqual(original);
            await content.apply(content.tmp);
            expect(await readFile(content.tmp)).toEqual(original);

            content.set("color", "#7aa2f7").set("size", 8);
            expect(await readFile(content.tmp)).toEqual(original);
            await content.apply(content.tmp);

            const expected = text.replace('"red"', '"#7aa2f7"').replace("12", "8");
            expect(await readFile(content.tmp)).toEqual(Buffer.from(expected));
            expect(Buffer.from(content.snapshot)).toEqual(original);
            expect(await readFile(source)).toEqual(original);
        } finally {
            await content.cleanup();
        }
        expect(existsSync(content.tmp)).toBe(false);
        expect(await readFile(source)).toEqual(original);
    });

    test("reopens an edited preview with the same marker and no added BOM or newline", async () => {
        const preview = join(directory, "preview.fish");
        const text = "set -g COLOR 'red' # bloom:color";
        await writeFile(source, text);
        const first = await editor.clone(source, app);
        try {
            await first.set("color", "green").apply(Bun.file(preview));
            expect(await readFile(first.tmp, "utf8")).toBe(text);
        } finally {
            await first.cleanup();
        }

        const second = await editor.clone(preview, app);
        try {
            expect(second.read("color")).toBe("green");
            await second.set("color", "blue").apply(second.tmp);
            expect(await readFile(second.tmp)).toEqual(Buffer.from(text.replace("red", "blue")));
        } finally {
            await second.cleanup();
        }
        expect(await readdir(petalTempPath(app))).toEqual([]);
    });

    test("edits the indexed lines even if a caller changes a returned snapshot", async () => {
        const original = "A=one # bloom:a\n# keep this comment\n";
        await writeFile(source, original);
        const content = await editor.clone(source, app);
        try {
            const spread = { ...content };
            expect(spread).not.toHaveProperty("document");
            expect(spread).not.toHaveProperty("lines");
            expect(spread).not.toHaveProperty("targets");
            content.read().shift();
            content.data[0]!.ending = "";
            await content.set("a", "red").apply(content.tmp);
            expect(await readFile(content.tmp, "utf8")).toBe(original.replace("one", "red"));
            expect(await readFile(source, "utf8")).toBe(original);
        } finally {
            await content.cleanup();
        }
    });

    test("failed edits leave both the destination and working file unchanged", async () => {
        const original = "set -g COLOR red # bloom:color\n";
        await writeFile(source, original);
        const content = await editor.clone(source, app);
        try {
            content.set("color", "green");
            expect(() => content.set("color", "$(cmd)")).toThrow(TypeError);
            expect(() => content.set("missing", 1)).toThrow(TypeError);
            expect(content.read("color")).toBe("green");
            expect(await readFile(content.tmp, "utf8")).toBe(original);
            expect(await readFile(source, "utf8")).toBe(original);
        } finally {
            await content.cleanup();
        }
        expect(await readdir(petalTempPath(app))).toEqual([]);
    });

    test.each([
        ["duplicate keys", Buffer.from("A=red # bloom:color\nB=blue # bloom:color")],
        ["dynamic values", Buffer.from('set -g COLOR "$OTHER" # bloom:color')],
    ] as const)("rejects %s before creating a working file", async (_, bytes) => {
        await writeFile(source, bytes);
        await expect(editor.clone(source, app)).rejects.toThrow(TypeError);
        expect(existsSync(petalTempPath(app))).toBe(false);
        expect(await readFile(source)).toEqual(bytes);
    });

    test("reports a consistent error for invalid UTF-8 before creating a working file", async () => {
        const bytes = Buffer.from([0x23, 0x20, 0xff]);
        await writeFile(source, bytes);

        await expect(editor.clone(source, app)).rejects.toThrow(
            "Shell configuration must contain valid UTF-8.",
        );
        expect(existsSync(petalTempPath(app))).toBe(false);
        expect(await readFile(source)).toEqual(bytes);
    });
});
