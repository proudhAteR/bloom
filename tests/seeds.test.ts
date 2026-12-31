import { describe, expect, test } from "bun:test";
import { JsonContent, type JsonObject } from "../models/Contents/JsonContent";
import type { SeedMap } from "../models/Seed";
import { SeedResolver } from "../services/Seeds/SeedResolver";
import { assertSeedMap, isSeedMap } from "../utils/validation";

function config(data: JsonObject = {}) {
    return new JsonContent("effective", data, new ArrayBuffer(0));
}

function resolver(data: JsonObject, seeds: SeedMap) {
    return new SeedResolver(config(data), [{ origin: "config.json", seeds }]);
}

describe("Seed lookup", () => {
    test("selects a font per petal without leaking context across reads", () => {
        const seeds = resolver({
            font: { face: "Lilex" },
            fonts: {
                Lilex: {
                    zed: { features: { liga: true } },
                    ghostty: { features: "liga" },
                },
            },
        }, { active_font: "fonts.${font.face}.${petal.name}" });

        expect(seeds.readPath("active_font.features", "zed")).toEqual({ liga: true });
        expect(seeds.readPath("active_font.features", "ghostty")).toBe("liga");
        expect(seeds.readPath("active_font.features")).toBeUndefined();
        expect(seeds.readPath("active_font.features", "zed")).toEqual({ liga: true });
    });

    test("matches only the whole leading name and preserves typed values and suffixes", () => {
        const values = [false, null, 0, 2.5, "", "${raw}", { "a.b": "literal" }, ["one"]];
        const seeds = resolver({
            values, index: 1, list_extra: "ordinary", nested: { list: 3 },
        }, { list: "values" });

        expect(seeds.readPath("list")).toEqual(values);
        values.forEach((value, index) => expect(seeds.readPath(`list[${index}]`)).toEqual(value));
        expect(seeds.readPath("list[${index}]")).toBeNull();
        expect(seeds.readPath("list[6].a\\.b")).toBe("literal");
        expect(seeds.readPath("list_extra")).toBe("ordinary");
        expect(seeds.readPath("nested.list")).toBe(3);
        expect(seeds.readPath("values[${index}]")).toBeNull();
    });

    test.each(["night.v2", "app[0]", "a\\b", "${another}"])(
        "keeps the petal name %s literal and reads suffix selectors from the root",
        name => {
            const seeds = resolver({
                petal: { name: "variant" },
                apps: { [name]: { variant: "found" } },
            }, { app: "apps.${ petal.name }" });
            expect(seeds.readPath("app.${petal.name}", name)).toBe("found");
        },
    );

    test("does not require context for escaped placeholders", () => {
        const seeds = resolver({ items: { "${petal.name}": 1 } }, { item: "items.\\${petal\\.name}" });
        expect(seeds.readPath("item")).toBe(1);
    });

    test("distinguishes static misses, absent petal entries and failed dynamic selections", () => {
        const seeds = resolver({
            selected: "night", presets: { night: {} }, missing: "nope",
        }, {
            profile: "presets.${selected}", app: "presets.${petal.name}", absent: "presets.${missing}",
        });

        expect(seeds.readPath("profile.missing")).toBeUndefined();
        expect(seeds.readPath("app", "unknown")).toBeUndefined();
        expect(seeds.readPath("profile.toString")).toBeUndefined();
        expect(() => seeds.readPath("profile.${missing}")).toThrow("presets.night.nope");
        expect(() => seeds.readPath("absent.field")).toThrow(
            "Seed 'absent' from 'config.json' using 'presets.${missing}'",
        );
    });

    test("isolates overrides and local-only seeds while retaining global defaults", () => {
        const seeds = new SeedResolver(config({ colors: { base: "blue", editor: "purple" } }), [
            { origin: "config.json", seeds: { accent: "colors.base" } },
            { origin: "zed.json", petal: "zed", seeds: { accent: "colors.editor", local: "colors.base" } },
            { origin: "fish.json", petal: "fish", seeds: { local: "colors.editor" } },
        ]);
        expect(seeds.readPath("accent", "zed")).toBe("purple");
        expect(seeds.readMapping("accent", { name: "zed", index: 0 })).toBe("purple");
        expect(seeds.readPath("accent", "fish")).toBe("blue");
        expect(seeds.readPath("accent")).toBe("blue");
        expect(seeds.readPath("local", "zed")).toBe("blue");
        expect(seeds.readPath("local", "fish")).toBe("purple");
        expect(seeds.readPath("local")).toBeUndefined();
    });

    test("copies the declarations and evaluates only used selectors", () => {
        const definitions = { choice: "selected", unused: "items.${missing}" };
        const seeds = resolver({ selected: "a" }, definitions);
        definitions.choice = "other";
        expect(seeds.readPath("choice")).toBe("a");
        expect(() => seeds.readPath("unused")).toThrow("Missing reference 'missing'");
    });
});

