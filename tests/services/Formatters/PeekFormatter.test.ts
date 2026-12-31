import { describe, expect, test } from "bun:test";
import type { JsonObject } from "../../../models/Contents/JsonContent";
import { PeekFormatter } from "../../../services/Formatters/PeekFormatter";

describe("PeekFormatter", () => {
    const formatter = new PeekFormatter();

    test("hides only literal top-level fields and leaves the source intact", () => {
        const petal = {
            name: "zed",
            path: "~/settings.json",
            seeds: { name: "font.face" },
            mappings: [{ from: "name", to: "font" }],
        };
        const before = structuredClone(petal);
        const result = formatter.petals(petal, ["name", "seeds.name", "mappings[0]", "unknown"]);

        expect(result).toEqual({ path: petal.path, seeds: petal.seeds, mappings: petal.mappings });
        expect(petal).toEqual(before);
        expect(formatter.petals(petal)).toBe(petal);
    });

    test("keeps the list in order even when repeated fields are missing from some entries", () => {
        const petals: JsonObject[] = [
            { name: "zed", path: "a", seeds: { family: "font.face" } },
            { name: "other", path: "b" },
        ];
        const before = structuredClone(petals);
        expect(formatter.petals(petals, ["path", "seeds", "path"])).toEqual([{ name: "zed" }, { name: "other" }]);
        expect(petals).toEqual(before);
        expect(formatter.petals(petals, [])).toBe(petals);
    });

    test("preserves absent sections and empty lists", () => {
        expect(formatter.petals(undefined, ["mappings"])).toBeUndefined();
        expect(formatter.petals([], ["mappings"])).toEqual([]);
        expect(formatter.petals({ name: "zed" }, ["name"])).toEqual({});
    });
});
