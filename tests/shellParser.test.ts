import { expect, test } from "bun:test";
import { ShellParser } from "../services/Parsers/ShellParser";

const parser = new ShellParser();

test("only accepts literal tilde values while keeping home-relative executable names", () => {
    const script = parser.parse(`opts=(~/bin "~/bin")\n~/.bun/bin/app color=~/file`);
    const options = script.array("opts")!;
    expect(options.at(0)?.isStatic).toBe(false);
    expect(options.element(1)?.read()).toBe("~/bin");
    expect(script.command("app")?.args[0]?.isStatic).toBe(false);
});

test("variable offsets exclude the key, equals sign and surrounding comments", () => {
    const source = '# 😀\r\nTITLE="My app" # window title\r\n';
    const script = parser.parse(source);
    const title = script.variable("TITLE")!;
    expect(title.name).toBe("TITLE");
    expect(source.slice(title.word.start, title.word.end)).toBe('"My app"');
    title.set("Updated");
    expect(script.render()).toBe(source.replace("My app", "Updated"));
});

test("discovers only top-level commands and declarations", () => {
    const source = `
        app width=6
        options=(width=6)
        unused() { app width=99; options=(width=99); }
        if ready; then app width=8; fi
        (app width=7)
        value=$(app width=4)
        app width=5 | other
        ready && app width=3
    `;
    const script = parser.parse(source);

    expect(script.source).toBe(source);
    expect(script.commands().map(command => command.name)).toEqual(["app"]);
    expect(script.commands("app")[0]?.args[0]?.raw).toBe("width=6");
    expect(script.arrays()).toHaveLength(1);
    expect(script.arrays("options")[0]?.at(0)?.raw).toBe("width=6");
});

test.each([
    'app "unfinished',
    "opts=(width=1",
    "opts=(red | blue)",
    "app width=6 >",
    "app a=2 &&",
    "app width=6 | | more",
    "app x=1 )",
    "app x=$(oops",
    "app x=$(if ready; then foo; )",
    "if ready; then app width=6;",
    "if ready; then ; fi",
    "app width=6\ndone",
    "f() { app width=6;",
])("rejects malformed scripts including nested syntax: %s", source => {
    expect(() => parser.parse(source)).toThrow("Invalid shell script");
});

test("rejects incomplete heredocs and ignores commands in complete heredoc bodies", () => {
    const source = "cat <<END\napp width=6\n";
    expect(() => parser.parse(source)).toThrow("Unterminated shell heredoc");
    const complete = parser.parse(source + "END\napp width=9\n");
    expect(complete.commands("app").map(app => app.args[0]?.raw)).toEqual(["width=9"]);
});

test.each([
    "x=$USER", 'x="$USER"', 'x="${palette[1]}"', "x=$(echo 5)",
    "x=$((2+5))", "x=*.txt", "x=[abc]", "x={a,b}", '"${opts[@]}"',
])("keeps dynamic words opaque: %s", raw => {
    const script = parser.parse(`app ${raw} width=6`);
    const [word, width] = script.commands()[0]!.args;
    expect(word?.raw).toBe(raw);
    expect(word?.isStatic).toBe(false);
    expect(word?.value).toBeUndefined();
    expect(width?.assignment()?.value).toBe("6");
});

test.each([
    ["path=foo\\ bar", "path=foo bar"],
    ["name='*.txt'", "name=*.txt"],
    ["name=\\*.txt", "name=*.txt"],
    ["x='$HOME'", "x=$HOME"],
    ['"title=\\$5"', "title=$5"],
    ['x="\\q"', "x=\\q"],
])("decodes quoted or escaped literals: %s", (raw, expected) => {
    const script = parser.parse(`app ${raw}`);
    const word = script.commands()[0]!.args[0]!;
    expect(word.raw).toBe(raw);
    expect(word.value).toBe(expected);
});

test("keeps quoted index-like elements and dynamic words in their source positions", () => {
    const script = parser.parse(`opts=("[4]=red" '[a]=b' color=$COLOR width=7)`);
    const array = script.arrays("opts")[0]!;
    expect(array.elements.map(word => word.value)).toEqual(["[4]=red", "[a]=b", undefined, "width=7"]);
    expect(script.hasUnsupportedAssignment("opts")).toBe(false);
});

test("distinguishes command-local assignments and ignores redirects", () => {
    const script = parser.parse("TEMP=red app width=4 >log 2>&1");
    expect(script.commands()[0]?.args.map(word => word.value)).toEqual(["width=4"]);
    expect(script.hasUnsupportedAssignment("TEMP")).toBe(false);
});

test.each(["\n", "\r\n"])("preserves array spans, comments and non-ASCII text with %j endings", eol => {
    const source = [
        "# café 😀", "options=(", "\twidth=6 # keep", '\ttitle="🥑"', ")", 'app "${options[@]}"', "",
    ].join(eol);
    const script = parser.parse(source);
    const [width, title] = script.arrays("options")[0]!.elements;
    expect(script.source).toBe(source);
    expect(width?.value).toBe("width=6");
    expect(title?.raw).toBe('title="🥑"');
    expect(title?.assignment()?.value).toBe("🥑");
    const updated = source.slice(0, width!.start) + "width=8" + source.slice(width!.end);
    expect(updated).toBe(source.replace("width=6", "width=8"));
});

test("maps word boundaries across mixed line endings, including the end of the file", () => {
    const source = 'app x=red\r\n# 😀\napp title="A B"\r\napp size=8';
    const args = parser.parse(source).commands().map(command => command.args[0]!);
    expect(args.map(word => word.value)).toEqual(["x=red", "title=A B", "size=8"]);
    expect(args.map(word => source.slice(word.start, word.end)))
        .toEqual(["x=red", 'title="A B"', "size=8"]);
    expect(args.at(-1)?.end).toBe(source.length);
});

test.each(["\n", "\r\n"])("retains multiline and continued words without treating them as single-line values (%j)", eol => {
    const quoted = `title="a${eol}b"`;
    const continued = `word=ab\\${eol}cd`;
    const source = `app ${quoted} ${continued} \\${eol}  width=8${eol}`;
    const args = parser.parse(source).commands("app")[0]!.args;
    expect(args.map(word => word.raw)).toEqual([quoted, continued, "width=8"]);
    expect(args.map(word => word.value)).toEqual([undefined, undefined, "width=8"]);
});