describe("Seed fallbacks", () => {
    const fontFeatures = {
        path: "font.${petal.name}.features.${font.face}",
        fallback: "font.${petal.name}.features.default",
    };

    test("selects a font override or the current petal's typed default", () => {
        const font = {
            face: "JetBrains Mono",
            zed: { features: { default: { calt: true }, Lilex: { liga: true, calt: true } } },
            ghostty: { features: { default: "calt", Lilex: "liga,calt" } },
        };
        const seeds = resolver({ font }, { font_features: fontFeatures });
        const zed = { name: "zed", index: 0 };

        expect(seeds.readPath("font_features")).toBeUndefined();
        expect(seeds.readPath("font_features", zed)).toEqual({ calt: true });
        expect(seeds.readMapping("font_features", zed)).toEqual({ calt: true });
        expect(seeds.readPath("font_features", "ghostty")).toBe("calt");

        font.face = "Lilex";
        expect(seeds.readPath("font_features", "ghostty")).toBe("liga,calt");
        expect(seeds.readMapping("font_features", zed)).toEqual({ liga: true, calt: true });
    });

    test.each([false, 0, "", null])("keeps %j without evaluating a broken fallback selector", value => {
        const seeds = resolver({ value }, {
            primary: { path: "value", fallback: "items.${missing}" },
            secondary: { path: "absent", fallback: "value" },
        });
        expect(seeds.readMapping("primary", { name: "zed", index: 0 })).toBe(value);
        expect(seeds.readPath("secondary")).toBe(value);
    });

    test("chooses the entire target before traversing its suffix", () => {
        const seeds = resolver({
            selected: "work",
            profiles: { work: { size: 14 }, default: { weight: 400, items: [{ "a.b": "${literal}" }] } },
            key: "a.b",
        }, {
            profile: { path: "profiles.${selected}", fallback: "profiles.default" },
            other: { path: "profiles.missing", fallback: "profiles.default" },
        });
        expect(seeds.readPath("profile.size")).toBe(14);
        expect(seeds.readPath("profile.weight")).toBeUndefined();
        expect(() => seeds.readMapping("profile.weight", { name: "zed", index: 0 })).toThrow("profile.weight");
        expect(seeds.readPath("other.items[0].${key}")).toBe("${literal}");
        expect(() => seeds.readPath("other.${missing}")).toThrow("Missing reference 'missing'");
    });

    test("requires context even when only the fallback binds a literal petal name", () => {
        const seeds = resolver({ value: true, apps: { "app[0].v2": 8 } }, {
            primary: { path: "value", fallback: "apps.${petal.name}" },
            secondary: { path: "absent", fallback: "apps.${petal.name}" },
        });
        expect(seeds.readPath("primary")).toBeUndefined();
        expect(seeds.readPath("primary", "app[0].v2")).toBe(true);
        expect(seeds.readPath("secondary", "app[0].v2")).toBe(8);
    });

    test("keeps a local fallback independent of a shadowed global and the original declaration", () => {
        const local = { path: "missing", fallback: "editor" };
        const seeds = new SeedResolver(config({ shared: 12, editor: 14 }), [
            { origin: "config.json", seeds: { size: { path: "missing", fallback: "shared" } } },
            { origin: "zed.json", petal: "zed", petalIndex: 1, seeds: { size: local } },
        ]);
        local.fallback = "shared";
        expect(seeds.readMapping("size", { name: "zed", index: 1 })).toBe(14);
        expect(seeds.readMapping("size", { name: "other", index: 0 })).toBe(12);
        expect(seeds.readPath("size")).toBe(12);
    });

    test("propagates selector failures and identifies both expanded targets when absent", () => {
        const seeds = resolver({ font: { face: "Mono" }, value: "ok", invalid: false }, {
            features: fontFeatures,
            missing: { path: "items.${unknown}", fallback: "value" },
            broken: { path: "items.${invalid}", fallback: "value" },
            alternative: { path: "absent", fallback: "items.${unknown}" },
        });
        expect(() => seeds.readPath("missing")).toThrow("Missing reference 'unknown'");
        expect(() => seeds.readPath("broken")).toThrow("Reference 'invalid' in 'items.${invalid}' must be a nonblank string");
        expect(() => seeds.readPath("alternative")).toThrow("Missing reference 'unknown'");
        const failure = /Seed 'features' from 'config.json'.*'font.zed.features.Mono'.*'font.zed.features.default'/;
        expect(() => seeds.readPath("features", "zed")).toThrow(failure);
        expect(() => seeds.readMapping("features", { name: "zed", index: 0 })).toThrow(failure);
    });

    test("reports unavailable computed paths only on the branch being read", () => {
        const seeds = new SeedResolver(config({ value: "ok" }), [{
            origin: "config.json",
            seeds: {
                valid: { path: "value", fallback: "profile.current" },
                invalid: { path: "profile.current", fallback: "value" },
                missing: { path: "absent", fallback: "profile.current" },
            },
        }], [{ origin: "defaults", computed: { "profile.current": "profiles.${selected}" } }]);
        seeds.materialize(() => ({ state: "unavailable", reason: "No such profile" }));
        expect(seeds.readPath("valid")).toBe("ok");
        expect(() => seeds.readPath("invalid")).toThrow("No such profile");
        expect(() => seeds.readPath("missing")).toThrow("No such profile");
    });
});

