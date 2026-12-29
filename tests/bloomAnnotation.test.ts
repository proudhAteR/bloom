import { describe, expect, test } from "bun:test";
import { BloomAnnotation } from "../models/BloomAnnotation";

class CountAnnotation extends BloomAnnotation {
    public constructor() {
        super({
            key: "count",
            value: "3",
            prefix: "\tcount: [",
            suffix: "]  // bloom:count",
        });
    }

    public static marker(line: string, comment: string) {
        return this.findMarker(line, comment);
    }

    protected override validate(value: string): void {
        if (!/^\d+$/.test(value)) throw new TypeError("Expected a count.");
    }
}

describe("BloomAnnotation", () => {
    test.each(["//", "--", "*"])("reads a literal %s delimiter and preserves the marker", comment => {
        const source = "\tcount: [3]";
        const suffix = "  " + comment + " bloom:item.count-1\t";
        expect(CountAnnotation.marker(source + suffix, comment)).toEqual({
            key: "item.count-1",
            source,
            suffix,
        });
    });

    test("ignores full-line comments and markers belonging to other formats", () => {
        expect(CountAnnotation.marker("  -- count = 3 -- bloom:count", "--")).toBeUndefined();
        expect(CountAnnotation.marker("count = 3 # bloom:count", "--")).toBeUndefined();
    });

    test("renders with the original delimiters and keeps its original value", () => {
        const annotation: BloomAnnotation = new CountAnnotation();

        expect(annotation.render("123")).toBe("\tcount: [123]  // bloom:count");
        expect(annotation.key).toBe("count");
        expect(annotation.value).toBe("3");
        expect(annotation.render(annotation.value)).toBe("\tcount: [3]  // bloom:count");
    });

    test("delegates validation to the format before each render", () => {
        const annotation = new CountAnnotation();

        expect(() => annotation.render("many")).toThrow("Expected a count.");
        expect(annotation.render("0")).toBe("\tcount: [0]  // bloom:count");
    });
});
