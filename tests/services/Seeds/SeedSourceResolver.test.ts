import { describe, expect, test } from "bun:test";
import type { JsonObject, JsonValue } from "../../../models/Contents/JsonContent";
import { SeedSourceResolver } from "../../../services/Seeds/SeedSourceResolver";
import { isBlankPetal, isBloomConfig, isConfiguredPetal } from "../../../utils/validation";

describe("SeedSourceResolver", () => {
    const defaults = { bundled: "theme.current" };
    const starter = { name: "", path: "", mappings: [] };

    test("keeps a declaration's original index and file even after skipping empty maps", () => {
        const data: JsonObject = {
            seeds: { family: "font.face" },
            petals: [
                { ...starter, seeds: {} },
                { name: "zed", seeds: { family: "editor.face" } },
                { name: "ghostty", seeds: { family: "terminal.face" } },
            ],
        };
        const resolver = new SeedSourceResolver(data, defaults);
        expect(resolver.collect("main.json", ["starter", "inline", "ghostty.json"])).toEqual([
            { origin: "main.json", seeds: { family: "font.face" } },
            { origin: "inline", seeds: { family: "editor.face" }, petal: "zed", petalIndex: 1 },
            { origin: "ghostty.json", seeds: { family: "terminal.face" }, petal: "ghostty", petalIndex: 2 },
        ]);
    });

    test("accepts omitted and empty maps but rejects a populated starter", () => {
        const resolver = new SeedSourceResolver({}, defaults);
        expect(resolver.collect("main.json", [])).toEqual([]);
        expect(resolver.resolve({}, "main.json")).toBeUndefined();
        expect(isBlankPetal({ ...starter, seeds: {} })).toBe(true);
        const populated = { ...starter, seeds: { family: "font.face" } };
        expect(isBlankPetal(populated)).toBe(false);
        expect(isBloomConfig({ petals: [populated] })).toBe(false);
        const invalid = new SeedSourceResolver({ petals: [populated] }, defaults);
        expect(() => invalid.collect("main.json", [])).toThrow(/family.*main.json.*petals\[0\].*nonblank petal/);
    });

    const invalid: JsonValue[] = [null, false, [], "font.face", { family: null }, { family: "  " }];
    test.each(invalid.map(seeds => ({ seeds })))(
        "uses the same map shape in config and petal validation (%j)", ({ seeds }) => {
            const petal = { name: "zed", path: "app.json", mappings: [{ from: "family", to: "font" }], seeds };
            expect(isConfiguredPetal(petal)).toBe(false);
            expect(isBloomConfig({ petals: [], seeds })).toBe(false);
            expect(isBlankPetal({ ...starter, seeds })).toBe(false);
            const resolver = new SeedSourceResolver({}, defaults);
            expect(() => resolver.resolve(seeds, "main.json")).toThrow("main.json");
            expect(() => resolver.resolve(seeds, "app.json", { name: "app", index: 0 })).toThrow("app.json");
        },
    );

    test.each(["bundled", "font", "palettes", "petals"])("protects %s in both scopes", name => {
        const resolver = new SeedSourceResolver({ font: null, palettes: {} }, defaults);
        const map = { [name]: "other.path" };
        expect(() => resolver.resolve(map, "main.json")).toThrow(`Invalid seed '${name}' in 'main.json'`);
        expect(() => resolver.resolve(map, "app.json", { name: "app", index: 0 }))
            .toThrow(`Invalid seed '${name}' in 'app.json'`);
    });
});