describe("Seed validation", () => {
    test("accepts mixed declarations and rejects malformed pairs at their declaration site", () => {
        const valid = { family: "font.face", features: { path: "chosen", fallback: "defaults" } };
        expect(isSeedMap(valid)).toBe(true);
        for (const entry of [
            {}, { path: "chosen" }, { fallback: "defaults" }, { path: " ", fallback: "defaults" },
            { path: "chosen", fallback: "" }, { path: "chosen", fallback: true },
            { ...valid.features, extra: "ignored" }, [valid.features], null,
        ]) {
            const map = { ...valid, broken: entry };
            expect(isSeedMap(map)).toBe(false);
            expect(() => assertSeedMap(map, "zed.json")).toThrow("Invalid seed 'broken' in 'zed.json'");
        }
    });

    test("checks unused fallback syntax and rejects seed references in either path", () => {
        for (const fallback of ["items.${", "items..key", "items.__proto__", "items.${constructor}"]) {
            expect(() => resolver({ value: true }, { choice: { path: "value", fallback } }))
                .toThrow("Invalid seed 'choice' in 'config.json'");
        }
        expect(() => resolver({}, { a: { path: "data", fallback: "a" } })).toThrow("cannot reference seed 'a'");
        expect(() => resolver({}, { a: { path: "b", fallback: "data" }, b: "data" })).toThrow("cannot reference seed 'b'");
        expect(() => resolver({}, {
            a: { path: "first", fallback: "b.field" }, b: { path: "second", fallback: "a" },
        })).toThrow("cannot reference seed 'b'");
    });

    test("rejects fallback objects at computed destinations even from untyped sources", () => {
        const computed = JSON.parse('{"theme.active":{"path":"source","fallback":"other"}}');
        expect(() => new SeedResolver(config(), [], [{ origin: "defaults", computed }]))
            .toThrow("Invalid computed path 'theme.active' in 'defaults'");
    });

    test.each(["", "a.b", "bad name", "0name", "a[0]", "__proto__", "constructor", "prototype"])(
        "rejects invalid or unsafe names (%s)",
        name => expect(() => resolver({}, { [name]: "value" })).toThrow("config.json"),
    );

    test.each([" ", "items.${", "items.${a.${b}}"])("rejects malformed definitions (%s)", template => {
        expect(() => resolver({}, { bad: template })).toThrow("Invalid seed 'bad' in 'config.json'");
    });

    test("reports both origins for a duplicate in one scope", () => {
        expect(() => new SeedResolver(config(), [
            { origin: "first", seeds: { accent: "color" } },
            { origin: "second", seeds: { accent: "other" } },
        ])).toThrow("Duplicate seed 'accent' in 'first' and 'second'");
    });

    test("rejects chains, self references and cycles regardless of registration order", () => {
        expect(() => resolver({}, { a: "a" })).toThrow("cannot reference seed 'a'");
        expect(() => resolver({}, { a: "b[0]", b: "items" })).toThrow("cannot reference seed 'b'");
        expect(() => resolver({}, { b: "items", a: "b.field" })).toThrow("cannot reference seed 'b'");
        expect(() => resolver({}, { a: "b", b: "a" })).toThrow("cannot reference seed 'b'");
        expect(() => new SeedResolver(config(), [
            { origin: "zed", petal: "zed", seeds: { local: "shared" } },
            { origin: "global", seeds: { shared: "items" } },
        ])).toThrow("cannot reference seed 'shared'");
    });
});

