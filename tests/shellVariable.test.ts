import { expect, test } from "bun:test";
import { ShellParser } from "../services/Parsers/ShellParser";

const parser = new ShellParser();

test("edits only standalone assignment values, including multiple names on one line", () => {
    const source = 'FONT="JetBrains Mono" SIZE=14 # defaults\nFONT=temporary app width=6\n';
    const script = parser.parse(source);

    expect(script.variable("FONT")?.read()).toBe("JetBrains Mono");
    script.variable("FONT")!.set("Geist Mono");
    script.variable("SIZE")!.set("18");
    expect(script.render()).toBe('FONT="Geist Mono" SIZE=18 # defaults\nFONT=temporary app width=6\n');
    expect(script.source).toBe(source);
});

test.each(["", "\n", "\r\n", " # keep\n"])("fills an empty variable before %j", suffix => {
    const script = parser.parse("FONT=" + suffix);
    const font = script.variable("FONT")!;

    expect(font.read()).toBe("");
    expect(font.set("Geist Mono").read()).toBe("Geist Mono");
    expect(script.render()).toBe("FONT='Geist Mono'" + suffix);
    font.set("");
    expect(script.render()).toBe("FONT=" + suffix);
});

test("preserves quoted, escaped and empty strings as literal values", () => {
    const script = parser.parse(`A="~/bin" B=':~' C=\\~ D='' E=one\\ two`);
    expect(["A", "B", "C", "D", "E"].map(key => script.variable(key)?.read()))
        .toEqual(["~/bin", ":~", "~", "", "one two"]);
    script.variable("A")!.set("");
    script.variable("D")!.set("Bob's");
    expect(script.render()).toBe(`A="" B=':~' C=\\~ D='Bob'\\''s' E=one\\ two`);
});

test("ignores command prefixes and assignments inside functions and conditionals", () => {
    const script = parser.parse("V=local app\nf() { V=nested; }\nif ready; then V=other; fi\n");
    expect(script.variable("V")).toBeUndefined();
    expect(script.render()).toBe(script.source);
});

test.each([
    'V="$DEFAULT"', "V=$(load)", "V+=suffix", "V[3]=item", "V=value &",
    "export V=value", "declare -i V=1", "V=~/bin", "V=/bin:~/bin", "V='two\nlines'",
])("rejects unsupported or conflicting assignments: %s", assignment => {
    const source = `V=original\n${assignment}\nOTHER=1`;
    const script = parser.parse(source);
    expect(() => script.variable("V")).toThrow("Unsupported shell assignment");
    script.variable("OTHER")!.set("2");
    expect(script.render()).toBe(source.replace("OTHER=1", "OTHER=2"));
});

test("accepts repeated changes, reverts to the exact original spelling, and renders deterministically", () => {
    const script = parser.parse("FONT=One\\ Two\n");
    const font = script.variable("FONT")!;

    font.set("New Font").set("Other");
    expect(script.variable("FONT")!.read()).toBe("Other");
    expect(script.render()).toBe("FONT=Other\n");
    expect(script.render()).toBe("FONT=Other\n");
    font.set("One Two");
    expect(font.modified).toBe(false);
    expect(script.render()).toBe(script.source);
});
