import { describe, expect, test } from "bun:test";
import { JsonContent, type JsonObject } from "../models/Contents/JsonContent";
import { ConfigPathResolver } from "../services/ConfigPathResolver";

function config(data: JsonObject) {
    return new ConfigPathResolver(
        new JsonContent(
            "config",
            data,
            new ArrayBuffer(0)
        )
    );
}

describe("Bloom config paths", () => {
    test("keeps static paths and missing static queries unchanged", () => {
        const source = config({ font: { face: "Mono" }, fonts: ["Mono"] });
        expect(source.read("font.face")).toBe("Mono");
        expect(source.read("fonts[0]")).toBe("Mono");
        expect(source.read("font.missing")).toBeUndefined();
    });

    test("combines several selectors, static indexes and dynamic indexes", () => {
        const source = config({
            active: { names: ["night"], slot: 0 },
            app: "terminal",
            presets: { "night-dark": [{ terminal: "midnight" }] },
        });
        const path = "presets.${active.names[0]}-dark[${active.slot}].${app}";
        expect(source.read(path)).toBe("midnight");
    });

    test("returns final values unchanged, including literal placeholder text", () => {
        const values = [false, 0, 3.5, "", null, [1, "two"], { "1": "magenta" }, "${literal}"];
        const source = config({ selected: "star", presets: { star: values } });
        for (const [index, value] of values.entries()) {
            expect(source.read(`presets.\${selected}[${index}]`)).toEqual(value);
        }
    });

    test("treats path syntax inside a selected name as literal key text", () => {
        const name = "dark.v2[0]\\alt";
        const source = config({ name, presets: { [name]: "literal" } });
        expect(source.read("presets.${name}")).toBe("literal");
    });

    test("supports a literal placeholder key with an escaped dollar sign", () => {
        const source = config({ "${name}": "literal", name: "other" });
        expect(source.read("\\${name}")).toBe("literal");
    });

    test.each(["${}", "${   }", "a.${name", "a.${name}}", "${outer.${inner}}"])(
        "rejects malformed placeholder %s",
        path => expect(() => config({ name: "a" }).read(path)).toThrow("Malformed placeholder"),
    );

    test("rejects invalid selectors without coercing them into keys", () => {
        for (const value of [null, false, true, {}, ["x"], "", "  ", -1, 1.5]) {
            const source = config({ value });
            expect(() => source.read("items.${value}")).toThrow("nonblank string or a nonnegative integer");
        }
    });

    test("rejects self-references and indirect cycles without recursion", () => {
        const source = config({ self: "${self}", a: "${b}", b: "${a}" });
        expect(() => source.read("${self}")).toThrow("Recursive interpolation");
        expect(() => source.read("${a}")).toThrow("Recursive interpolation");
    });

    test("distinguishes missing references, invalid indexes and unresolved paths", () => {
        const source = config({ name: "night", presets: {} });
        expect(() => source.read("presets.${absent}")).toThrow("Missing reference 'absent'");
        expect(() => source.read("items[${name}]")).toThrow("Invalid path 'items[night]'");
        expect(() => source.read("presets.${name}")).toThrow("path 'presets.night' resolved from 'presets.${name}'");
    });

    test("only looks up config keys, even for expression-like input", () => {
        const source = config({ presets: { 2: "two" } });
        expect(() => source.read("presets.${1 + 1}")).toThrow("Missing reference");
        expect(() => source.read("${process.env.HOME}")).toThrow("Missing reference");
        expect(() => source.read("${toString}")).toThrow("Missing reference");
    });
});

describe("ConfigPathResolver context", () => {
    test("binds petal.name only for explicit contextual reads", () => {
        const paths = config({ petal: { name: "saved" }, items: { saved: 1, "night.v2": 2 } });
        const path = "items.${petal.name}";
        expect(paths.read(path)).toBe(1);
        expect(paths.expand(path, { petalName: "night.v2" })).toBe("items.night\\.v2");
        expect(paths.read(path, { petalName: "night.v2" })).toBe(2);
        expect(() => paths.read(path, {})).toThrow("Missing petal context");
        expect(paths.read(path)).toBe(1);
    });

    test("inspects references without requiring values or matching escaped placeholders", () => {
        const paths = config({});
        expect(paths.references("fonts.${ font.face }.\\${literal}.${petal.name}[${slot}]"))
            .toEqual(["font.face", "petal.name", "slot"]);
        expect(() => paths.references("${outer.${inner}}")).toThrow("Malformed placeholder");
    });
});

describe("Direct collection selections", () => {
    test("extracts the collection and trimmed selector without resolving their values", () => {
        const paths = config({});
        expect(paths.selection("palettes.${theme.palette}")).toEqual({
            collection: "palettes", selector: "theme.palette",
        });
        expect(paths.selection("profiles.desktop.${ choices[0] }")).toEqual({
            collection: "profiles.desktop", selector: "choices[0]",
        });
    });

    test("leaves static, compound, escaped and nested lookups to ordinary resolution", () => {
        const paths = config({});
        for (const path of [
            "font.face", "${name}", "fonts.${face}.size", "fonts.${face}.${app}", "fonts.dark-${face}",
            "fonts.\\${face}", "fonts\\.${face}", "fonts[${slot}]", "fonts.${face}${face}",
        ]) {
            expect(paths.selection(path)).toBeUndefined();
        }
    });
});
