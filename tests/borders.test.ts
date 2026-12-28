import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BordersContent } from "../models/Contents/BordersContent";
import { BordersEditor } from "../services/Editors/BordersEditor";
import { parseBordersConfig } from "../utils/borders";

const fullConfig = `#!/bin/bash

# Full JankyBorders configuration.
options=(
\tstyle=round
\tactive_color=0xffe2e2e3
\tinactive_color=0xff414550
\tbackground_color=0x00000000
\twidth=6.0
\thidpi=off
\tax_focus=off
\tblacklist="Safari,kitty"
\twhitelist="Finder,Terminal"
)

borders "\${options[@]}"
`;

test("clones a full Borders config byte for byte and cleans up only the clone", async () => {
    const directory = await mkdtemp(join(tmpdir(), "bloom-borders-"));
    try {
        const sourcePath = join(directory, "bordersrc");
        await Bun.write(sourcePath, fullConfig);

        const content = await new BordersEditor().clone(sourcePath, "borders");
        try {
            expect(content.name).toBe("borders");
            expect(content.format).toBe("borders");
            expect(content.read()).toEqual([
                { key: "style", value: "round" },
                { key: "active_color", value: "0xffe2e2e3" },
                { key: "inactive_color", value: "0xff414550" },
                { key: "background_color", value: "0x00000000" },
                { key: "width", value: "6.0" },
                { key: "hidpi", value: "off" },
                { key: "ax_focus", value: "off" },
                { key: "blacklist", value: "Safari,kitty" },
                { key: "whitelist", value: "Finder,Terminal" },
            ]);
            expect(content.read("active_color")).toBe("0xffe2e2e3");
            expect(content.read("blacklist")).toBe("Safari,kitty");
            expect(content.read("missing")).toBeUndefined();
            expect(await Bun.file(content.tmp).arrayBuffer())
                .toEqual(new TextEncoder().encode(fullConfig).buffer);
        } finally {
            await content.cleanup();
        }

        expect(await Bun.file(content.tmp).exists()).toBe(false);
        expect(await Bun.file(sourcePath).text()).toBe(fullConfig);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test("updates options in place without reformatting the script", async () => {
    const source = fullConfig.replaceAll("\n", "\r\n");
    const content = await contentFor(source);

    content
        .set("style", "square")
        .set("active_color", "0xff112233")
        .set("width", 8)
        .set("hidpi", "on")
        .set("ax_focus", "on")
        .set("blacklist", "Safari,kitty,Firefox");

    expect(content.read("style")).toBe("square");
    expect(content.read("width")).toBe("8");
    expect(content.read("blacklist")).toBe("Safari,kitty,Firefox");

    const directory = await mkdtemp(join(tmpdir(), "bloom-borders-"));
    try {
        const path = join(directory, "bordersrc");
        await content.apply(path);
        expect(await Bun.file(path).text()).toBe(source
            .replace("style=round", "style=square")
            .replace("active_color=0xffe2e2e3", "active_color=0xff112233")
            .replace("width=6.0", "width=8")
            .replace("hidpi=off", "hidpi=on")
            .replace("ax_focus=off", "ax_focus=on")
            .replace('blacklist="Safari,kitty"', 'blacklist="Safari,kitty,Firefox"'));
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test("appends missing options to the referenced array before the closing parenthesis", async () => {
    const source = "options=(\n\tstyle=round\n)\n\nborders \"${options[@]}\"\n";
    const content = await contentFor(source);

    content.set("width", 5.0).set("inactive_color", "0xff414550");
    expect(await render(content)).toBe(
        "options=(\n\tstyle=round\n\twidth=5\n\tinactive_color=0xff414550\n)\n\n"
        + "borders \"${options[@]}\"\n",
    );
    expect(content.read("width")).toBe("5");
});

test("appends missing options to single-line arrays and quoted values", async () => {
    const source = "options=(style=round)\nborders \"${options[@]}\"\n";
    const content = await contentFor(source);

    content.set("blacklist", "Safari,kitty");
    expect(await render(content)).toBe(
        "options=(style=round blacklist=Safari,kitty)\nborders \"${options[@]}\"\n",
    );
    expect(content.read("blacklist")).toBe("Safari,kitty");
});

test("updates direct borders invocations and appends before the background operator", async () => {
    const source = "#!/bin/bash\n# keep this comment\n"
        + "borders style=square active_color=0xff00ff00 width=5.0 & # launch\n";
    const content = await contentFor(source);

    expect(content.read("style")).toBe("square");
    expect(content.read("width")).toBe("5.0");
    content
        .set("active_color", "gradient(top_left=0xff000000,bottom_right=0xffffffff)")
        .set("inactive_color", "0xff414550");

    expect(await render(content)).toBe(
        "#!/bin/bash\n# keep this comment\n"
        + "borders style=square active_color='gradient(top_left=0xff000000,bottom_right=0xffffffff)' "
        + "width=5.0 inactive_color=0xff414550 & # launch\n",
    );
    expect(content.read("active_color"))
        .toBe("gradient(top_left=0xff000000,bottom_right=0xffffffff)");
});

test("updates options after multibyte comments without shifting source offsets", async () => {
    const source = "# café 😀\noptions=(\n\twidth=5\n)\nborders \"${options[@]}\"\n";
    const content = await contentFor(source);

    content.set("width", 6);
    expect(await render(content)).toBe(
        "# café 😀\noptions=(\n\twidth=6\n)\nborders \"${options[@]}\"\n",
    );
});

test("updates the last active occurrence and ignores commented options", async () => {
    const source = "options=(\n\twidth=5\n\t# width=99\n\twidth=6\n)\nborders \"${options[@]}\"\n";
    const content = await contentFor(source);

    expect(content.read("width")).toBe("6");
    expect(content.read()).toEqual([
        { key: "width", value: "5" },
        { key: "width", value: "6" },
    ]);
    content.set("width", 7);
    expect(await render(content)).toBe(
        "options=(\n\twidth=5\n\t# width=99\n\twidth=7\n)\nborders \"${options[@]}\"\n",
    );
});

test("quotes updated values safely and preserves an existing quote style", async () => {
    const source = "options=(\n\tblacklist=\"Safari,kitty\"\n\twhitelist=Finder\n)\n"
        + "borders \"${options[@]}\"\n";
    const content = await contentFor(source);

    content.set("blacklist", "Bob's App,Kitty").set("whitelist", "Finder,Terminal");
    expect(await render(content)).toBe(
        "options=(\n\tblacklist=\"Bob's App,Kitty\"\n\twhitelist=Finder,Terminal\n)\n"
        + "borders \"${options[@]}\"\n",
    );
    expect(content.read("blacklist")).toBe("Bob's App,Kitty");
    expect(content.read("whitelist")).toBe("Finder,Terminal");
});

test("reads existing shell-escaped values", async () => {
    const source = "options=(\n\tblacklist='Bob'\\''s App,Kitty'\n)\n"
        + "borders \"${options[@]}\"\n";
    const content = await contentFor(source);

    expect(content.read("blacklist")).toBe("Bob's App,Kitty");
});

test("rejects invalid keys and values without changing the script", async () => {
    const source = "options=(\n\twidth=5\n)\nborders \"${options[@]}\"\n";
    const content = await contentFor(source);

    expect(() => content.set("#comment", 1)).toThrow("Invalid Borders option key");
    expect(() => content.set("width", { value: 5 })).toThrow(
        "Cannot convert the value for Borders option 'width' to text.",
    );
    expect(() => content.set("width", "5\n6")).toThrow("single-line string");
    expect(await render(content)).toBe(source);
});

test.each([
    ["a script without a borders command", "#!/bin/bash\necho hello\n", "No active Borders command"],
    ["an unknown options array", "borders \"${missing[@]}\"\n", "unknown options array 'missing'"],
    ["a non-option argument", "borders style=round --verbose\n", "Unsupported Borders argument '--verbose'"],
    ["a nested shell construct in the active array", "options=(style=round $(echo width=5))\nborders \"${options[@]}\"\n", "Unsupported"],
    ["an unterminated quote", "borders style='round", "Unterminated"],
    ["a line continuation", "borders width=5\\\n.0\n", "Unsupported line continuation"],
])("rejects unsupported configuration: %s", async (_name, source, message) => {
    await expect(parseBordersConfig(source)).rejects.toThrow(message);
});

async function contentFor(source: string): Promise<BordersContent> {
    const document = await parseBordersConfig(source);
    return new BordersContent(
        "bordersrc",
        document,
        new TextEncoder().encode(source).buffer,
    );
}

async function render(content: BordersContent): Promise<string> {
    const directory = await mkdtemp(join(tmpdir(), "bloom-borders-render-"));
    try {
        const path = join(directory, "bordersrc");
        await content.apply(path);
        return await Bun.file(path).text();
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}
