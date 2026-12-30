import { describe, expect, test } from "bun:test";
import { SelectionResolver } from "../../../services/Definitions/SelectionResolver";

describe("SelectionResolver", () => {
    test("returns absent for no selection and only formats errors for missing keys", () => {
        const resolver = new SelectionResolver({ night: 1 }, () => {
            throw new Error("unexpected diagnostic");
        });
        expect(resolver.resolve(undefined)).toEqual({ state: "absent" });
        expect(resolver.resolve("")).toEqual({ state: "absent" });
        expect(resolver.resolve("night")).toEqual({ state: "ready", value: 1 });
    });

    test("reports sorted own names and never selects an inherited value", () => {
        const values = { night: 1, dawn: 2 };
        const resolver = new SelectionResolver(values, (name, keys) => `${name}: ${keys.join(", ")}`);
        expect(resolver.resolve("toString")).toEqual({ state: "unavailable", reason: "toString: dawn, night" });
        expect(Object.keys(values)).toEqual(["night", "dawn"]);
        const empty = new SelectionResolver({}, (_, keys) => `${keys.length} choices`);
        expect(empty.resolve("night")).toEqual({ state: "unavailable", reason: "0 choices" });
    });

    test("preserves falsy values and literal key names", () => {
        const values = { "night.v2": null, "app[0]": 0, ["__proto__"]: false, constructor: "", "${raw}": 1 };
        const resolver = new SelectionResolver(values, () => "missing");
        for (const [name, value] of Object.entries(values)) {
            expect(resolver.resolve(name)).toEqual({ state: "ready", value });
        }
    });

    test("retrieves the selected value once", () => {
        let reads = 0;
        const resolver = new SelectionResolver({ get item() { return ++reads; } }, () => "missing");
        expect(resolver.resolve("item")).toEqual({ state: "ready", value: 1 });
        expect(reads).toBe(1);
    });
});
