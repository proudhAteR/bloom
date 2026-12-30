import { describe, expect, test } from "bun:test";
import { ShellAnnotation } from "../models/Shell/ShellAnnotation";
import { SourceLines } from "../models/SourceLines";

describe("ShellAnnotation", () => {
    test("reads a Fish setting and keeps its marker across repeated edits", () => {
        const line = 'set -g fish_color_command "89b4fa"  # bloom:blue';
        const color = ShellAnnotation.parse(line)!;

        expect(color.key).toBe("blue");
        expect(color.value).toBe("89b4fa");
        const updated = color.render("7aa2f7");
        expect(updated).toBe('set -g fish_color_command "7aa2f7"  # bloom:blue');
        expect(ShellAnnotation.parse(updated)?.render(color.value)).toBe(line);
    });

    test("preserves tabs, multiple flags, trailing whitespace and literal keys", () => {
        const line = "\tset -g -x\tFONT 'Geist Mono'\t# bloom:font.face-1  ";
        const font = ShellAnnotation.parse(line)!;

        expect(font.key).toBe("font.face-1");
        expect(font.value).toBe("Geist Mono");
        expect(font.render("Mono")).toBe("\tset -g -x\tFONT 'Mono'\t# bloom:font.face-1  ");
    });

    test.each(["-g", "-lx", "-uf", "-U -x", "-x -g", "-u"])(
        "preserves assignment flags %s",
        flags => {
            const line = `set ${flags} COLOR red # bloom:color`;
            expect(ShellAnnotation.parse(line)?.render("blue")).toBe(line.replace("red", "blue"));
        },
    );

    test.each(["-e", "-q", "-ge", "-g -q", "-zz", "-a", "-p", "-S", "-gl", "-x -u", "-gg"])(
        "rejects non-assignment or conflicting flags %s only on marked lines",
        flags => {
            const line = `set ${flags} COLOR red`;
            expect(ShellAnnotation.parse(line)).toBeUndefined();
            expect(() => ShellAnnotation.parse(line + " # bloom:color"))
                .toThrow("Unsupported shell annotation 'color'");
        },
    );

    test("supports empty quoted values and quoted hex colors", () => {
        const color = ShellAnnotation.parse('COLOR="" # bloom:color')!;
        expect(color.value).toBe("");
        const updated = color.render("#abcdef");
        expect(updated).toBe('COLOR="#abcdef" # bloom:color');
        expect(ShellAnnotation.parse(updated)?.render("")).toBe('COLOR="" # bloom:color');
    });

    test.each([
        ["    width=6    # bloom:width", "8", "    width=8    # bloom:width"],
        ["COLOR=0xff000000 # bloom:accent", "0xff89b4fa", "COLOR=0xff89b4fa # bloom:accent"],
        ["FONT='Mono' # bloom:font", "Geist Mono", "FONT='Geist Mono' # bloom:font"],
        ["set -gx EDITOR zed # bloom:editor", "vim", "set -gx EDITOR vim # bloom:editor"],
        ["set COLOR red # bloom:color", "blue", "set COLOR blue # bloom:color"],
        ['$Font = "Mono" # bloom:font', "Geist Mono", '$Font = "Geist Mono" # bloom:font'],
        ["$Size\t=  14 # bloom:size", "12.5", "$Size\t=  12.5 # bloom:size"],
    ])("edits just the literal in %s", (line, replacement, expected) => {
        expect(ShellAnnotation.parse(line)?.render(replacement)).toBe(expected);
    });

    test("works with SourceLines without changing other lines or mixed endings", () => {
        const source = "# 🌿\r\nif type -q zed\n\tset -gx EDITOR 'zed' # bloom:editor\rend";
        const lines = SourceLines.split(source);
        for (const line of lines) {
            const annotation = ShellAnnotation.parse(line.text);
            if (annotation) line.text = annotation.render("vim");
        }
        expect(SourceLines.join(lines)).toBe(source.replace("'zed'", "'vim'"));
    });

    test.each([
        "COLOR=red",
        "  # COLOR=red # bloom:color",
        "  # bloom:color",
        'echo "text # bloom:color"',
        "COLOR=red# bloom:color",
        "COLOR=red # bloom:",
        "COLOR=red # bloom:bad key",
        "COLOR=red # bloom:color extra",
    ])("ignores lines without an active trailing marker: %s", line => {
        expect(ShellAnnotation.parse(line)).toBeUndefined();
    });

    test.each([
        'COLOR="$OTHER"',
        "COLOR=$(get_color)",
        'COLOR="red',
        'COLOR="red"blue',
        "COLOR=red # existing comment",
        "COLOR=red # bloom:other",
        "COLOR=",
        "COLOR= red",
        "COLOR = red",
        "$Color = Get-Color",
        "set -g COLOR red blue",
        "echo red",
        "COLOR=red\nOTHER=blue",
    ])("rejects ambiguous or unsupported sources: %s", source => {
        expect(() => ShellAnnotation.parse(source + " # bloom:color")).toThrow(TypeError);
    });

    test.each(["$HOME", "$(cmd)", "a;b", "a|b", "a\nb", "a\rb", "a\0b", 'a"b', "a'b", "a\\b"])(
        "rejects replacements that require escaping: %j",
        value => {
            const annotation = ShellAnnotation.parse('COLOR="red" # bloom:color')!;
            expect(() => annotation.render(value)).toThrow(TypeError);
        },
    );

    test("keeps unquoted values a single nonempty literal", () => {
        const annotation = ShellAnnotation.parse("COLOR=red # bloom:color")!;
        for (const value of ["", "two words", "#abcdef"]) {
            expect(() => annotation.render(value)).toThrow(TypeError);
        }
    });

    test("keeps unquoted dollar assignments numeric", () => {
        const size = ShellAnnotation.parse("$Size = 14 # bloom:size")!;
        expect(() => size.render("Get-Size")).toThrow(TypeError);
    });
});
