import { expect, test } from "bun:test";
import { ShellScript } from "../models/ShellScript";

test("finds shell calls, arrays, and quote-safe values", async () => {
    const source = `#!/bin/bash
options=(
\tstyle=round
\tblacklist="Bob's App,Kitty"
)
/usr/bin/borders "\${options[@]}" &
`;
    const script = await ShellScript.parse(source);

    const call = script.calls("borders").at(-1);
    expect(call?.name).toBe("/usr/bin/borders");
    expect(call?.background).toBe(true);
    expect(call?.args[0]?.arrayReference()).toBe("options");

    const array = script.array("options");
    expect(array?.elements.map((element) => element.assignment())).toEqual([
        { key: "style", value: "round", quote: "" },
        { key: "blacklist", value: "Bob's App,Kitty", quote: '"' },
    ]);
});

test("decodes static shell words and rejects dynamic expressions", async () => {
    const script = await ShellScript.parse(
        "borders active_color=gradient\\(a,b\\) blacklist='Bob'\\''s App'\n",
    );
    const args = script.calls("borders")[0]!.args;
    expect(args[0]?.assignment()).toEqual({
        key: "active_color",
        value: "gradient(a,b)",
        quote: "",
    });
    expect(args[1]?.assignment()).toEqual({
        key: "blacklist",
        value: "Bob's App",
        quote: "",
    });

    const dynamic = await ShellScript.parse("borders width=$(echo 5)\n");
    expect(() => dynamic.calls("borders")[0]!.args[0]!.assignment())
        .toThrow("Unsupported shell expression");
});

test("reads quoted whole assignments and maps offsets after multibyte text", async () => {
    const source = "borders \"style=round\" 'width=5'\n# café 😀\nborders width=7\n";
    const script = await ShellScript.parse(source);
    const calls = script.calls("borders");
    expect(calls[0]?.args.map((arg) => arg.assignment())).toEqual([
        { key: "style", value: "round", quote: '"' },
        { key: "width", value: "5", quote: "'" },
    ]);

    const updated = calls[1]!.args[0]!;
    expect(updated.raw).toBe("width=7");
    expect(updated.start).toBe(source.indexOf("width=7"));
    expect(updated.end).toBe(updated.start + updated.raw.length);
});

test("quotes values and reports indentation and line endings", async () => {
    expect(ShellScript.quote("5.0")).toBe("5.0");
    expect(ShellScript.quote("gradient(a,b)")).toBe("'gradient(a,b)'");
    expect(ShellScript.quote("Bob's App", "'")).toBe("'Bob'\\''s App'");
    expect(ShellScript.quote('a"b$c', '"')).toBe('"a\\"b\\$c"');
    expect(() => ShellScript.quote("two\nlines")).toThrow("line breaks");

    const script = await ShellScript.parse("options=(\r\n\twidth=5\r\n)\r\n");
    const close = script.array("options")!.close;
    expect(script.lineStart(close)).toBe(21);
    expect(script.indentationAt(12)).toBe("\t");
    expect(script.lineEndingBefore(21)).toBe("\r\n");
});
