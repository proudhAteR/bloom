import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JsonContent, type JsonObject } from "../../models/Contents/JsonContent";
import { EffectiveConfigResolver } from "../../services/EffectiveConfigResolver";

function config(data: JsonObject) {
    return new JsonContent("config", data, new ArrayBuffer(0));
}

describe("EffectiveConfigResolver", () => {
    test("resolves a bundled seed against the computed palette without mutating the source", () => {
        const source = config({
            theme: { palette: "night", variant: "italic" },
            palettes: { night: { zed: { regular: "Night", italic: "Night Italic" } } },
        });
        const original = structuredClone(source.read());
        const effective = new EffectiveConfigResolver(source).resolve();

        expect(effective.read("theme.active.zed.regular")).toBe("Night");
        expect(effective.read("active_palette.${theme.variant}", "zed")).toBe("Night Italic");
        expect(effective.read("theme.active.zed")).not.toBe(effective.read("palettes.night.zed"));
        expect(source.read()).toEqual(original);
    });

    test("sees pending overrides without changing an earlier view", () => {
        const source = config({
            theme: { palette: "night" },
            palettes: { night: { ghostty: "Night" }, dawn: { ghostty: "Dawn" } },
        });
        const resolver = new EffectiveConfigResolver(source);
        const first = resolver.resolve();
        source.set("theme.palette", "dawn");
        const second = resolver.resolve();

        expect(first.read("active_palette", "ghostty")).toBe("Night");
        expect(second.read("active_palette", "ghostty")).toBe("Dawn");
        expect(source.read("theme.active")).toBeUndefined();
    });

    test("combines external sources and reloads changes without persisting them", async () => {
        const root = await mkdtemp(join(tmpdir(), "bloom-effective-"));
        const palettes = join(root, "palettes");
        const petals = join(root, "petals");
        const source = config({ theme: { palette: "night" }, font: { face: "Mono" } });
        const before = structuredClone(source.read());
        const resolver = new EffectiveConfigResolver(source, join(root, "config.json"));

        try {
            const empty = await resolver.load(palettes, petals);
            expect(empty.read("font.face")).toBe("Mono");
            expect(() => empty.read("active_palette", "zed")).toThrow("No palettes are defined.");

            await mkdir(palettes);
            await mkdir(petals);
            const palette = join(palettes, "night.json");
            await writeFile(palette, '{"zed":"Night"}');
            await writeFile(join(petals, "zed.json"), JSON.stringify({
                path: "~/settings.json", mappings: [{ from: "active_palette", to: "theme" }],
            }));

            const first = await resolver.load(palettes, petals);
            expect(first.read("petals[0].name")).toBe("zed");
            expect(first.read("petals[0].mappings[0].from")).toBe("active_palette");
            await writeFile(palette, '{"zed":"Midnight"}');
            const second = await resolver.load(palettes, petals);
            expect(first.read("active_palette", "zed")).toBe("Night");
            expect(second.read("active_palette", "zed")).toBe("Midnight");
            expect(source.read()).toEqual(before);
        } finally {
            await rm(root, { recursive: true, force: true });
        }
    });

    test("keeps the original source intact after a computed destination conflict", () => {
        const source = config({ theme: { active: null } });
        const resolver = new EffectiveConfigResolver(source);
        const external = [{ name: "night", palette: { zed: "Night" }, path: "night.json" }];
        expect(() => resolver.resolve(external)).toThrow("theme.active");
        expect(source.read()).toEqual({ theme: { active: null } });
    });
});
