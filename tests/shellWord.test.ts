import { expect, test } from "bun:test";
import { ShellWord } from "../models/Shell/ShellWord";
import { ShellParser } from "../services/Parsers/ShellParser";

const parser = new ShellParser();

test("decodes static shell words and rejects dynamic expressions", () => {
    const script = parser.parse(
        "app active_color=gradient\\(a,b\\) title='Bob'\\''s App'\n",
    );
    const args = script.commands("app")[0]!.args;
    expect(args[0]?.assignment()).toEqual({
        key: "active_color",
        value: "gradient(a,b)",
        quote: "",
    });
    expect(args[1]?.assignment()).toEqual({
        key: "title",
        value: "Bob's App",
        quote: "",
    });

    const dynamic = parser.parse("app width=$(echo 5)\n");
    expect(() => dynamic.commands("app")[0]!.args[0]!.assignment())
        .toThrow("Expected a static single-line shell word");
});

test("reads quoted whole assignments and maps offsets after multibyte text", () => {
    const source = "app \"style=round\" 'width=5'\n# café 😀\napp width=7\n";
    const script = parser.parse(source);
    const calls = script.commands("app");
    expect(calls[0]?.args.map((arg) => arg.assignment())).toEqual([
        { key: "style", value: "round", quote: '"' },
        { key: "width", value: "5", quote: "'" },
    ]);

    const updated = calls[1]!.args[0]!;
    expect(updated.raw).toBe("width=7");
    expect(updated.start).toBe(source.indexOf("width=7"));
    expect(updated.end).toBe(updated.start + updated.raw.length);
});

test("quotes unsafe values and preserves requested quote styles", () => {
    expect(ShellWord.quote("5.0")).toBe("5.0");
    expect(ShellWord.quote("gradient(a,b)")).toBe("'gradient(a,b)'");
    expect(ShellWord.quote("Bob's App", "'")).toBe("'Bob'\\''s App'");
    expect(ShellWord.quote('a"b$c', '"')).toBe('"a\\"b\\$c"');
    expect(() => ShellWord.quote("two\nlines")).toThrow("line breaks");
});

test("rejects NUL and carriage returns when encoding values", () => {
    expect(() => ShellWord.quote("a\0b")).toThrow("NUL");
    expect(() => ShellWord.quote("a\rb")).toThrow("line breaks");
});

test("distinguishes whole-word quotes from assignment-value quotes", () => {
    const script = parser.parse(`app "title=My App" title="My App" title='My App' title=""`);
    const args = script.commands()[0]!.args;

    expect(args.map(word => word.wholeQuoted)).toEqual([true, false, false, false]);
    expect(args.map(word => word.quote)).toEqual(['"', '"', "'", '"']);
    expect(args.map(word => word.assignment()?.value)).toEqual(["My App", "My App", "My App", ""]);
});

test("splits assignments once and ignores invalid keys", () => {
    const script = parser.parse("app --flag 5key=bad =empty query=a=b empty=");
    expect(script.commands()[0]!.args.map(word => word.assignment())).toEqual([
        undefined, undefined, undefined,
        { key: "query", value: "a=b", quote: "" },
        { key: "empty", value: "", quote: "" },
    ]);
});
