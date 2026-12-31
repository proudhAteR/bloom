import { describe, expect, test } from "bun:test";
import { JsonContent, type JsonObject, type JsonValue } from "../models/Contents/JsonContent";
import { EffectiveConfigResolver } from "../services/EffectiveConfigResolver";
import { PaletteResolver } from "../services/Palettes/PaletteResolver";

function config(data: JsonValue) {
    return new JsonContent("config", data, new ArrayBuffer(0));
}

function resolve(data: JsonValue) {
    return new EffectiveConfigResolver(config(data)).resolve();
}

describe("inline palette resolution", () => {
    test("exposes the selected palette through the parent and placeholder reads", () => {
        const palette = { variant: "italic", zed: ["Night", "Dusk"] };
        const effective = resolve({
            theme: { palette: "night" },
            palettes: { night: palette },
            variants: { italic: "Night Italic" },
        });

        expect(effective.read("theme")).toEqual({ palette: "night", active: palette });
        expect(effective.read("variants.${theme.active.variant}")).toBe("Night Italic");
        expect(effective.read("active_palette[1]", "zed")).toBe("Dusk");
        expect(effective.read("active_palette[1]")).toBeUndefined();
    });

    test("only dependent reads report an unavailable palette", () => {
        const effective = resolve({
            theme: { palette: "missing", activeLabel: "unchanged" },
            palettes: { night: {}, dawn: {} },
            font: { face: "Mono" },
        });

        expect(effective.read("theme.activeLabel")).toBe("unchanged");
        expect(effective.read("font.face")).toBe("Mono");
        expect(effective.read("active_palette")).toBeUndefined();
        expect(() => effective.read("active_palette", "zed")).toThrow("Defined palettes: dawn, night.");
        expect(() => effective.read("other.${absent}")).toThrow("Missing reference 'absent'");
    });

    test("resolves inline palettes for active and palettes lookups", () => {
        const palettes = {
            catppuccin: {
                ghostty: "Catppuccin Mocha",
                zed: {
                    regular: "Catppuccin Mocha",
                    italic: "Catppuccin Mocha Italic",
                },
            },
            kanagawa: {
                ghostty: "Kanagawa Dragon",
                zed: {
                    regular: "Kanagawa Dragon",
                    italic: "Kanagawa Dragon Italic",
                },
            },
        };
        const source: JsonObject = {
            theme: { palette: "catppuccin", variant: "regular" },
            palettes,
            petals: [],
            "custom.path": { "literal.key": "untouched" },
            selector: "custom.path",
        };
        const effective = resolve(source);

        expect(effective.read("palettes")).toEqual(palettes);
        expect(effective.read("theme.active")).toEqual(palettes.catppuccin);
        expect(effective.read("theme.active.zed.${theme.variant}")).toBe(
            "Catppuccin Mocha",
        );
        expect(effective.read("palettes.${theme.palette}.ghostty")).toBe(
            "Catppuccin Mocha",
        );
        expect(effective.read("${selector}")).toEqual({ "literal.key": "untouched" });
        expect(effective.read("theme.palette")).toBe("catppuccin");
    });

    test("resolves the petal-scoped active_palette macro from a petal name", () => {
        const effective = resolve({
            theme: { palette: "catppuccin", variant: "italic" },
            palettes: {
                catppuccin: {
                    ghostty: "Catppuccin Mocha",
                    zed: { regular: "Catppuccin Mocha", italic: "Catppuccin Mocha Italic" },
                },
            },
        });

        expect(effective.read("active_palette", "ghostty")).toBe("Catppuccin Mocha");
        expect(effective.read("active_palette.${theme.variant}", "zed")).toBe(
            "Catppuccin Mocha Italic",
        );
        expect(effective.read("active_palette")).toBeUndefined();
        expect(effective.read("active_palette.ghostty")).toBeUndefined();
        expect(effective.read("active_palette", "starship")).toBeUndefined();

        const literal = resolve({
            theme: { palette: "catppuccin" },
            palettes: { catppuccin: { "night.v2": "Literal key" } },
        });
        expect(literal.read("active_palette", "night.v2")).toBe("Literal key");
    });

    test("allows absent and empty palette sections without an active value", () => {
        const absent = resolve({ petals: [] });
        expect(absent.read("palettes")).toEqual({});
        expect(absent.read("theme.palette")).toBeUndefined();
        expect(absent.read("theme.active")).toBeUndefined();
        expect(absent.read("theme.active.ghostty")).toBeUndefined();

        const empty = resolve({
            theme: { palette: "", variant: "" },
            palettes: {},
            petals: [],
        });
        expect(empty.read("palettes")).toEqual({});
        expect(empty.read("theme.active")).toBeUndefined();
        expect(empty.read("theme.palette")).toBe("");
        expect(empty.read("theme.active.ghostty")).toBeUndefined();
        expect(() => empty.read("palettes.${theme.palette}.ghostty"))
            .toThrow("nonblank string");

        const missingSelection = resolve({
            theme: { palette: "missing", variant: "regular" },
            palettes: { catppuccin: { ghostty: "Catppuccin Mocha" } },
        });
        expect(() => missingSelection.read("theme.active")).toThrow(
            "Active palette 'missing' is not defined in 'palettes'. Defined palettes: catppuccin.",
        );
        expect(missingSelection.read("theme.palette")).toBe("missing");
        expect(() => missingSelection.read("theme.active.ghostty"))
            .toThrow("Active palette 'missing' is not defined in 'palettes'");
        expect(() => missingSelection.read("palettes.${theme.palette}.ghostty"))
            .toThrow("Active palette 'missing' is not defined in 'palettes'");
        expect(missingSelection.read("palettes.catppuccin.ghostty")).toBe(
            "Catppuccin Mocha",
        );
    });

    test("preserves non-object theme data and arbitrary keys named presets", () => {
        const effective = resolve({
            font: { face: "star" },
            presets: { star: { colors: { "1": "magenta" } } },
            theme: "new",
        });
        expect(effective.read("theme")).toBe("new");
        expect(effective.read("palettes")).toEqual({});
        expect(effective.read("presets.${font.face}.colors")).toEqual({
            "1": "magenta",
        });

        const nullable = resolve({ theme: null });
        expect(nullable.read("theme")).toBeNull();
        expect(nullable.read("palettes")).toEqual({});
    });

    test("changes selections without mutating the original data", () => {
        const sharedPalettes = {
            catppuccin: { ghostty: "Catppuccin Mocha" },
            kanagawa: { ghostty: "Kanagawa Dragon" },
        };
        const firstSource: JsonObject = {
            theme: { palette: "catppuccin", variant: "regular" },
            palettes: sharedPalettes,
            petals: [],
        };
        const secondSource: JsonObject = {
            ...firstSource,
            theme: { palette: "kanagawa", variant: "regular" },
        };
        const firstBefore = structuredClone(firstSource);
        const secondBefore = structuredClone(secondSource);

        const first = resolve(firstSource);
        const second = resolve(secondSource);

        expect(first.read("theme.active.ghostty")).toBe("Catppuccin Mocha");
        expect(second.read("theme.active.ghostty")).toBe("Kanagawa Dragon");
        expect(firstSource).toEqual(firstBefore);
        expect(secondSource).toEqual(secondBefore);
        expect(first.read("palettes")).not.toBe(sharedPalettes);
        expect(second.read("palettes")).not.toBe(sharedPalettes);

        const firstActive = first.read("theme.active") as JsonObject;
        firstActive.ghostty = "Changed in effective view";
        expect(firstSource).toEqual(firstBefore);
        expect(sharedPalettes.catppuccin.ghostty).toBe("Catppuccin Mocha");
        expect(second.read("theme.active.ghostty")).toBe("Kanagawa Dragon");
    });

    test.each(["${literal}", "constructor", "__proto__"])(
        "selects the literal own palette key %s without treating it as a path",
        name => {
            const effective = resolve({
                theme: { palette: name },
                palettes: { [name]: { ghostty: "Night" } },
            });
            expect(effective.read("active_palette", "ghostty")).toBe("Night");
        },
    );

    test("resolves nested variants and dotted palette names literally", () => {
        const name = "night.v2[0]\\alt";
        const effective = resolve({
            theme: { palette: name, variant: "italic" },
            palettes: {
                [name]: {
                    ghostty: "Night",
                    zed: { regular: "Night", italic: "Night Italic" },
                },
            },
        });

        expect(effective.read("theme.active.zed.${theme.variant}")).toBe(
            "Night Italic",
        );
        expect(effective.read("palettes.${theme.palette}.ghostty")).toBe("Night");
        expect(Object.hasOwn(effective.read("palettes") as JsonObject, name)).toBe(true);
    });

    test.each([null, { ghostty: "Captured" }])("rejects a saved computed destination %#", active => {
        expect(() => resolve({ theme: { active } })).toThrow("theme.active");
    });
});

