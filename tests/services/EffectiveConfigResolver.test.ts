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

describe("Config-defined seeds", () => {
    test("isolates repeated names by position and keeps the global fallback for other petals", () => {
        const source = config({
            choices: { first: false, second: null, fallback: 0, zed: "editor" },
            seeds: { choice: "choices.fallback", current: "choices.${petal.name}" },
            petals: [
                { name: "zed", seeds: { choice: "choices.first" } },
                { name: "", path: "", mappings: [] },
                { name: "zed", seeds: { choice: "choices.second", local: "choices.${petal.name}" } },
                { name: "other" },
            ],
        });
        const before = structuredClone(source.read());
        const view = new EffectiveConfigResolver(source).resolve();
        expect(view.readMapping("choice", { name: "zed", index: 0 })).toBe(false);
        expect(view.readMapping("choice", { name: "zed", index: 2 })).toBeNull();
        expect(view.readMapping("choice", { name: "other", index: 3 })).toBe(0);
        expect(view.readMapping("local", { name: "zed", index: 2 })).toBe("editor");
        expect(() => view.readMapping("local", { name: "zed", index: 0 })).toThrow("does not exist");
        expect(view.readMapping("current", { name: "zed", index: 0 })).toBe("editor");
        expect(view.read("choice")).toBe(0);
        expect(view.read("current")).toBeUndefined();
        expect(view.read("local")).toBeUndefined();
        expect(view.read("petals")).toEqual(source.read("petals"));
        expect(source.read()).toEqual(before);
    });

    test("reads computed values and defers invalid selections and missing selectors until use", () => {
        const source = config({
            theme: { palette: "night" }, palettes: { night: { "app.v2": "dark" } },
            seeds: { colors: "theme.active.${petal.name}", unused: "fonts.${font.face}" },
        });
        const resolver = new EffectiveConfigResolver(source);
        const petal = { name: "app.v2", index: 0 };
        expect(resolver.resolve().readMapping("colors", petal)).toBe("dark");
        source.set("theme.palette", "other");
        const view = resolver.resolve();
        expect(view.read("theme.palette")).toBe("other");
        expect(() => view.read("unused")).toThrow("Missing reference 'font.face'");
        expect(() => view.readMapping("colors", petal)).toThrow("Active palette 'other' is not defined");
    });

    test.each(["active_palette", "palettes", "bad-name", "__proto__", "constructor", "prototype"])(
        "reports the declaration site for invalid or reserved seed %s", name => {
            const seeds = { [name]: "data.value" };
            const global = new EffectiveConfigResolver(config({ seeds }), "main.json");
            const local = new EffectiveConfigResolver(config({ petals: [{ name: "zed", seeds }] }), "main.json");
            expect(() => global.resolve()).toThrow(`Invalid seed '${name}' in 'main.json'`);
            expect(() => local.resolve()).toThrow(`Invalid seed '${name}' in 'main.json ('petals[0]')'`);
        },
    );

    test("reports the external declaration site when a local seed references a global seed", () => {
        const resolver = new EffectiveConfigResolver(config({ seeds: { family: "font.face" } }));
        const petal = {
            name: "app", path: "settings.json", seeds: { label: "family.short" },
            mappings: [{ from: "label", to: "editor" }],
        };
        expect(() => resolver.resolve([], [{ name: "app", path: "petals/app.json", petal }]))
            .toThrow("Definition 'label' in 'petals/app.json' cannot reference seed 'family'");
    });
});

describe("Effective config previews", () => {
    test("copies nested fallback pairs in both global and petal listings", () => {
        const global = { size: { path: "font.size", fallback: "sizes.default" } };
        const zed = { name: "zed", seeds: { size: { path: "font.editor", fallback: "sizes.editor" } } };
        const source = config({ seeds: global, petals: [zed], sizes: { default: 12, editor: 14 } });
        const view = new EffectiveConfigResolver(source).resolve();
        const context = view.ctx("zed");
        const listing = view.listSeeds(context);
        Object.assign(listing.global.size!, { fallback: "changed" });
        Object.assign(listing.petals[0]!.seeds.size!, { path: "changed" });

        expect(view.listSeeds()).toEqual({ global, petals: [zed] });
        expect(view.read("size")).toBe(12);
        expect(view.readMapping("size", context)).toBe(14);
    });

    test("lists repeated inline names independently and refuses to guess which entry to preview", () => {
        const global = { family: "font.face" };
        const first = { name: "zed", seeds: { family: "font.editor" } };
        const second = { name: "zed", seeds: { family: "font.terminal" } };
        const source = config({ seeds: global, petals: [first, second] });
        const view = new EffectiveConfigResolver(source).resolve();

        expect(view.listSeeds()).toEqual({ global, petals: [first, second] });
        expect(() => view.ctx("zed")).toThrow("Petal 'zed' is ambiguous");
        expect(() => view.ctx("Zed")).toThrow("Unknown petal 'Zed'");
    });

    test("returns independent template maps and previews a local override without affecting global queries", () => {
        const global = { family: "font.face" };
        const app = { name: "app[0]", seeds: { family: "font.editor" } };
        const source = config({
            font: { face: "Mono", editor: "Lilex" }, seeds: global, petals: [{ name: "" }, app],
        });
        const view = new EffectiveConfigResolver(source).resolve();
        const context = view.ctx("app[0]");
        expect(context).toEqual({ name: "app[0]", index: 1 });
        const listing = view.listSeeds(context);
        Object.assign(listing.global, { family: "changed" });
        Object.assign(listing.petals[0]!.seeds, { family: "changed" });

        expect(view.listSeeds(context)).toEqual({ global, petals: [app] });
        expect(view.read("family", context)).toBe("Lilex");
        expect(view.read("family")).toBe("Mono");
        expect(view.read("family", context)).toBe(view.readMapping("family", context));
    });

    test("allows a petal with no local seeds to bind a contextual global template", () => {
        const global = { profile: "apps.${petal.name}" };
        const view = new EffectiveConfigResolver(config({
            seeds: global, apps: { zed: 0 }, petals: [{ name: "zed" }],
        })).resolve();

        const context = view.ctx("zed");
        expect(view.listSeeds(context)).toEqual({ global, petals: [] });
        expect(view.read("profile", context)).toBe(0);
        expect(view.read("profile")).toBeUndefined();
    });

    test("excludes bundled seeds even when there are no user declarations or petals", () => {
        const view = new EffectiveConfigResolver(config({})).resolve();
        expect(view.listSeeds()).toEqual({ global: {}, petals: [] });
        expect(() => view.ctx("zed")).toThrow("Unknown petal 'zed'");
    });
});
