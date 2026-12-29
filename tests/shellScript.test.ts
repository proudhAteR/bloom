import { expect, test } from "bun:test";
import { ShellScript } from "../models/Shell/ShellScript";
import { ShellParser } from "../services/Parsers/ShellParser";

const parser = new ShellParser();

test("finds shell commands, arrays, and quote-safe values", () => {
    const source = `#!/bin/bash
options=(
\tmode=compact
\ttitle="Bob's App"
)
/usr/bin/app "\${options[@]}" &
`;
    const script = parser.parse(source);

    const call = script.commands("app").at(-1);
    expect(call?.executable).toBe("/usr/bin/app");
    expect(call?.background).toBe(true);
    expect(call?.args[0]?.isStatic).toBe(false);

    const array = script.arrays("options")[0];
    expect(array?.elements.map((element) => element.assignment())).toEqual([
        { key: "mode", value: "compact", quote: "" },
        { key: "title", value: "Bob's App", quote: '"' },
    ]);
});

test("retains repeated declarations and empty arrays in source order", () => {
    const script = parser.parse("opts=(one two)\nother=()\nopts=(three)\n");

    expect(script.arrays().map(array => array.name)).toEqual(["opts", "other", "opts"]);
    expect(script.arrays("opts").map(array => array.at(0)?.raw)).toEqual(["one", "three"]);
    expect(script.arrays("opts")[0]?.at(1)?.raw).toBe("two");
    expect(script.arrays("other")[0]?.at(0)).toBeUndefined();
    expect(script.arrays("missing")).toEqual([]);
    expect(script.hasUnsupportedAssignment("opts")).toBe(false);
});

test.each([
    "opts=([4]=blue)",
    "opts=([4]+=blue)",
    "opts[3]=blue",
    "opts+=(blue)",
    "opts=(blue) &",
    "declare -A opts=([key]=blue)",
    "declare -A opts",
    "typeset -A opts",
])("flags unsupported writes without hiding ordinary arrays: %s", write => {
    const script = parser.parse(`opts=(red)\n${write}\nother=(green)\n`);

    expect(script.arrays("opts")).toHaveLength(1);
    expect(script.arrays("opts")[0]?.at(0)?.raw).toBe("red");
    expect(script.hasUnsupportedAssignment("opts")).toBe(true);
    expect(script.hasUnsupportedAssignment("other")).toBe(false);
    expect(script.arrays("other")[0]?.at(0)?.raw).toBe("green");
});

test("edits different target types in one pass with mixed endings and multibyte characters", () => {
    const source = "#!/bin/bash\r\n# café 😀\nFONT=Mono\r\ncolors=(red 'blue')\n"
        + "options=(\r\n    width=6 # points\r\n)\n/usr/bin/app height=40 &";
    const script = parser.parse(source);
    expect(script.render()).toBe(source);
    script.command("app")!.assignment("height")!.set("5");
    script.array("options")!.assignment("width")!.set("123");
    script.variable("FONT")!.set("Geist Mono");
    script.array("colors")!.element(1)!.set("🌷");

    const expected = source.replace("FONT=Mono", "FONT='Geist Mono'")
        .replace("'blue'", "'🌷'").replace("width=6", "width=123").replace("height=40", "height=5");
    expect(script.render()).toBe(expected);
    expect(script.render()).toBe(expected);
    expect(script.source).toBe(source);
});

test("singular lookups reject duplicate names and mixed variable types", () => {
    const script = parser.parse("V=1\nV=2\nx=(a)\nx=(b)\ny=1\ny=(a)\n/bin/app a=1\napp a=2");
    expect(() => script.variable("V")).toThrow("Multiple");
    expect(() => script.array("x")).toThrow("Multiple");
    expect(() => script.variable("y")).toThrow("Conflicting");
    expect(() => script.array("y")).toThrow("Conflicting");
    expect(() => script.command("app")).toThrow("Multiple");
    expect(script.command("/bin/app")?.assignment("a")?.read()).toBe("1");
    expect(script.array("missing")).toBeUndefined();
    expect(script.command("missing")).toBeUndefined();
    expect(script.render()).toBe(script.source);
});

test("refuses overlapping edits even if constructed from separate models", () => {
    const source = "A=red";
    const first = parser.parse(source).variable("A")!;
    const second = parser.parse(source).variable("A")!;
    const script = new ShellScript(source, [], [], [first, second], new Set());
    first.set("blue");
    second.set("green");

    expect(() => script.render()).toThrow("Overlapping shell edits");
    expect(script.source).toBe(source);
});