describe("PaletteResolver", () => {
    test("combines isolated definitions and selects an entry from the returned collection", () => {
        const night = { zed: { regular: "Night" } };
        const dawn = { zed: { regular: "Dawn" } };
        const source = config({ theme: { palette: "night" }, palettes: { dawn } });
        const files = [{ name: "night", palette: night, path: "night.json" }];
        const { palettes, selection } = new PaletteResolver(source, files).resolve();

        expect(palettes).toEqual({ dawn, night });
        expect(palettes.dawn?.zed).not.toBe(dawn.zed);
        expect(palettes.night?.zed).not.toBe(night.zed);
        expect(selection).toEqual({ state: "ready", value: night });
        if (selection.state === "ready") expect(palettes.night).toBe(selection.value);
        expect(source.read()).toEqual({ theme: { palette: "night" }, palettes: { dawn } });
    });

    test("distinguishes an absent selection from a missing named palette", () => {
        const absent = new PaletteResolver(config({})).resolve();
        const missing = new PaletteResolver(config({ theme: { palette: "missing" } })).resolve();

        expect(absent.selection).toEqual({ state: "absent" });
        expect(missing.selection).toEqual({
            state: "unavailable",
            reason: "Active palette 'missing' is not defined in 'palettes'. No palettes are defined.",
        });
    });

    test.each([
        [null, "must be a JSON object"],
        [[], "must be a JSON object"],
        ["config", "must be a JSON object"],
        [{ palettes: null }, "'palettes' section must be an object"],
        [{ palettes: [] }, "'palettes' section must be an object"],
        [{ palettes: "catppuccin" }, "'palettes' section must be an object"],
        [{ palettes: { catppuccin: null } }, "Palette 'catppuccin' in 'palettes' must be a JSON object"],
        [{ palettes: { catppuccin: [] } }, "Palette 'catppuccin' in 'palettes' must be a JSON object"],
        [{ palettes: { catppuccin: "mocha" } }, "Palette 'catppuccin' in 'palettes' must be a JSON object"],
        [{ palettes: { "": {} } }, "Palette names in 'palettes' must be nonblank"],
        [{ palettes: { "  ": {} } }, "Palette names in 'palettes' must be nonblank"],
        [{ theme: { palette: null } }, "'theme.palette' must be a string"],
        [{ theme: { palette: 3 } }, "'theme.palette' must be a string"],
        [{ theme: { palette: {} } }, "'theme.palette' must be a string"],
    ])("rejects invalid palette shape %#", (data, message) => {
        expect(() => new PaletteResolver(config(data as JsonValue)).resolve()).toThrow(message);
    });
});
