import { describe, expect, test } from "bun:test";
import { DefinitionRegistry } from "../../../services/Definitions/DefinitionRegistry";

describe("DefinitionRegistry", () => {
    test("keeps the first declaration and both origins in a duplicate diagnostic", () => {
        const registry = new DefinitionRegistry<number>("palette name");
        registry.register("night", 0, "config.json");

        expect(() => registry.register("night", 1, "night.json"))
            .toThrow(/Duplicate palette name 'night'.*config\.json.*night\.json/);
        expect(registry.get("night")).toBe(0);
        expect(registry.entry("night")).toEqual({ name: "night", value: 0, origin: "config.json" });
        expect(Object.isFrozen(registry.entry("night"))).toBe(true);
    });

    test("preserves registration order and keeps returned containers independent", () => {
        const registry = new DefinitionRegistry<string>("profile");
        registry.register("night.v2", "night", "inline");
        registry.register("2", "second", "external");
        registry.register("1", "first", "external");

        expect(Array.from(registry.entries(), entry => entry.name)).toEqual(["night.v2", "2", "1"]);
        registry.values().reverse();
        expect(registry.values()).toEqual(["night", "second", "first"]);
        const record = registry.toRecord();
        delete record["night.v2"];
        expect(registry.has("night.v2")).toBe(true);
        expect(registry.get("missing")).toBeUndefined();
    });

    test("treats prototype names as literal keys in the registry and exported record", () => {
        const registry = new DefinitionRegistry<string>("name");
        expect(registry.has("constructor")).toBe(false);
        registry.register("__proto__", "literal", "source");
        const record = registry.toRecord();
        expect(Object.hasOwn(record, "__proto__")).toBe(true);
        expect(record["__proto__"]).toBe("literal");
        expect(Object.getPrototypeOf(record)).toBe(Object.prototype);
    });
});
