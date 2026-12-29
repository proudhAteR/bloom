import { expect, test } from "bun:test";
import { ShellParser } from "../services/Parsers/ShellParser";

const parser = new ShellParser();

test.each([
    "bloom",
    "~/.bun/bin/bloom",
    "/usr/local/bin/bloom",
    "/opt/homebrew/bin/bloom",
    "./bin/bloom",
])("identifies the command at %s without resolving PATH", executable => {
    const script = parser.parse(`${executable} apply`);
    const command = script.commands("bloom")[0]!;

    expect(command.name).toBe("bloom");
    expect(command.executable).toBe(executable);
    expect(command.matches(executable)).toBe(true);
    expect(command.args[0]?.raw).toBe("apply");
    expect(command.background).toBe(false);
});

test("matches every basename but requires exact paths", () => {
    const script = parser.parse(
        "/usr/bin/app one\nother-app two\n./bin/app three\n",
    );

    expect(script.commands("app").map(command => command.executable))
        .toEqual(["/usr/bin/app", "./bin/app"]);
    expect(script.commands("/usr/bin/app")).toHaveLength(1);
    expect(script.commands("bin/app")).toEqual([]);
});

test("preserves a quoted executable and background operator", () => {
    const script = parser.parse('"/Applications/My App/bin/app" width=6 &');
    const command = script.commands("app")[0]!;

    expect(command.command.raw).toBe('"/Applications/My App/bin/app"');
    expect(command.executable).toBe("/Applications/My App/bin/app");
    expect(command.background).toBe(true);
});

test("skips dynamic executables without skipping static commands with dynamic arguments", () => {
    const source = '$HOME/.bun/bin/bloom apply\n"$(find_app)" run\napp "$VALUE"\n';
    const script = parser.parse(source);

    expect(script.commands().map(command => command.name)).toEqual(["app"]);
    expect(script.commands()[0]?.args[0]?.raw).toBe('"$VALUE"');
    expect(script.source).toBe(source);
});