describe("Computed paths", () => {
    test("populates only the effective clone and supports parent reads and selectors", () => {
        const persisted = { font: { face: "Mono" }, fonts: { Mono: { variant: "regular" } }, sizes: { regular: 13 } };
        const effective = config(structuredClone(persisted));
        const seeds = new SeedResolver(effective, [
            { origin: "test", seeds: { size: "sizes.${font.active.variant}" } },
        ], [{ origin: "defaults", computed: { "font.active": "fonts.${font.face}" } }]);

        seeds.materialize();
        expect(seeds.readPath("font")).toEqual({ face: "Mono", active: { variant: "regular" } });
        expect(seeds.readPath("size")).toBe(13);
        expect(seeds.readPath("font.active")).not.toBe(seeds.readPath("fonts.Mono"));
        expect(persisted.font).toEqual({ face: "Mono" });
    });

    test("leaves an absent static source absent without creating a parent", () => {
        const seeds = new SeedResolver(config(), [], [{ origin: "test", computed: { "view.active": "missing" } }]);
        seeds.materialize();
        expect(seeds.readPath("view")).toBeUndefined();
    });

    test("refuses to overwrite a saved null value", () => {
        const effective = config({ view: { active: null }, value: 1 });
        const seeds = new SeedResolver(effective, [], [{ origin: "test", computed: { "view.active": "value" } }]);
        expect(() => seeds.materialize()).toThrow("already defined");
        expect(effective.read("view.active")).toBeNull();
    });
});

describe("Computed availability", () => {
    test("supports renamed computed paths and contextual seeds", () => {
        const effective = config({
            selected: "work",
            profiles: { work: { zed: { size: 14 } } },
        });
        const seeds = new SeedResolver(effective, [
            { origin: "defaults", seeds: { current_profile: "profile.current.${petal.name}" } },
        ], [{ origin: "defaults", computed: { "profile.current": "profiles.${selected}" } }]);

        seeds.materialize();
        expect(seeds.readPath("current_profile.size", "zed")).toBe(14);
        expect(seeds.readPath("profile.current")).not.toBe(seeds.readPath("profiles.work"));
    });

    test("defers only reads that depend on an unavailable definition", () => {
        const seeds = new SeedResolver(config({ field: "current", profile: { currentName: "work" } }), [
            { origin: "defaults", seeds: { current_profile: "profile.${field}.${petal.name}" } },
        ], [{ origin: "defaults", computed: { "profile.current": "profiles.${selected}" } }]);

        seeds.materialize(() => ({ state: "unavailable", reason: "No such profile" }));
        expect(seeds.readPath("profile.currentName")).toBe("work");
        expect(seeds.readPath("current_profile")).toBeUndefined();
        expect(() => seeds.readPath("current_profile.size", "zed")).toThrow("No such profile");
        expect(() => seeds.readPath("profile.current[0]")).toThrow("No such profile");
        expect(() => seeds.readPath("profiles.${selected}.zed")).toThrow("No such profile");
        expect(() => seeds.readPath("labels.${profile.current.name}")).toThrow("No such profile");
        expect(() => seeds.readPath("other.${absent}")).toThrow("Missing reference 'absent'");
    });

    test("rejects a saved destination even when the selection is absent", () => {
        const seeds = new SeedResolver(config({ profile: { current: null } }), [], [
            { origin: "defaults", computed: { "profile.current": "profiles.${selected}" } },
        ]);
        expect(() => seeds.materialize(() => ({ state: "absent" }))).toThrow("already defined");
    });
});

