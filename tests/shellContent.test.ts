import { describe, expect, test } from "bun:test";
import { ShellContent } from "../models/Contents/ShellContent";
import { SourceLines } from "../models/SourceLines";

function document(source: string): ShellContent {
    const snapshot = new TextEncoder().encode(source).buffer;
    return new ShellContent("example", SourceLines.split(source), snapshot);
}

describe("ShellContent", () => {
    test("edits multiple literals in place and reads their current text", () => {
        const source = [
            "# Theme",
            'set -g FONT "Mono"  # bloom:font.face',
            "set -g SIZE 12      # bloom:size",
            "set -g BOLD true    # bloom:bold",
            "starship init fish | source",
        ].join("\n");
        const content = document(source);

        expect(content.format).toBe("shell");
        expect(content.read("font.face")).toBe("Mono");
        expect(content.read("font")).toBeUndefined();
        expect(content.read("SIZE")).toBeUndefined();
        expect(content.set("font.face", "Geist Mono").set("size", 14.5).set("bold", false)).toBe(content);
        expect(content.read("font.face")).toBe("Geist Mono");
        expect(content.read("size")).toBe("14.5");
        expect(content.read("bold")).toBe("false");
        expect(SourceLines.join(content.read())).toBe([
            "# Theme",
            'set -g FONT "Geist Mono"  # bloom:font.face',
            "set -g SIZE 14.5      # bloom:size",
            "set -g BOLD false    # bloom:bold",
            "starship init fish | source",
        ].join("\n"));
        expect(new TextDecoder().decode(content.snapshot)).toBe(source);
    });

    test("isolates the annotation index from constructor input and public line snapshots", () => {
        const source = "A=one # bloom:a\r\nB=two # bloom:b\n";
        const lines = SourceLines.split(source);
        const content = new ShellContent("example", lines, new TextEncoder().encode(source).buffer);
        const before = content.read();

        lines[0]!.ending = "";
        lines.pop();
        content.read().shift();
        content.data[0]!.text = "removed";
        content.data.reverse();
        expect(Reflect.set(content, "data", [])).toBe(false);
        expect(SourceLines.join(content.read())).toBe(source);

        content.set("a", "red").set("b", "blue");
        expect(content.read("a")).toBe("red");
        expect(SourceLines.join(before)).toBe(source);
        expect(SourceLines.join(content.data)).toBe("A=red # bloom:a\r\nB=blue # bloom:b\n");
    });

    test("repeated edits preserve quotes, whitespace, comments and the original marker", () => {
        const source = "\tCOLOR='red'  # bloom:color\t\r\n# COLOR=ignored # bloom:color";
        const content = document(source);

        content.set("color", "#abcdef").set("color", "");
        expect(content.read("color")).toBe("");
        expect(SourceLines.join(content.read())).toBe(source.replace("'red'", "''"));
        content.set("color", "red");
        expect(SourceLines.join(content.read())).toBe(source);
    });

    test.each(["# disabled", "OTHER=old", ""])(
        "rejects an annotation after a lone carriage return following %j",
        prefix => {
            expect(() => document(prefix + "\rCOLOR=red # bloom:color\n"))
                .toThrow("Shell annotation 'color' follows a lone carriage return");
        },
    );

    test("preserves unrelated carriage returns and accepts markers after CRLF and LF", () => {
        const source = "# progress\rstill running\r\nA=one # bloom:a\nB=two # bloom:b\r";
        const content = document(source).set("a", "red").set("b", "blue");
        expect(SourceLines.join(content.read())).toBe(source.replace("one", "red").replace("two", "blue"));
    });

    test("rejects duplicate keys even when the variable names differ", () => {
        expect(() => document("FIRST=red # bloom:color\nSECOND=blue # bloom:color"))
            .toThrow("Duplicate shell annotation 'color'");
    });

    test("treats dots, case and object property names as literal keys", () => {
        const content = document("A=1 # bloom:a.b\nB=2 # bloom:A.b\nC=3 # bloom:constructor");
        content.set("a.b", 0);
        expect(content.read("a.b")).toBe("0");
        expect(content.read("A.b")).toBe("2");
        expect(content.read("constructor")).toBe("3");
    });

    test.each(["", "WIDTH=6", "# WIDTH=6 # bloom:width", "echo hello\n"])(
        "leaves an unmarked document unchanged when a requested key is missing: %j",
        source => {
            const content = document(source);
            expect(content.read("width")).toBeUndefined();
            expect(() => content.set("width", 8)).toThrow("Unknown shell annotation 'width'");
            expect(SourceLines.join(content.read())).toBe(source);
        },
    );

    test.each([
        [1e-7, "0.0000001"],
        [-1.25e-8, "-0.0000000125"],
        [1e21, "1000000000000000000000"],
        [Number.MIN_VALUE, "0." + "0".repeat(323) + "5"],
        [Number.MAX_VALUE, "17976931348623157" + "0".repeat(292)],
    ] as const)("renders %s as a decimal in an unquoted dollar assignment", (number, expected) => {
        const content = document("$Size = 12 # bloom:size").set("size", number);
        const rendered = SourceLines.join(content.read());
        expect(rendered).toBe(`$Size = ${expected} # bloom:size`);
        expect(content.read("size")).toBe(expected);
        expect(Number(document(rendered).read("size"))).toBe(number);
    });

    test("keeps exponent strings and ordinary shell values subject to their original rules", () => {
        const content = document('$A=1 # bloom:a\nB=2 # bloom:b\n$C="3" # bloom:c');
        expect(() => content.set("a", "1e-7")).toThrow("Unsupported shell value");
        content.set("a", "0.00000010").set("b", 1e-7).set("c", 1e-7);
        expect(content.read("a")).toBe("0.00000010");
        expect(content.read("b")).toBe("1e-7");
        expect(content.read("c")).toBe("1e-7");
    });

    test("rejects non-scalar and non-finite values without losing earlier edits", () => {
        const content = document("width=6 # bloom:width").set("width", 8);
        for (const input of [null, undefined, {}, [1], NaN, Infinity, -Infinity]) {
            expect(() => content.set("width", input)).toThrow("Invalid value for shell annotation 'width'");
        }
        expect(content.read("width")).toBe("8");
        expect(SourceLines.join(content.read())).toBe("width=8 # bloom:width");
    });

    test("a failed literal validation keeps the previous value and line in sync", () => {
        const content = document("FONT=Mono # bloom:font").set("font", "Geist");
        expect(() => content.set("font", "two words")).toThrow("Unsupported shell value for 'font'");
        expect(content.read("font")).toBe("Geist");
        expect(SourceLines.join(content.read())).toBe("FONT=Geist # bloom:font");
    });
});
