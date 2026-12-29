import { expect, test } from "bun:test";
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