describe("Selection results during materialization", () => {
    test("uses the supplied value once, deep-clones it and preserves null", () => {
        const effective = config({});
        const seeds = new SeedResolver(effective, [], [{
            origin: "defaults",
            computed: { "view.active": "profiles.${selected}", "view.empty": "options.${choice}" },
        }]);
        const profile = { nested: { size: 12 } };
        const calls: string[] = [];
        seeds.materialize(({ collection, selector }) => {
            calls.push(`${collection}:${selector}`);
            return { state: "ready", value: collection === "profiles" ? profile : null };
        });

        expect(calls).toEqual(["profiles:selected", "options:choice"]);
        expect(seeds.readPath("view.active")).toEqual(profile);
        expect(seeds.readPath("view.active.nested")).not.toBe(profile.nested);
        expect(seeds.readPath("view.empty")).toBeNull();
    });

    test("falls back for unhandled collections and skips the callback for compound paths", () => {
        const seeds = new SeedResolver(config({
            selected: "night.v2", profiles: { "night.v2": { size: 12 } },
        }), [], [{
            origin: "defaults",
            computed: { "view.profile": "profiles.${selected}", "view.size": "profiles.${selected}.size" },
        }]);
        const calls: string[] = [];
        seeds.materialize(({ collection }) => {
            calls.push(collection);
            return undefined;
        });
        expect(calls).toEqual(["profiles"]);
        expect(seeds.readPath("view")).toEqual({ profile: { size: 12 }, size: 12 });
    });
});

describe("Required seed reads", () => {
    test("keeps a static query miss optional and reports the original seed for a required child", () => {
        const seeds = resolver({ font: {} }, { profile: "font" });
        expect(seeds.readPath("profile.size")).toBeUndefined();
        expect(() => seeds.readMapping("profile.size", { name: "zed", index: 0 }))
            .toThrow("Seed 'profile' from 'config.json' using 'font': Bloom config path 'profile.size' does not exist.");
    });

    test.each(["a..b", "a[bad]", "a[", "a.${b..c}", "a.${index[}", "a.__proto__", "a.${constructor}"])(
        "rejects the unused malformed path %s during registration", template => {
            expect(() => resolver({}, { profile: template })).toThrow("Invalid seed 'profile' in 'config.json'");
        },
    );

    test("validates dynamic indices without requiring selector data at registration", () => {
        const seeds = resolver({ list: ["${literal}"], index: 0 }, { first: "list[${index}]", unused: "list[${absent}]" });
        expect(seeds.readMapping("first", { name: "zed", index: 0 })).toBe("${literal}");
    });
});

describe("Contextual seed previews", () => {
    test("uses the same indexed scope for optional queries and required mappings", () => {
        const context = { name: "app.v2", index: 0 };
        const seeds = new SeedResolver(config({
            apps: { "app.v2": { value: null } }, fallback: { other: true },
        }), [
            { origin: "main", seeds: { profile: "fallback" } },
            { origin: "external", petal: context.name, petalIndex: 0, seeds: { profile: "apps.${petal.name}" } },
        ]);

        expect(seeds.readPath("profile.value", context)).toBeNull();
        expect(seeds.readMapping("profile.value", context)).toBeNull();
        expect(seeds.readPath("profile.other", context)).toBeUndefined();
        expect(() => seeds.readMapping("profile.other", context)).toThrow("Seed 'profile' from 'external'");
        expect(() => seeds.readPath("profile.${unset}", context)).toThrow("Missing reference 'unset'");
        expect(seeds.readPath("profile.other")).toBe(true);
    });
});
