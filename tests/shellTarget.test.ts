import { expect, test } from "bun:test";
import { ShellParser } from "../services/Parsers/ShellParser";

const parser = new ShellParser();

test("edits only existing words and preserves quote placement", () => {
    const script = parser.parse(`app title="Hello" 'label=World' color=blue & # launch`);
    const command = script.command("app")!;
    command.assignment("title")!.set("Hello World");
    command.assignment("label")!.set("New Label");
    command.assignment("color")!.set("light blue");

    expect(script.render()).toBe(`app title="Hello World" 'label=New Label' color='light blue' & # launch`);
    expect(command.assignment("color")!.read()).toBe("light blue");
    expect(command.assignment("missing")).toBeUndefined();
});

test("reuses pending array edits across lookups", () => {
    const script = parser.parse("options=(width=6 'blue')\n");
    script.array("options")!.assignment("width")!.set("800");
    script.array("options")!.element(1)!.set("x");
    const options = script.array("options")!;

    expect(options.assignment("width")?.read()).toBe("800");
    expect(options.element(1)?.read()).toBe("x");
    expect(options.element(2)).toBeUndefined();
    expect(options.assignment("other")).toBeUndefined();
    expect(script.render()).toBe("options=(width=800 'x')\n");
});

test("reads both views of one word but rejects competing edits until reverted", () => {
    const script = parser.parse("options=(width=6)");
    const options = script.array("options")!;
    const element = options.element(0)!;
    const width = options.assignment("width")!;

    expect(element.read()).toBe("width=6");
    expect(width.read()).toBe("6");
    width.set("8");
    expect(element.read()).toBe("width=8");
    expect(() => element.set("width=5")).toThrow("Conflicting edits");
    expect(script.render()).toBe("options=(width=8)");

    width.set("6");
    element.set("width=9");
    expect(width.read()).toBe("9");
    expect(() => width.set("10")).toThrow("Conflicting edits");
    element.set("other");
    expect(() => width.read()).toThrow("no longer contains");
    expect(script.render()).toBe("options=(other)");
});

test.each(["a\nb", "a\rb", "a\0b"])("invalid values leave earlier edits unchanged: %j", value => {
    const script = parser.parse("app title=one");
    const title = script.command("app")!.assignment("title")!;
    title.set("two");
    expect(() => title.set(value)).toThrow("single-line");
    expect(title.read()).toBe("two");
    expect(script.render()).toBe("app title=two");
});

test("rejects ambiguous assignments and dynamic words without rewriting them", () => {
    const source = "opts=(width=6 width=7)\napp width=5 $EXTRA\ncolors=($DYNAMIC red)";
    const script = parser.parse(source);
    expect(() => script.array("opts")!.assignment("width")).toThrow("Ambiguous");
    expect(() => script.command("app")!.assignment("width")).toThrow("static");
    expect(() => script.array("colors")!.element(0)).toThrow("dynamic");
    expect(script.render()).toBe(source);
});

test.each(["", "Bob's App", '$HOME `cmd` $(echo hi)', 'a"b\\c', "# comment", "x;y & z", "a=b"])(
    "round-trips replacement %j as literal text in all quoting styles",
    value => {
        const script = parser.parse(`app a=one b='two' c="three" 'd=four'`);
        const command = script.command("app")!;
        for (const key of ["a", "b", "c", "d"]) command.assignment(key)!.set(value);
        const args = parser.parse(script.render()).command("app")!.args;
        expect(args.map(word => word.assignment()?.value)).toEqual([value, value, value, value]);
    },
);
