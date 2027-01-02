import { JSONC } from "bun";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readdir, readlink, stat, rm, rmdir, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import baseConfig from "../config/base.json";
import defaults from "../config/default-seeds.json";
import { version } from "../package.json";
import { isBloomConfig } from "../utils/validation";

const entryPoint = fileURLToPath(new URL("../index.ts", import.meta.url));

const tempName = `bloom-${process.getuid?.() ?? "user"}`;
let root: string;
let cwd: string;
let home: string;
let configPath: string;

beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "bloom-cli-"));
    cwd = join(root, "work");
    home = join(root, "home");
    configPath = join(home, ".config", "bloom", "config.json");

    await mkdir(cwd);
    await mkdir(dirname(configPath), { recursive: true });
});

afterEach(async () => {
    await rm(root, { recursive: true, force: true });
});

async function runCli(args: string[], overrides: Record<string, string | undefined> = {}) {
    const env: Record<string, string | undefined> = {
        ...process.env,
        HOME: home,
        TMPDIR: root,
        VISUAL: "",
        EDITOR: "",
        ...overrides,
    };
    for (const key of Object.keys(env)) if (env[key] === undefined) delete env[key];

    const child = Bun.spawn([process.execPath, entryPoint, ...args], {
        cwd,
        env,
        stdout: "pipe",
        stderr: "pipe",
    });
    const [exitCode, stdout, stderr] = await Promise.all([
        child.exited,
        child.stdout.text(),
        child.stderr.text(),
    ]);
    return { exitCode, stdout, stderr };
}

async function applyInTerminal() {
    const drained = Promise.withResolvers<void>();
    let output = "";
    const child = Bun.spawn([process.execPath, entryPoint, "apply"], {
        cwd,
        env: { ...process.env, HOME: home, TMPDIR: root },
        terminal: {
            data(_, chunk) { output += Buffer.from(chunk).toString(); },
            exit() { drained.resolve(); },
        },
    });
    try {
        const exitCode = await child.exited;
        await drained.promise;
        return { exitCode, output: output.trim() };
    } finally {
        child.terminal?.close();
    }
}

async function expectNoWorkingCopies() {
    const files = await readdir(join(root, tempName), { recursive: true });
    const working = files.filter(file => file.endsWith(".tmp") || file.endsWith(".bak"));
    expect(working.filter(file => !["previous.tmp", "previous.bak"].includes(basename(file)))).toEqual([]);
}

/**
 * Captures file bytes before an apply, including comments and line endings.
 *
 * @param paths Existing destinations, definitions, backups or saved selections.
 * @returns Independent byte snapshots indexed by the original file paths.
 */
async function captureFiles(paths: string[]): Promise<Map<string, Uint8Array<ArrayBuffer>>> {
    const snapshots = new Map<string, Uint8Array<ArrayBuffer>>();
    for (const path of paths) snapshots.set(path, await Bun.file(path).bytes());
    return snapshots;
}

/**
 * Checks each file against its pre-apply bytes and identifies any changed path.
 *
 * @param snapshots Files captured before running the command.
 */
async function expectUnchangedFiles(snapshots: ReadonlyMap<string, Uint8Array<ArrayBuffer>>): Promise<void> {
    for (const [path, original] of snapshots) {
        expect(await Bun.file(path).bytes(), path).toEqual(original);
    }
}

describe("Bloom CLI", () => {
    test("--version prints the package version without creating a config", async () => {
        const result = await runCli(["--version"]);
        expect(result.exitCode).toBe(0);
        expect(result.stdout.trim()).toBe(version);
        expect(await Bun.file(configPath).exists()).toBe(false);
    });

    test("refuses a symlink as the temporary directory", async () => {
        await symlink(cwd, join(root, tempName));
        const result = await runCli(["peek"]);
        expect(result.exitCode).not.toBe(0);
        expect(result.stderr).toContain("Refusing unsafe Bloom directory");
        expect(await readdir(cwd)).toEqual([]);
    });

    test("applies through dotconf symlinks without replacing them", async () => {
        const dotconf = join(root, "dotconf");
        const bloomTarget = join(dotconf, "bloom", ".config", "bloom");
        const petalTarget = join(dotconf, "zed", ".config", "zed", "settings.json");
        const petalPath = join(home, ".config", "zed", "settings.json");
        const bloomLink = dirname(configPath);
        const configTarget = join(bloomTarget, "config.json");
        const petalName = `zed-${crypto.randomUUID()}`;

        await mkdir(bloomTarget, { recursive: true });
        await mkdir(dirname(petalTarget), { recursive: true });
        await mkdir(dirname(petalPath), { recursive: true });
        await rmdir(bloomLink);
        await symlink(bloomTarget, bloomLink, "dir");
        await symlink(petalTarget, petalPath, "file");

        const original = '{\n  // Keep this comment.\n  "ui_font_family": "Original"\n}\n';
        await Bun.write(petalTarget, original);
        await Bun.write(configTarget, JSON.stringify({
            font: { face: "JetBrains Mono", size: 13 },
            petals: [{
                name: petalName,
                path: petalPath,
                format: "json",
                mappings: [{ from: "font.face", to: "ui_font_family" }],
            }],
        }));

        async function expectLinksIntact() {
            expect(await readlink(bloomLink)).toBe(bloomTarget);
            expect(await readlink(petalPath)).toBe(petalTarget);
        }

        expect((await runCli(["apply"])).exitCode).toBe(0);
        const firstApplied = original.replace("Original", "JetBrains Mono");
        expect(await Bun.file(petalTarget).text()).toBe(firstApplied);
        await expectLinksIntact();

        expect((await runCli(["apply", "-f", "JetBrains Mono"])).exitCode).toBe(0);
        expect(await Bun.file(petalTarget).text()).toBe(original.replace("Original", "JetBrains Mono"));
        expect((await Bun.file(configTarget).json()).font.face).toBe("JetBrains Mono");
        await expectLinksIntact();
    });
    test("creates the config before opening the editor and forwards editor arguments", async () => {
        const result = await runCli(["edit"], { VISUAL: "echo --wait", EDITOR: "false" });

        expect(result.exitCode).toBe(0);
        expect(result.stdout.trim()).toBe("--wait " + configPath);
        expect(await Bun.file(configPath).json()).toEqual(baseConfig);
        expect(result.stderr).toBe("");
    });

    test("seeds a missing config on peek and preserves an existing config", async () => {
        await rm(dirname(configPath), { recursive: true });
        const first = await runCli(["peek"]);
        expect(first.exitCode).toBe(0);
        expect(JSON.parse(first.stdout)).toEqual(baseConfig);
        expect(await Bun.file(configPath).json()).toEqual(baseConfig);

        const custom = '{\n  // Preserve this comment.\n  "petals": []\n}\n';
        await Bun.write(configPath, custom);
        expect((await runCli(["peek", "-f"])).exitCode).toBe(0);
        expect(await Bun.file(configPath).text()).toBe(custom);
    });

    test("the starter config passes validation without accessing any linked files", () => {
        expect(isBloomConfig(baseConfig)).toBe(true);
    });

    test("redirected apply stays silent with the starter config", async () => {
        expect(await runCli(["apply"])).toEqual({ exitCode: 0, stdout: "", stderr: "" });
    });

    test.skipIf(process.platform === "win32")("interactive apply counts petals only after success", async () => {
        expect(await applyInTerminal()).toEqual({
            exitCode: 0,
            output: "No petals configured. Run bloom edit to add one.",
        });

        const path = join(cwd, "settings.json");
        await Bun.write(path, "{}");
        const first = { name: "one", path, format: "json", mappings: [{ from: "font.face", to: "face" }] };
        const second = { name: "two", path, format: "json", mappings: [{ from: "font.size", to: "size" }] };
        const config = { ...baseConfig, font: { face: "Private font", size: 15 }, petals: [...baseConfig.petals, first] };
        await Bun.write(configPath, JSON.stringify(config));
        expect(await applyInTerminal()).toEqual({ exitCode: 0, output: "Applied 1 petal." });

        config.petals.push(second);
        await Bun.write(configPath, JSON.stringify(config));
        expect(await applyInTerminal()).toEqual({ exitCode: 0, output: "Applied 2 petals." });
        expect(await Bun.file(path).json()).toEqual(config.font);

        second.mappings[0]!.from = "missing";
        await Bun.write(configPath, JSON.stringify(config));
        const failed = await applyInTerminal();
        expect(failed.exitCode).toBe(1);
        expect(failed.output).toContain("does not exist");
        expect(failed.output).not.toContain("Applied");
    });

    test("skips blank petals and infers a format left empty on a configured petal", async () => {
        const path = join(cwd, "app.toml");
        const config = {
            value: "blue",
            petals: [
                { name: "", path: "", mappings: [], format: "" },
                { name: "app", path, mappings: [{ from: "value", to: "color" }], format: "" },
            ],
        };
        await Bun.write(configPath, JSON.stringify(config));
        await Bun.write(path, 'color = "red"\n');

        expect(await runCli(["apply"])).toEqual({ exitCode: 0, stdout: "", stderr: "" });
        expect(await Bun.file(path).text()).toBe('color = "blue"\n');
        expect(await Bun.file(configPath).json()).toEqual(config);
    });

    test("rejects a partially filled petal", async () => {
        const petals = [{ name: "app", path: "", mappings: [], format: "" }];
        await Bun.write(configPath, JSON.stringify({ petals }));

        const result = await runCli(["apply"]);
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("valid petals and mappings");
    });

    test("falls back to EDITOR when VISUAL is unset", async () => {
        const result = await runCli(["edit"], { EDITOR: "echo" });

        expect(result.exitCode).toBe(0);
        expect(result.stdout.trim()).toBe(configPath);
    });

    test.each(["--editor", "-e"])("edit uses %s before VISUAL and EDITOR", async (flag) => {
        const result = await runCli(["edit", flag, "echo"], { VISUAL: "false", EDITOR: "false" });
        expect(result.exitCode).toBe(0);
        expect(result.stdout.trim()).toBe(configPath);
    });

    test("edit opens a malformed main config for repair without changing its bytes", async () => {
        const malformed = "// unfinished edit\n{ bad\n";
        await Bun.write(configPath, malformed);

        const edit = await runCli(["edit", "-e", "echo"]);
        expect(edit.exitCode).toBe(0);
        expect(edit.stdout.trim()).toBe(configPath);
        expect(edit.stderr).toBe("");
        expect(await Bun.file(configPath).text()).toBe(malformed);

        await expectNoWorkingCopies();
    });

    test.each(["peek", "apply"])("%s still rejects a malformed main config", async command => {
        const malformed = "{ bad\n";
        await Bun.write(configPath, malformed);
        const result = await runCli([command]);
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toMatch(/failed to parse JSONC|JSONC parse error/i);
        expect(await Bun.file(configPath).text()).toBe(malformed);
        await expectNoWorkingCopies();
    });

    test("bare peek prints the complete config without editing the source", async () => {
        const config = { font: { face: "SF Mono", size: 13 }, petals: [], enabled: false };
        const source = `// Keep this comment\n${JSON.stringify(config)}\n`;
        await Bun.write(configPath, source);

        const result = await runCli(["peek"], { VISUAL: "false" });

        expect(result.exitCode).toBe(0);
        expect(result.stdout).toBe(JSON.stringify(config, null, 2) + "\n");
        expect(result.stderr).toBe("");
        expect(await Bun.file(configPath).text()).toBe(source);
    });

    test("peek prints a nested config value without launching the editor", async () => {
        await Bun.write(configPath, '{"font":{"face":"CLI test font"}}');
        await Bun.write(join(cwd, "config.json"), "{}");
        const result = await runCli(["peek", "-q", "font.face"], { VISUAL: "false" });

        expect(result.exitCode).toBe(0);
        expect(JSON.parse(result.stdout)).toBe("CLI test font");
        expect(result.stderr).toBe("");
    });

    test("peek highlights JSON output when color is enabled", async () => {
        await Bun.write(configPath, '{"font":{"face":"CLI test font","size":13}}');
        const result = await runCli(["peek", "-q", "font"], {
            FORCE_COLOR: "1",
            NO_COLOR: undefined,
            TERM: "xterm-256color",
        });

        expect(result.exitCode).toBe(0);
        expect(result.stdout).toContain("\x1b[");
        expect(result.stdout.replace(/\x1b\[[0-9;]*m/g, "")).toBe(
            JSON.stringify({ face: "CLI test font", size: 13 }, null, 2) + "\n",
        );
        expect(result.stderr).toBe("");
    });

    test("peek keeps repeated queries in order without falling back to the full config", async () => {
        await Bun.write(configPath, '{"enabled":false,"count":0,"petals":[]}');
        const result = await runCli(["peek", "--no-flower", "-q", "enabled", "-q", "count"]);

        expect(result.exitCode).toBe(0);
        expect(result.stdout).toBe("false\n0\n");
        expect(result.stderr).toBe("");
    });

    test.each(["--flower", "-f"])("lists only petals with %s", async (flag) => {
        await Bun.write(
            configPath,
            '{"font":"CLI test font","petals":[{"name":"test-editor","path":"settings.json","mappings":[{"from":"font","to":"font"}]}]}',
        );
        const result = await runCli(["peek", flag], { VISUAL: "false" });

        expect(result.exitCode).toBe(0);
        expect(JSON.parse(result.stdout)).toEqual([{
            name: "test-editor",
            path: "settings.json",
            mappings: [{ from: "font", to: "font" }],
        }]);
        expect(result.stdout).not.toContain("CLI test font");
        expect(result.stderr).toBe("");
    });

    test.each(["--themes", "-t"])("prints all defined palettes with %s", async (flag) => {
        const palettes = { catppuccin: { starship: "catppuccin_mocha" } };
        await Bun.write(
            configPath,
            JSON.stringify({ theme: { palette: "catppuccin" }, palettes, petals: [] }),
        );
        const result = await runCli(["peek", flag], { VISUAL: "false" });

        expect(result.exitCode).toBe(0);
        expect(JSON.parse(result.stdout)).toEqual(palettes);
        expect(result.stderr).toBe("");
    });

    test("peek prints petals before the query result when both flags are set", async () => {
        await Bun.write(
            configPath,
            '{"font":"CLI test font","petals":[{"name":"test-editor","path":"settings.json","mappings":[{"from":"font","to":"font"}]}]}',
        );
        const result = await runCli(["peek", "--query", "font", "--flower"], { VISUAL: "false" });

        expect(result.exitCode).toBe(0);
        const { petals } = await Bun.file(configPath).json();
        expect(result.stdout.trim()).toBe(JSON.stringify(petals, null, 2) + '\n"CLI test font"');
        expect(result.stderr).toBe("");
    });

    test("peek reports unresolved interpolated queries before printing any selections", async () => {
        await Bun.write(configPath, '{"active":"unknown","presets":{},"petals":[]}');
        const result = await runCli(["peek", "-f", "-q", "presets.${active}"]);
        expect(result.exitCode).toBe(1);
        expect(result.stdout).toBe("");
        expect(result.stderr).toContain("presets.unknown");
        expect(result.stderr).toContain("presets.${active}");
    });

    test.each<[string, string[]]>([
        ["size", ["-s", "12", "-s", "14"]],
        ["font", ["-f", "One", "-f", "Two"]],
        ["theme", ["--theme", "day", "-t", "night"]],
        ["variant", ["--variant=italic", "--variant=italic"]],
    ])("rejects repeated --%s before creating a config", async (name, args) => {
        const result = await runCli(["apply", ...args]);
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain(`--${name}`);
        expect(await Bun.file(configPath).exists()).toBe(false);
    });

    test("a duplicate override leaves saved settings, petals and backups untouched", async () => {
        const path = join(cwd, "editor.json");
        const original = '{"font_size":10}\n';
        const source = JSON.stringify({
            font: { face: "Original", size: 13 },
            petals: [{ name: "editor", path, mappings: [{ from: "font.size", to: "font_size" }] }],
        });
        await Bun.write(path, original);
        await Bun.write(configPath, source);

        const result = await runCli(["apply", "-f", "New", "--size=12", "-s", "14"]);
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("--size");
        expect(await Bun.file(configPath).text()).toBe(source);
        expect(await Bun.file(path).text()).toBe(original);
        expect(await Bun.file(join(root, tempName, "editor", "previous.json")).exists()).toBe(false);
    });

    test("one selector switches TOML and Ghostty palettes and peek previews the same path", async () => {
        const starship = join(cwd, "starship.toml");
        const ghostty = join(cwd, "ghostty.conf");
        const from = "theme.active";
        const palettes = {
            catppuccin: { starship: "catppuccin_mocha", ghostty: "Catppuccin Mocha" },
            kanagawa: { starship: "kanagawa_dragon", ghostty: "Kanagawa Dragon" },
        };
        const petals = [
            { name: "starship", path: starship, format: "toml", mappings: [{ from: from + ".starship", to: "palette" }] },
            { name: "ghostty", path: ghostty, format: "ghostty", mappings: [{ from: from + ".ghostty", to: "theme" }] },
        ];
        await Bun.write(starship, 'palette = "old" # keep\n');
        await Bun.write(ghostty, "theme = old\n");

        for (const [palette, values] of Object.entries(palettes)) {
            const source = JSON.stringify({ theme: { palette }, palettes, petals });
            await Bun.write(configPath, source);
            const preview = await runCli(["peek", "-q", from]);
            expect(preview.exitCode).toBe(0);
            expect(JSON.parse(preview.stdout)).toEqual(values);
            expect((await runCli(["apply"])).exitCode).toBe(0);
            expect(await Bun.file(starship).text()).toBe(`palette = "${values.starship}" # keep\n`);
            expect(await Bun.file(ghostty).text()).toBe(`theme = ${values.ghostty}\n`);
            expect(await Bun.file(configPath).text()).toBe(source);
        }
    });

    test.each([
        ["settings.jsonc", "json", "previous.jsonc", '{ // keep\r\n  "theme": "old"\r\n}'],
        ["starship.toml", "toml", "previous.toml", 'theme = "old" # keep\n'],
        ["ghostty.conf", "ghostty", "previous.conf", "theme = old\n"],
        ["config.bak", "ghostty", "previous.bak", "theme = old\n"],
        ["config.tmp", "ghostty", "previous.tmp", "theme = old\n"],
        ["config", "ghostty", "previous.ghostty", "theme = old\n"],
    ])("backs up %s byte for byte using its extension or format", async (file, format, backup, original) => {
        const path = join(cwd, file);
        await Bun.write(path, original);
        await Bun.write(configPath, JSON.stringify({
            theme: "new",
            petals: [{ name: "app", path, format, mappings: [{ from: "theme", to: "theme" }] }],
        }));

        const result = await runCli(["apply"]);
        expect(result.exitCode).toBe(0);
        const folder = join(root, tempName, "app");
        expect(await readdir(folder)).toEqual([backup]);
        expect(await Bun.file(join(folder, backup)).text()).toBe(original);
        await expectNoWorkingCopies();
    });

    test.each(["overlong", "directory"])("an unusable backup path on a later petal leaves all files untouched (%s)", async (kind) => {
        const first = join(cwd, "first.conf");
        // The destination fits in 255 bytes, but previous.<extension> needs 257.
        const second = join(cwd, kind === "directory" ? "b.conf" : "b." + "x".repeat(248));
        if (kind === "directory") {
            await mkdir(join(root, tempName, "second", "previous.conf"), { recursive: true, mode: 0o700 });
        }
        const backup = join(root, tempName, "first", "previous.conf");
        await Bun.write(configPath, JSON.stringify({
            font: { face: "original" },
            petals: [
                { name: "first", path: first, format: "ghostty", mappings: [{ from: "font.face", to: "family" }] },
                { name: "second", path: second, format: "ghostty", mappings: [{ from: "font.face", to: "family" }] },
            ],
        }));
        await Bun.write(first, "family = one\n");
        await Bun.write(second, "family = two\n");
        await mkdir(dirname(backup), { recursive: true, mode: 0o700 });
        await Bun.write(backup, "previous");
        const before = await captureFiles([configPath, first, second, backup]);

        const result = await runCli(["apply", "-f", "new"]);
        expect(result.exitCode).toBe(1);
        await expectUnchangedFiles(before);
        await expectNoWorkingCopies();
        expect(result.stderr).toContain("second");
        expect(result.stderr).toContain("backup");
    });

    test.each([207, 208, 214])("a %i-character petal name fits both working files", async (length) => {
        // With a 36-character UUID, appending ".backup" to the working
        // filename would exceed 255 bytes for names longer than 207.
        const name = "a".repeat(length);
        const path = join(cwd, "b.conf");
        const original = "theme = old\n";
        await Bun.write(path, original);
        await Bun.write(configPath, JSON.stringify({
            theme: "new",
            petals: [{ name, path, format: "ghostty", mappings: [{ from: "theme", to: "theme" }] }],
        }));

        const result = await runCli(["apply"]);
        expect(result.exitCode).toBe(0);
        const folder = join(root, tempName, name);
        expect(await readdir(folder)).toEqual(["previous.conf"]);
        expect(await Bun.file(join(folder, "previous.conf")).text()).toBe(original);
        expect(await Bun.file(path).text()).toContain("new");
    });

    test("a backup name at the 255-byte limit keeps the full extension", async () => {
        const extension = "x".repeat(246);
        const path = join(cwd, "b." + extension);
        await Bun.write(path, "theme = old\n");
        await Bun.write(configPath, JSON.stringify({
            theme: "new",
            petals: [{ name: "app", path, format: "ghostty", mappings: [{ from: "theme", to: "theme" }] }],
        }));

        const result = await runCli(["apply"]);
        expect(result.exitCode).toBe(0);
        const backup = join(root, tempName, "app", "previous." + extension);
        expect(await Bun.file(backup).text()).toBe("theme = old\n");
        expect(await Bun.file(path).text()).toContain("new");
        await expectNoWorkingCopies();
    });

    test.each(["-f", "--font", "-t", "--theme", "-v", "--variant"])("rejects apply %s without a value before writing any files", async (flag) => {
        const path = join(cwd, "settings.json");
        const settings = '{"font":"Original"}';
        const config = JSON.stringify({
            font: { face: "Mono" },
            theme: { palette: "ocean", variant: "dark" },
            petals: [{ name: "editor", path, mappings: [{ from: "font.face", to: "font" }] }],
        });
        await Bun.write(configPath, config);
        await Bun.write(path, settings);

        for (const rest of [[], ["--size", "14"]]) {
            const result = await runCli(["apply", flag, ...rest]);
            expect(result.exitCode).not.toBe(0);
            // Yargs translates the error, but the last line still names the option.
            const message = result.stderr.trim().split("\n").at(-1);
            expect(message).toMatch(new RegExp(`\\b${flag.replace(/^-+/, "")}\\b`));
            expect(await Bun.file(configPath).text()).toBe(config);
            expect(await Bun.file(path).text()).toBe(settings);
            expect(await Bun.file(join(root, tempName, "editor", "previous.json")).exists()).toBe(false);
        }
    });

    test("applies overrides before interpolation and preserves objects across shared destinations", async () => {
        const path = join(cwd, "app.json");
        const link = join(cwd, "app-link.json");
        await Bun.write(path, "{}");
        await symlink(path, link);
        const colors = { "1": "magenta", "2": "blue" };
        await Bun.write(configPath, JSON.stringify({
            font: { face: "old" },
            presets: { star: { colors, flags: [false, 0] } },
            petals: [
                { name: "logo", path, mappings: [{ from: "presets.${font.face}.colors", to: "logo.color" }] },
                { name: "flags", path: link, mappings: [{ from: "presets.${font.face}.flags", to: "flags" }] },
            ],
        }));
        const applied = await runCli(["apply", "-f", "star"]);
        expect(applied.exitCode).toBe(0);
        expect(await Bun.file(path).json()).toEqual({ logo: { color: colors }, flags: [false, 0] });
        expect((await stat(join(root, tempName))).mode & 0o077).toBe(0);
        expect((await stat(join(root, tempName, "logo", "previous.json"))).mode & 0o077).toBe(0);
        expect(await Bun.file(join(root, tempName, "logo", "previous.json")).json()).toEqual({});
        expect(await Bun.file(join(root, tempName, "flags", "previous.json")).json()).toEqual({ logo: { color: colors } });
        expect((await Bun.file(configPath).json()).font.face).toBe("star");
        expect(await readlink(link)).toBe(path);
        await expectNoWorkingCopies();
    });

    test.each([
        ["presets.${missing}", "Missing reference 'missing'"],
        ["presets.${font.face}", "presets.unknown"],
        ["presets.${font.face", "Malformed placeholder"],
        ["presets.${font}", "nonblank string"],
        ["presets.${selected}", "Cannot convert the value for Ghostty"],
    ])("rejects %s on a later petal before changing files or backups", async (from, message) => {
        const first = join(cwd, "first.json");
        const second = join(cwd, "second.conf");
        const backup = join(root, tempName, "first", "previous.json");
        const source = JSON.stringify({
            font: { face: "original" },
            presets: { star: { color: "blue" } },
            selected: "star",
            petals: [
                { name: "first", path: first, mappings: [{ from: "font.face", to: "family" }] },
                { name: "second", path: second, format: "ghostty", mappings: [{ from, to: "theme" }] },
            ],
        });
        await Bun.write(configPath, source);
        await Bun.write(first, "{}");
        await Bun.write(second, "theme = original\n");
        await mkdir(dirname(backup), { recursive: true, mode: 0o700 });
        await Bun.write(backup, "previous");
        const result = await runCli(["apply", "-f", "unknown"]);
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain(message);
        expect(await Bun.file(first).text()).toBe("{}");
        expect(await Bun.file(second).text()).toBe("theme = original\n");
        expect(await Bun.file(backup).text()).toBe("previous");
        expect(await Bun.file(configPath).text()).toBe(source);
        await expectNoWorkingCopies();
    });

    test.each([
        ["starship.toml", undefined, 'theme = "old"\n'],
        ["settings.local.TOML", undefined, 'theme = "old"\n'],
        ["settings.jsonc", undefined, '// Keep\n{"theme":"old"}\n'],
        ["terminal.ghostty", undefined, "theme = old\n"],
        ["theme.shell", undefined, "THEME=old # bloom:theme\n"],
        ["config.fish", "shell", "set -g THEME old # bloom:theme\n"],
        ["bordersrc", "shell", "theme=old # bloom:theme\n"],
        ["config", undefined, '{"theme":"old"}\n'],
        ["config", "ghostty", "theme = old\n"],
        ["settings.toml", "json", '{"theme":"old"}\n'],
    ])("selects the editor for %s (case %#)", async (filename, format, original) => {
        const path = join(cwd, filename);
        await Bun.write(path, original);
        await Bun.write(configPath, JSON.stringify({
            theme: "new",
            petals: [{ name: "app", path, format, mappings: [{ from: "theme", to: "theme" }] }],
        }));

        const result = await runCli(["apply"]);
        expect(result.exitCode).toBe(0);
        expect(await Bun.file(path).text()).toBe(original.replace("old", "new"));
    });

    test.each([
        ["app.conf", undefined, "Unknown extension '.conf'"],
        ["config.fish", undefined, "Unknown extension '.fish'"],
        ["app.json", "constructor", "Unknown format 'constructor'"],
    ])("reports an unsupported editor for %s", async (filename, format, message) => {
        const path = join(cwd, filename);
        await Bun.write(path, "{}");
        await Bun.write(configPath, JSON.stringify({
            theme: "new",
            petals: [{ name: "app", path, format, mappings: [{ from: "theme", to: "theme" }] }],
        }));

        const result = await runCli(["apply"]);
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain(message);
        expect(await Bun.file(path).text()).toBe("{}");
    });

    test("applies configured values through petal mappings", async () => {
        const settings = join(cwd, "settings.json");
        await Bun.write(settings, `{
  // This comment should survive targeted updates.
  "ui_font_family": "Old UI font",
  "buffer_font_family": "Old buffer font",
  "theme": "Old theme",
  "untouched": true,
}`);
        await Bun.write(configPath, JSON.stringify({
            values: {
                font: "SF Mono",
                theme: "Catppuccin Mocha",
            },
            petals: [{
                name: "test-editor",
                path: settings,
                format: "json",
                mappings: [
                    { from: "values.font", to: "ui_font_family" },
                    { from: "values.font", to: "buffer_font_family" },
                    { from: "values.theme", to: "theme" },
                ],
            }],
        }));

        const result = await runCli(["apply"]);

        expect(result.exitCode).toBe(0);
        expect(result.stderr).toBe("");

        const settingsText = await Bun.file(settings).text();
        expect(JSONC.parse(settingsText)).toEqual({
            ui_font_family: "SF Mono",
            buffer_font_family: "SF Mono",
            theme: "Catppuccin Mocha",
            untouched: true,
        });
        expect(settingsText).toContain("// This comment should survive targeted updates.");
    });


    test("applies and saves the configured font face", async () => {
        const settings = join(cwd, "settings.json");
        const configText = JSON.stringify({
            font: { face: "Configured font", size: 13 },
            petals: [{
                name: "test-editor",
                path: settings,
                mappings: [{ from: "font.face", to: "ui_font_family" }],
            }],
        });
        await Bun.write(settings, '{"ui_font_family":"Old font"}');
        await Bun.write(configPath, configText);

        const result = await runCli(["apply", "-f", "JetBrains Mono"]);

        expect(result.exitCode).toBe(0);
        expect(result.stderr).toBe("");
        expect(await Bun.file(settings).json()).toEqual({
            ui_font_family: "JetBrains Mono",
        });
        expect(await Bun.file(configPath).json()).toEqual({
            ...JSON.parse(configText),
            font: { face: "JetBrains Mono", size: 13 },
        });
    });

    test.each([
        { value: null, target: "theme" },
        { value: { colors: ["blue", null] }, target: "theme.colors[1]" },
    ])("rejects null at $target without rewriting the TOML file", async ({ value, target }) => {
        const path = join(cwd, "settings.toml");
        const original = 'theme = "old" # keep this\n';
        const backup = join(root, tempName, "test-toml", "previous.toml");
        await mkdir(dirname(backup), { recursive: true, mode: 0o700 });
        await Bun.write(backup, 'theme = "previous"\n');
        await Bun.write(path, original);
        await Bun.write(configPath, JSON.stringify({
            value,
            petals: [{
                name: "test-toml",
                path,
                format: "toml",
                mappings: [{ from: "value", to: "theme" }],
            }],
        }));

        const result = await runCli(["apply"]);
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain(`TOML cannot represent null at '${target}'`);
        expect(await Bun.file(path).text()).toBe(original);
        expect(await Bun.file(backup).text()).toBe('theme = "previous"\n');
    });

    test("allows null in JSON mappings", async () => {
        const path = join(cwd, "settings.json");
        await Bun.write(path, '{"theme":"old"}');
        await Bun.write(configPath, JSON.stringify({
            theme: null,
            petals: [{
                name: "test-json",
                path,
                mappings: [{ from: "theme", to: "theme" }],
            }],
        }));

        expect((await runCli(["apply"])).exitCode).toBe(0);
        expect(await Bun.file(path).json()).toEqual({ theme: null });
    });

    test("repeated palette updates preserve Starship's multiline TOML strings", async () => {
        const path = join(cwd, "starship.toml");
        const original = String.raw`format = """
$os\
$directory\
$character"""

right_format = """
\n\
$time"""

palette = 'old' # active palette
`;
        await Bun.write(path, original);
        await Bun.write(configPath, JSON.stringify({
            themes: ["old", "new"],
            petals: [{
                name: `starship-${crypto.randomUUID()}`,
                path,
                format: "toml",
                mappings: [{ from: "themes[1]", to: "palette" }],
            }],
        }));

        for (let run = 0; run < 2; run++) {
            expect((await runCli(["apply"])).exitCode).toBe(0);
            expect(await Bun.file(path).text()).toBe(original.replace("'old'", "'new'"));
        }
    });

    test("rejects invalid UTF-8 in a Ghostty comment before committing any petal", async () => {
        const first = join(cwd, "first.json");
        const terminal = join(cwd, "terminal.conf");
        const firstBackup = join(root, tempName, "first", "previous.json");
        const terminalBackup = join(root, tempName, "terminal", "previous.conf");
        const original = Buffer.concat([
            Buffer.from("font-size = 12\n# "),
            Buffer.from([0xff]),
            Buffer.from("\n"),
        ]);
        const source = JSON.stringify({
            font: { size: 12 },
            petals: [
                { name: "first", path: first, mappings: [{ from: "font.size", to: "size" }] },
                { name: "terminal", path: terminal, format: "ghostty", mappings: [{ from: "font.size", to: "font-size" }] },
            ],
        });
        await Bun.write(configPath, source);
        await Bun.write(first, "{}");
        await Bun.write(terminal, original);
        for (const backup of [firstBackup, terminalBackup]) {
            await mkdir(dirname(backup), { recursive: true, mode: 0o700 });
            await Bun.write(backup, "existing backup");
        }

        const result = await runCli(["apply", "-s", "17"]);
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("terminal");
        expect(result.stderr).toContain("UTF-8");
        expect(await Bun.file(first).text()).toBe("{}");
        expect(Buffer.from(await Bun.file(terminal).arrayBuffer())).toEqual(original);
        expect(await Bun.file(firstBackup).text()).toBe("existing backup");
        expect(await Bun.file(terminalBackup).text()).toBe("existing backup");
        expect(await Bun.file(configPath).text()).toBe(source);
        await expectNoWorkingCopies();
    });

    test("applies a Ghostty petal without reformatting it", async () => {
        const settings = join(cwd, "ghostty-config");
        const original = "# Keep café and \uFFFD\r\nfont-size  =  12\r\ntheme = Koda";
        const petalName = `ghostty-${crypto.randomUUID()}`;
        const petals = [{
            name: petalName,
            path: settings,
            format: "ghostty",
            mappings: [{ from: "size", to: "font-size" }, { from: "face", to: "font-family" }],
        }];
        await Bun.write(settings, original);
        await Bun.write(configPath, JSON.stringify({ size: 13, face: "JetBrains Mono", petals }));

        expect((await runCli(["apply"])).exitCode).toBe(0);
        const updated = `${original.replace("  12", "  13")}\r\nfont-family = JetBrains Mono`;
        expect(await Bun.file(settings).text()).toBe(updated);

        await Bun.write(configPath, JSON.stringify({ size: { points: 16 }, face: "JetBrains Mono", petals }));
        const rejected = await runCli(["apply"]);
        expect(rejected.exitCode).toBe(1);
        expect(rejected.stderr).toContain("Cannot convert the value for Ghostty setting 'font-size' to text.");
        expect(await Bun.file(settings).text()).toBe(updated);
    });

    test("does not modify petals when the config is invalid", async () => {
        const settings = join(cwd, "settings.json");
        const originalSettings = '{"ui_font_family":"Original"}';
        await Bun.write(settings, originalSettings);
        await Bun.write(configPath, JSON.stringify({
            petals: [{
                name: "test-editor",
                path: settings,
                mappings: [{ from: "missing", to: "ui_font_family" }],
            }],
        }));

        const result = await runCli(["apply"]);

        expect(result.exitCode).not.toBe(0);
        expect(result.stderr).toContain("config path 'missing' does not exist");
        expect(await Bun.file(settings).text()).toBe(originalSettings);
    });

    test("peek exposes the computed parent without binding a petal or persisting defaults", async () => {
        const palette = { ghostty: "Night" };
        const saved = { theme: { palette: "night" }, palettes: { night: palette } };
        const source = JSON.stringify(saved);
        await Bun.write(configPath, source);

        const parent = await runCli(["peek", "-q", "theme"]);
        expect(parent.exitCode).toBe(0);
        expect(JSON.parse(parent.stdout)).toEqual({ palette: "night", active: palette });
        const unbound = await runCli(["peek", "-q", "active_palette"]);
        expect(unbound.exitCode).toBe(0);
        expect(unbound.stdout.trim()).toBe("undefined");
        expect(JSON.parse((await runCli(["peek"])).stdout)).toEqual(saved);
        expect(await Bun.file(configPath).text()).toBe(source);
    });

    test("external petal files supply names and use the petal-scoped active_palette macro", async () => {
        const petalsDir = join(home, ".config", "bloom", "petals");
        const ghostty = join(cwd, "ghostty.conf");
        await mkdir(petalsDir, { recursive: true });
        await Bun.write(join(petalsDir, "ghostty.json"), JSON.stringify({
            path: ghostty,
            format: "ghostty",
            mappings: [{ from: "active_palette", to: "theme" }],
        }));
        await Bun.write(ghostty, "theme = Old Theme\n");
        await Bun.write(configPath, JSON.stringify({
            theme: { palette: "catppuccin" },
            palettes: { catppuccin: { ghostty: "Catppuccin Mocha" } },
        }));

        const preview = await runCli(["peek", "-f"]);
        expect(preview.exitCode).toBe(0);
        expect(JSON.parse(preview.stdout)).toEqual([{
            name: "ghostty",
            path: ghostty,
            format: "ghostty",
            mappings: [{ from: "active_palette", to: "theme" }],
        }]);
        expect((await runCli(["peek", "-q", "theme.active.ghostty"])).stdout.trim()).toBe(
            JSON.stringify("Catppuccin Mocha"),
        );

        const applied = await runCli(["apply"]);
        expect(applied.exitCode).toBe(0);
        expect(await Bun.file(ghostty).text()).toBe("theme = Catppuccin Mocha\n");
    });

    test("resolves the petal-scoped active_palette macro in inline petals", async () => {
        const ghostty = join(cwd, "ghostty.conf");
        const zed = join(cwd, "zed.json");
        await Bun.write(ghostty, "theme = Old Theme\n");
        await Bun.write(zed, '{"theme":"Old Theme"}');
        await Bun.write(configPath, JSON.stringify({
            theme: { palette: "kanagawa", variant: "italic" },
            palettes: {
                kanagawa: {
                    ghostty: "Kanagawa Dragon",
                    zed: { regular: "Kanagawa Dragon", italic: "Kanagawa Dragon Italic" },
                },
            },
            petals: [
                {
                    name: "ghostty",
                    path: ghostty,
                    format: "ghostty",
                    mappings: [{ from: "active_palette", to: "theme" }],
                },
                {
                    name: "zed",
                    path: zed,
                    mappings: [{ from: "active_palette.${theme.variant}", to: "theme" }],
                },
            ],
        }));

        const result = await runCli(["apply"]);
        expect(result.exitCode).toBe(0);
        expect(await Bun.file(ghostty).text()).toBe("theme = Kanagawa Dragon\n");
        expect(await Bun.file(zed).json()).toEqual({ theme: "Kanagawa Dragon Italic" });
    });

    test("rejects duplicate petal names across config and the petals folder", async () => {
        const petalsDir = join(home, ".config", "bloom", "petals");
        const target = join(cwd, "settings.json");
        await mkdir(petalsDir, { recursive: true });
        await Bun.write(join(petalsDir, "zed.json"), JSON.stringify({
            path: target,
            mappings: [{ from: "font.face", to: "font" }],
        }));
        await Bun.write(target, "{}");
        await Bun.write(configPath, JSON.stringify({
            font: { face: "Mono" },
            petals: [{ name: "zed", path: target, mappings: [{ from: "font.face", to: "font" }] }],
        }));

        const result = await runCli(["apply"]);
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("Duplicate petal name 'zed'");
        expect(await Bun.file(target).text()).toBe("{}");
    });

    test("inline palettes resolve variants across two destinations and save only selections", async () => {
        const ghostty = join(cwd, "ghostty.conf");
        const zed = join(cwd, "zed.json");
        const ghosttyOriginal = "# Keep this comment.\ntheme = Old Theme\nunrelated = keep\n";
        const zedOriginal = '{\n  // Keep this comment.\n  "theme": "Old Theme",\n  "unrelated": true\n}\n';
        await Bun.write(ghostty, ghosttyOriginal);
        await Bun.write(zed, zedOriginal);

        const palettes = {
            catppuccin: {
                ghostty: "Catppuccin Mocha",
                zed: { regular: "Catppuccin Mocha", italic: "Catppuccin Mocha Italic" },
            },
            kanagawa: {
                ghostty: "Kanagawa Dragon",
                zed: { regular: "Kanagawa Dragon", italic: "Kanagawa Dragon Italic" },
            },
        };
        const source = {
            theme: { palette: "catppuccin", variant: "italic" },
            palettes,
            font: { face: "Example Mono", size: 13 },
            petals: [
                {
                    name: "ghostty",
                    path: ghostty,
                    format: "ghostty",
                    mappings: [{ from: "theme.active.ghostty", to: "theme" }],
                },
                {
                    name: "zed",
                    path: zed,
                    mappings: [{ from: "theme.active.zed.${theme.variant}", to: "theme" }],
                },
            ],
            custom: { keep: true },
        };
        const configSource = `// Keep this config comment.\n${JSON.stringify(source, null, 4)}\n`;
        await Bun.write(configPath, configSource);

        const listed = await runCli(["peek", "-t"]);
        expect(listed.exitCode).toBe(0);
        expect(JSON.parse(listed.stdout)).toEqual(palettes);

        for (let run = 0; run < 2; run++) {
            const queried = await runCli([
                "peek",
                "-q",
                "theme.active.zed.${theme.variant}",
                "-q",
                "theme.active.ghostty",
                "-q",
                "theme.active.zed.${theme.variant}",
            ]);
            expect(queried.exitCode).toBe(0);
            expect(queried.stdout).toBe(
                '"Catppuccin Mocha Italic"\n"Catppuccin Mocha"\n"Catppuccin Mocha Italic"\n',
            );
        }
        expect(await Bun.file(configPath).text()).toBe(configSource);

        expect((await runCli(["apply"])).exitCode).toBe(0);
        expect(await Bun.file(ghostty).text()).toBe(
            ghosttyOriginal.replace("Old Theme", "Catppuccin Mocha"),
        );
        expect(JSONC.parse(await Bun.file(zed).text())).toEqual({
            theme: "Catppuccin Mocha Italic",
            unrelated: true,
        });
        expect(await Bun.file(zed).text()).toContain("// Keep this comment.");
        expect(await Bun.file(configPath).text()).toBe(configSource);

        const applied = await runCli(["apply", "-t", "kanagawa", "-v", "regular"]);
        expect(applied.exitCode).toBe(0);
        expect(applied.stderr).toBe("");
        expect(await Bun.file(ghostty).text()).toBe(
            ghosttyOriginal.replace("Old Theme", "Kanagawa Dragon"),
        );
        expect(JSONC.parse(await Bun.file(zed).text())).toEqual({
            theme: "Kanagawa Dragon",
            unrelated: true,
        });
        expect(await Bun.file(zed).text()).toContain("// Keep this comment.");
        const updatedText = await Bun.file(configPath).text();
        expect(updatedText).toContain("// Keep this config comment.");
        const updated = JSONC.parse(updatedText) as Record<string, unknown>;
        expect(updated).toEqual({
            ...source,
            theme: { palette: "kanagawa", variant: "regular" },
        });
        expect(updated).not.toHaveProperty("theme.active");
        expect(updated.petals).toEqual(source.petals);
        expect(updated.palettes).toEqual(palettes);

        const zedAfterFirst = await Bun.file(zed).text();
        const ghosttyAfterFirst = await Bun.file(ghostty).text();
        expect((await runCli(["apply", "-t", "kanagawa", "-v", "regular"])).exitCode).toBe(0);
        expect(await Bun.file(configPath).text()).toBe(updatedText);
        expect(await Bun.file(zed).text()).toBe(zedAfterFirst);
        expect(await Bun.file(ghostty).text()).toBe(ghosttyAfterFirst);
        await expectNoWorkingCopies();
    });

    test("direct theme.palette mappings work without palette definitions or lookup", async () => {
        const path = join(cwd, "settings.json");
        await Bun.write(path, '{"palette":"old"}');
        const source = JSON.stringify({
            theme: { palette: "catppuccin_mocha" },
            petals: [{
                name: "app",
                path,
                mappings: [{ from: "theme.palette", to: "palette" }],
            }],
        });
        await Bun.write(configPath, source);

        const queried = await runCli(["peek", "-q", "theme.palette"]);
        expect(queried.exitCode).toBe(0);
        expect(JSON.parse(queried.stdout)).toBe("catppuccin_mocha");

        const applied = await runCli(["apply"]);
        expect(applied.exitCode).toBe(0);
        expect(await Bun.file(path).json()).toEqual({ palette: "catppuccin_mocha" });
        expect(await Bun.file(configPath).text()).toBe(source);
    });

    test("external-only palettes resolve and stay byte-for-byte unchanged across applies", async () => {
        const directory = join(home, ".config", "bloom", "palettes");
        await mkdir(directory, { recursive: true });
        const catppuccinText = '{\n'
            + '  // Keep this palette comment.\n'
            + '  "ghostty": "Catppuccin Mocha",\n'
            + '  "zed": {"regular": "Catppuccin Mocha", "italic": "Catppuccin Mocha Italic"},\n'
            + '}\n';
        const kanagawaText = '{"ghostty":"Kanagawa Dragon",'
            + '"zed":{"regular":"Kanagawa Dragon","italic":"Kanagawa Dragon Italic"}}\n';
        const catppuccinPath = join(directory, "catppuccin.json");
        const kanagawaPath = join(directory, "kanagawa.json");
        await Bun.write(catppuccinPath, catppuccinText);
        await Bun.write(kanagawaPath, kanagawaText);

        const ghostty = join(cwd, "ghostty.conf");
        const zed = join(cwd, "zed.json");
        await Bun.write(ghostty, "theme = Old Theme\n");
        await Bun.write(zed, '{"theme":"Old Theme","unrelated":true}\n');
        const source = {
            theme: { palette: "catppuccin", variant: "regular" },
            petals: [
                {
                    name: "ghostty",
                    path: ghostty,
                    format: "ghostty",
                    mappings: [{ from: "theme.active.ghostty", to: "theme" }],
                },
                {
                    name: "zed",
                    path: zed,
                    mappings: [{ from: "theme.active.zed.${theme.variant}", to: "theme" }],
                },
            ],
        };
        const configSource = `// Keep this main comment.\n${JSON.stringify(source, null, 4)}\n`;
        await Bun.write(configPath, configSource);

        const listed = await runCli(["peek", "-t"]);
        expect(listed.exitCode).toBe(0);
        expect(JSON.parse(listed.stdout)).toEqual({
            catppuccin: {
                ghostty: "Catppuccin Mocha",
                zed: { regular: "Catppuccin Mocha", italic: "Catppuccin Mocha Italic" },
            },
            kanagawa: {
                ghostty: "Kanagawa Dragon",
                zed: { regular: "Kanagawa Dragon", italic: "Kanagawa Dragon Italic" },
            },
        });

        const applied = await runCli(["apply", "-t", "kanagawa", "-v", "italic"]);
        expect(applied.exitCode).toBe(0);
        expect(applied.stderr).toBe("");
        expect(await Bun.file(ghostty).text()).toBe("theme = Kanagawa Dragon\n");
        expect(JSONC.parse(await Bun.file(zed).text())).toEqual({
            theme: "Kanagawa Dragon Italic",
            unrelated: true,
        });
        const configAfter = await Bun.file(configPath).text();
        expect(configAfter).toContain("// Keep this main comment.");
        const saved = JSONC.parse(configAfter);
        expect(saved).toEqual({
            ...source,
            theme: { palette: "kanagawa", variant: "italic" },
        });
        expect(saved).not.toHaveProperty("palettes");
        expect(saved).not.toHaveProperty("theme.active");
        expect(await Bun.file(catppuccinPath).text()).toBe(catppuccinText);
        expect(await Bun.file(kanagawaPath).text()).toBe(kanagawaText);
        expect((await readdir(directory)).sort()).toEqual(["catppuccin.json", "kanagawa.json"]);

        const ghosttyAfterFirst = await Bun.file(ghostty).text();
        const zedAfterFirst = await Bun.file(zed).text();
        expect((await runCli(["apply", "-t", "kanagawa", "-v", "italic"])).exitCode).toBe(0);
        expect(await Bun.file(configPath).text()).toBe(configAfter);
        expect(await Bun.file(ghostty).text()).toBe(ghosttyAfterFirst);
        expect(await Bun.file(zed).text()).toBe(zedAfterFirst);
        expect(await Bun.file(catppuccinPath).text()).toBe(catppuccinText);
        expect(await Bun.file(kanagawaPath).text()).toBe(kanagawaText);
        await expectNoWorkingCopies();
    });

    test("mixed sources combine and switching from inline to external saves only the selection", async () => {
        const directory = join(home, ".config", "bloom", "palettes");
        await mkdir(directory, { recursive: true });
        const externalText = '{\n'
            + '  // External Kanagawa.\n'
            + '  "ghostty": "Kanagawa Dragon",\n'
            + '  "zed": {"regular": "Kanagawa Dragon", "italic": "Kanagawa Dragon Italic"},\n'
            + '}\n';
        const externalPath = join(directory, "kanagawa.json");
        await Bun.write(externalPath, externalText);

        const ghostty = join(cwd, "ghostty.conf");
        const zed = join(cwd, "zed.json");
        await Bun.write(ghostty, "theme = Old Theme\n");
        await Bun.write(zed, '{"theme":"Old Theme"}\n');
        const inline = {
            catppuccin: {
                ghostty: "Catppuccin Mocha",
                zed: { regular: "Catppuccin Mocha", italic: "Catppuccin Mocha Italic" },
            },
        };
        const source = {
            theme: { palette: "catppuccin", variant: "regular" },
            palettes: inline,
            petals: [
                {
                    name: "ghostty",
                    path: ghostty,
                    format: "ghostty",
                    mappings: [{ from: "theme.active.ghostty", to: "theme" }],
                },
                {
                    name: "zed",
                    path: zed,
                    mappings: [{ from: "theme.active.zed.${theme.variant}", to: "theme" }],
                },
            ],
            unrelated: "keep",
        };
        const configSource = `// Keep this config comment.\n${JSON.stringify(source, null, 4)}\n`;
        await Bun.write(configPath, configSource);

        const listed = await runCli(["peek", "-t"]);
        expect(listed.exitCode).toBe(0);
        expect(JSON.parse(listed.stdout)).toEqual({
            catppuccin: inline.catppuccin,
            kanagawa: {
                ghostty: "Kanagawa Dragon",
                zed: { regular: "Kanagawa Dragon", italic: "Kanagawa Dragon Italic" },
            },
        });

        const applied = await runCli(["apply", "-t", "kanagawa", "-v", "italic"]);
        expect(applied.exitCode).toBe(0);
        expect(await Bun.file(ghostty).text()).toBe("theme = Kanagawa Dragon\n");
        expect(JSONC.parse(await Bun.file(zed).text())).toEqual({
            theme: "Kanagawa Dragon Italic",
        });
        const configAfter = await Bun.file(configPath).text();
        expect(configAfter).toContain("// Keep this config comment.");
        const saved = JSONC.parse(configAfter) as Record<string, unknown>;
        expect(saved).toEqual({
            ...source,
            theme: { palette: "kanagawa", variant: "italic" },
        });
        expect(saved).not.toHaveProperty("theme.active");
        expect(saved.palettes).toEqual(inline);
        expect(await Bun.file(externalPath).text()).toBe(externalText);

        const ghosttyAfterFirst = await Bun.file(ghostty).text();
        const zedAfterFirst = await Bun.file(zed).text();
        expect((await runCli(["apply", "-t", "kanagawa", "-v", "italic"])).exitCode).toBe(0);
        expect(await Bun.file(configPath).text()).toBe(configAfter);
        expect(await Bun.file(ghostty).text()).toBe(ghosttyAfterFirst);
        expect(await Bun.file(zed).text()).toBe(zedAfterFirst);
        expect(await Bun.file(externalPath).text()).toBe(externalText);
        await expectNoWorkingCopies();
    });

    test("rejects duplicate palette names across sources with both locations", async () => {
        const directory = join(home, ".config", "bloom", "palettes");
        await mkdir(directory, { recursive: true });
        const externalPath = join(directory, "catppuccin.json");
        await Bun.write(externalPath, '{"ghostty": "External Catppuccin"}');

        const app = join(cwd, "app.ghostty");
        const originalApp = "theme = original\n";
        await Bun.write(app, originalApp);
        const backup = join(root, tempName, "app", "previous.ghostty");
        await mkdir(dirname(backup), { recursive: true, mode: 0o700 });
        await Bun.write(backup, "previous backup");

        const source = JSON.stringify({
            theme: { palette: "catppuccin", variant: "regular" },
            palettes: {
                catppuccin: { ghostty: "Inline Catppuccin" },
                kanagawa: { ghostty: "Inline Kanagawa" },
            },
            petals: [{
                name: "app",
                path: app,
                format: "ghostty",
                mappings: [{ from: "theme.active.ghostty", to: "theme" }],
            }],
        });
        await Bun.write(configPath, source);

        for (const args of [["peek", "-t"], ["apply", "-t", "kanagawa", "-v", "regular"]]) {
            const result = await runCli(args);
            expect(result.exitCode).toBe(1);
            expect(result.stderr).toContain("Duplicate palette name 'catppuccin'");
            expect(result.stderr).toContain(configPath);
            expect(result.stderr).toContain("'palettes.catppuccin'");
            expect(result.stderr).toContain(externalPath);
        }
        expect(await Bun.file(app).text()).toBe(originalApp);
        expect(await Bun.file(backup).text()).toBe("previous backup");
        expect(await Bun.file(configPath).text()).toBe(source);
        expect(await Bun.file(externalPath).text()).toBe('{"ghostty": "External Catppuccin"}');
        await expectNoWorkingCopies();
    });

    test("reports broken palette files by path without blocking edit or changing state", async () => {
        const directory = join(home, ".config", "bloom", "palettes");
        await mkdir(directory, { recursive: true });
        const brokenPath = join(directory, "broken.json");
        const brokenSource = '{"ghostty": ';
        await Bun.write(brokenPath, brokenSource);

        const app = join(cwd, "app.ghostty");
        const originalApp = "theme = original\n";
        await Bun.write(app, originalApp);
        const backup = join(root, tempName, "app", "previous.ghostty");
        await mkdir(dirname(backup), { recursive: true, mode: 0o700 });
        await Bun.write(backup, "previous backup");

        const source = JSON.stringify({
            theme: { palette: "catppuccin", variant: "regular" },
            palettes: {
                catppuccin: { ghostty: "Inline Catppuccin" },
                kanagawa: { ghostty: "Inline Kanagawa" },
            },
            petals: [{
                name: "app",
                path: app,
                format: "ghostty",
                mappings: [{ from: "theme.active.ghostty", to: "theme" }],
            }],
        });
        await Bun.write(configPath, source);

        for (const args of [["peek", "-t"], ["apply", "-t", "kanagawa", "-v", "regular"]]) {
            const result = await runCli(args);
            expect(result.exitCode).toBe(1);
            expect(result.stderr).toContain(brokenPath);
            expect(result.stderr).toContain("Invalid palette file");
        }
        expect(await Bun.file(app).text()).toBe(originalApp);
        expect(await Bun.file(backup).text()).toBe("previous backup");
        expect(await Bun.file(configPath).text()).toBe(source);
        expect(await Bun.file(brokenPath).text()).toBe(brokenSource);

        const edited = await runCli(["edit"], { VISUAL: "echo" });
        expect(edited.exitCode).toBe(0);
        expect(edited.stdout.trim()).toBe(configPath);
        expect(await Bun.file(configPath).text()).toBe(source);
        expect(await Bun.file(brokenPath).text()).toBe(brokenSource);
        await expectNoWorkingCopies();
    });

    test("rejects missing active palette lookups without saving selection or touching apps", async () => {
        const app = join(cwd, "app.ghostty");
        const originalApp = "theme = original\n";
        await Bun.write(app, originalApp);
        const backup = join(root, tempName, "app", "previous.ghostty");
        await mkdir(dirname(backup), { recursive: true, mode: 0o700 });
        await Bun.write(backup, "previous backup");

        const source = JSON.stringify({
            theme: { palette: "", variant: "regular" },
            palettes: {
                catppuccin: { ghostty: "Catppuccin Mocha" },
            },
            petals: [{
                name: "app",
                path: app,
                format: "ghostty",
                mappings: [{ from: "theme.active.ghostty", to: "theme" }],
            }],
        });
        await Bun.write(configPath, source);

        const emptySelection = await runCli(["apply"]);
        expect(emptySelection.exitCode).toBe(1);
        expect(emptySelection.stderr).toContain("Bloom config path 'theme.active.ghostty' does not exist.");

        const missingSelection = await runCli(["apply", "-t", "missing", "-v", "italic"]);
        expect(missingSelection.exitCode).toBe(1);
        expect(missingSelection.stderr).toContain("Active palette 'missing' is not defined in 'palettes'");
        expect(missingSelection.stderr).toContain("Defined palettes: catppuccin");

        expect(await Bun.file(app).text()).toBe(originalApp);
        expect(await Bun.file(backup).text()).toBe("previous backup");
        expect(await Bun.file(configPath).text()).toBe(source);
        await expectNoWorkingCopies();
    });

    test("applies Fish and Borders petals twice without executing either script", async () => {
        const fish = join(home, ".config", "fish", "config.fish");
        const borders = join(home, ".config", "borders", "bordersrc");
        const petals = join(dirname(configPath), "petals");
        const palettes = join(dirname(configPath), "palettes");
        for (const dir of [dirname(fish), dirname(borders), petals, palettes]) {
            await mkdir(dir, { recursive: true });
        }
        const originalFish = '\uFEFF# 🌿 Theme\r\nset -g fish_color_command "b4befe"  # bloom:command\r\n'
            + "echo ran > fish-ran\nstarship init fish | source";
        const originalBorders = [
            "#!/bin/bash",
            "options=(",
            "    width=5",
            "    active_color=0xffb4befe # bloom:active_color",
            "    inactive_color=0x00000000 # Hide borders on inactive windows",
            ")",
            "echo ran > borders-ran",
            'borders "${options[@]}"',
            "",
        ].join("\n");
        await Bun.write(fish, originalFish);
        await Bun.write(borders, originalBorders);
        await chmod(borders, 0o755);
        await Bun.write(configPath, JSON.stringify({ theme: { palette: "catppuccin" } }));
        await Bun.write(join(palettes, "tokyo-night.json"), JSON.stringify({
            fish: { command: "7aa2f7" },
            borders: { color: "0xff7aa2f7" },
        }));
        await Bun.write(join(petals, "fish.json"), JSON.stringify({
            path: "~/.config/fish/config.fish",
            format: "shell",
            mappings: [{ from: "active_palette.command", to: "command" }],
        }));
        await Bun.write(join(petals, "borders.json"), JSON.stringify({
            path: "~/.config/borders/bordersrc",
            format: "shell",
            mappings: [{ from: "active_palette.color", to: "active_color" }],
        }));

        const updatedFish = originalFish.replace("b4befe", "7aa2f7");
        const updatedBorders = originalBorders.replace("0xffb4befe", "0xff7aa2f7");
        const fishBackup = join(root, tempName, "fish", "previous.fish");
        const bordersBackup = join(root, tempName, "borders", "previous.shell");
        const encoder = new TextEncoder();
        for (const first of [true, false]) {
            const args = first ? ["apply", "-t", "tokyo-night"] : ["apply"];
            const result = await runCli(args, { PATH: cwd });
            expect(result.exitCode).toBe(0);
            expect((await Bun.file(configPath).json()).theme.palette).toBe("tokyo-night");
            expect(await Bun.file(fish).bytes()).toEqual(encoder.encode(updatedFish));
            expect(await Bun.file(borders).text()).toBe(updatedBorders);
            expect((await stat(borders)).mode & 0o777).toBe(0o755);
            expect(await Bun.file(fishBackup).bytes()).toEqual(encoder.encode(first ? originalFish : updatedFish));
            expect(await Bun.file(bordersBackup).text()).toBe(first ? originalBorders : updatedBorders);
            expect(await readdir(cwd)).toEqual([]);
            await expectNoWorkingCopies();
        }
    });

    test("stages shell edits through a symlink with a separate snapshot per petal", async () => {
        const path = join(cwd, "config.fish");
        const link = join(cwd, "linked.fish");
        const original = "set -g SIZE 12 # bloom:size\nset -g BOLD false # bloom:bold\n";
        await Bun.write(path, original);
        await symlink(path, link);
        await Bun.write(configPath, JSON.stringify({
            font: { size: 14, bold: true },
            petals: [
                { name: "size", path: link, format: "shell", mappings: [{ from: "font.size", to: "size" }] },
                { name: "bold", path, format: "shell", mappings: [{ from: "font.bold", to: "bold" }] },
            ],
        }));

        const result = await runCli(["apply"]);
        const intermediate = original.replace("12", "14");
        expect(result.exitCode).toBe(0);
        expect(await readlink(link)).toBe(path);
        expect(await Bun.file(path).text()).toBe(intermediate.replace("false", "true"));
        expect(await Bun.file(join(root, tempName, "size", "previous.fish")).text()).toBe(original);
        expect(await Bun.file(join(root, tempName, "bold", "previous.fish")).text()).toBe(intermediate);
        await expectNoWorkingCopies();
    });

    test.each([
        ["COLOR=red", "blue", "Unknown shell annotation 'color'"],
        ["set -ge COLOR old # bloom:color", "blue", "Unsupported shell annotation 'color'"],
        ["# disabled\rCOLOR=old # bloom:color\n", "blue", "Shell annotation 'color' follows a lone carriage return"],
        ["A=red # bloom:color\nB=blue # bloom:color", "blue", "Duplicate shell annotation 'color'"],
        ['COLOR="$OTHER" # bloom:color', "blue", "Unsupported shell value for 'color'"],
        ["COLOR=red # bloom:color", "$(cmd)", "Unsupported shell value for 'color'"],
        [new Uint8Array([0xff]), "blue", "Shell configuration must contain valid UTF-8."],
    ] as const)("keeps all files, backups and selections when shell staging fails (case %#)", async (input, color, error) => {
        const first = join(cwd, "app.ghostty");
        const second = join(cwd, "bordersrc");
        const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
        await Bun.write(first, "theme = old\n");
        await Bun.write(second, bytes);
        const backups = [
            join(root, tempName, "app", "previous.ghostty"),
            join(root, tempName, "borders", "previous.shell"),
        ];
        for (const backup of backups) {
            await mkdir(dirname(backup), { recursive: true, mode: 0o700 });
            await Bun.write(backup, "prior backup");
        }
        const config = JSON.stringify({
            theme: { palette: "old" },
            palettes: { next: { borders: { color } } },
            petals: [
                { name: "app", path: first, format: "ghostty", mappings: [{ from: "theme.palette", to: "theme" }] },
                { name: "borders", path: second, format: "shell", mappings: [{ from: "active_palette.color", to: "color" }] },
            ],
        });
        await Bun.write(configPath, config);

        const result = await runCli(["apply", "-t", "next"]);
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain(error);
        expect(await Bun.file(first).text()).toBe("theme = old\n");
        expect(await Bun.file(second).bytes()).toEqual(bytes);
        expect(await Bun.file(configPath).text()).toBe(config);
        for (const backup of backups) expect(await Bun.file(backup).text()).toBe("prior backup");
        await expectNoWorkingCopies();
    });

    test("leaves files, prior backups and selection unchanged when staging fails", async () => {
        const first = join(cwd, "first.ghostty");
        const second = join(cwd, "second.json");
        const firstOriginal = "theme = original\n";
        const secondOriginal = "{ invalid json\n";
        await Bun.write(first, firstOriginal);
        await Bun.write(second, secondOriginal);
        const backup = join(root, tempName, "first", "previous.ghostty");
        await mkdir(dirname(backup), { recursive: true, mode: 0o700 });
        await Bun.write(backup, "previous backup");

        const source = JSON.stringify({
            theme: { palette: "catppuccin", variant: "regular" },
            palettes: {
                catppuccin: {
                    ghostty: "Catppuccin Mocha",
                    zed: { regular: "Catppuccin Mocha" },
                },
                kanagawa: {
                    ghostty: "Kanagawa Dragon",
                    zed: { regular: "Kanagawa Dragon" },
                },
            },
            petals: [
                {
                    name: "first",
                    path: first,
                    format: "ghostty",
                    mappings: [{ from: "theme.active.ghostty", to: "theme" }],
                },
                {
                    name: "second",
                    path: second,
                    mappings: [{ from: "theme.active.zed.regular", to: "theme" }],
                },
            ],
        });
        await Bun.write(configPath, source);

        const result = await runCli(["apply", "-t", "kanagawa", "-v", "regular"]);
        expect(result.exitCode).toBe(1);
        expect(result.stderr).not.toBe("");
        expect(await Bun.file(first).text()).toBe(firstOriginal);
        expect(await Bun.file(second).text()).toBe(secondOriginal);
        expect(await Bun.file(backup).text()).toBe("previous backup");
        expect(await Bun.file(configPath).text()).toBe(source);
        await expectNoWorkingCopies();
    });

    test.each([
        ["second.json", undefined, '{"theme":"original"}\n', "previous.json"],
        ["config.fish", "shell", 'set -g THEME "original" # bloom:theme\n', "previous.fish"],
    ])("keeps recovery backups when writing %s fails", async (file, format, secondOriginal, backup) => {
        if (process.getuid?.() === 0) return;
        const first = join(cwd, "first.ghostty");
        const second = join(cwd, file);
        const firstOriginal = "theme = original\n";
        await Bun.write(first, firstOriginal);
        await Bun.write(second, secondOriginal);
        const source = JSON.stringify({
            theme: { palette: "catppuccin", variant: "regular" },
            palettes: {
                catppuccin: { ghostty: "Catppuccin Mocha" },
                kanagawa: { ghostty: "Kanagawa Dragon" },
            },
            seeds: { selected_theme: "theme.active.ghostty" },
            petals: [
                {
                    name: "first",
                    path: first,
                    format: "ghostty",
                    mappings: [{ from: "selected_theme", to: "theme" }],
                },
                {
                    name: "second",
                    path: second,
                    format,
                    mappings: [{ from: "selected_theme", to: "theme" }],
                },
            ],
        });
        await Bun.write(configPath, source);
        await chmod(second, 0o444);

        try {
            const result = await runCli(["apply", "-t", "kanagawa", "-v", "regular"]);
            expect(result.exitCode).toBe(1);
            expect(result.stderr).not.toBe("");
            expect(await Bun.file(first).text()).toBe("theme = Kanagawa Dragon\n");
            expect(await Bun.file(second).text()).toBe(secondOriginal);
            expect(await Bun.file(configPath).text()).toBe(source);
            expect(await Bun.file(join(root, tempName, "first", "previous.ghostty")).text())
                .toBe(firstOriginal);
            expect(await Bun.file(join(root, tempName, "second", backup)).text())
                .toBe(secondOriginal);
            await expectNoWorkingCopies();
        } finally {
            await chmod(second, 0o600);
        }
    });

    test("shows the same plain menu for bare bloom and help when piped", async () => {
        const result = await runCli([]);

        expect(result.exitCode).toBe(0);
        expect(result.stdout).toContain("bloom <command> [options]");
        for (const command of ["edit", "peek", "apply"]) {
            expect(result.stdout).toContain(`bloom ${command}`);
        }
        expect(result.stdout).toContain("bloom peek font.face");
        expect(result.stdout).toContain("bloom peek --defaults");
        expect(result.stdout).toContain("bloom peek --seeds");
        expect(result.stdout).toContain("bloom peek --petal zed active_palette");
        expect(result.stdout).not.toContain("\x1b[");
        expect(result.stdout).not.toContain("█");
        expect(await runCli(["--help"])).toEqual(result);
        expect(await runCli(["-h"])).toEqual(result);
        expect(await Bun.file(configPath).exists()).toBe(false);
        expect(result.stderr).toBe("");
    });

    test("keeps command help separate from the main menu", async () => {
        const result = await runCli(["peek", "--help"]);
        expect(result.exitCode).toBe(0);
        expect(result.stdout).toContain("-f, --flower");
        expect(result.stdout).not.toContain("--petals");
        expect(result.stdout).toContain("peek [paths..]");
        expect(result.stdout).toContain("--query");
        expect(result.stdout).toContain("deprecated");
        expect(result.stdout).toContain("--defaults");
        expect(result.stdout).toContain("--seeds");
        expect(result.stdout).toContain("-p, --petal ");
        expect(result.stdout).toContain("-o, --omit");
        expect(result.stdout).not.toContain("bloom edit");
        expect(await Bun.file(configPath).exists()).toBe(false);
    });

    test("rejects a misspelled option without launching the editor", async () => {
        const result = await runCli(["--peke"], { VISUAL: "echo" });

        expect(result.exitCode).not.toBe(0);
        expect(result.stderr).toContain("Unknown argument: peke");
        expect(result.stdout.trim()).toBe("");
    });

    test("explains how to configure a missing editor", async () => {
        const result = await runCli(["edit"]);

        expect(result.exitCode).not.toBe(0);
        expect(result.stderr).toContain("Set VISUAL or EDITOR");
    });

    test("reports an unsuccessful editor exit", async () => {
        const result = await runCli(["edit"], { VISUAL: "false" });

        expect(result.exitCode).not.toBe(0);
        expect(result.stderr).toContain("exited with code 1");
    });
});

describe("Config-defined seeds", () => {
    test("queries global sources and applies typed inline and external seeds after overrides", async () => {
        const zed = join(home, "settings.json");
        const ghostty = join(home, "config");
        const external = join(dirname(configPath), "petals", "ghostty.json");
        await mkdir(dirname(external));
        const originalZed = '{\r\n  // Preserve this comment.\r\n  "other": 5\r\n}\r\n';
        const originalGhostty = "# Keep me\nfont-family = Original\n";
        await Bun.write(zed, originalZed);
        await Bun.write(ghostty, originalGhostty);
        const data = {
            font: { face: "Old" },
            fonts: {
                Old: { zed: { features: { liga: false } } },
                Lilex: { zed: { features: { liga: true, calt: true } }, ghostty: { features: "liga,calt" } },
            },
            seeds: { selected_font: "fonts.${font.face}", active_font: "fonts.${font.face}.${petal.name}" },
            petals: [
                { name: "", path: "", mappings: [], seeds: {} },
                {
                    name: "zed", path: zed, seeds: { features: "fonts.${font.face}.zed.features" },
                    mappings: [{ from: "features", to: "buffer_font_features" }],
                },
            ],
        };
        const source = "// User definitions\n" + JSON.stringify(data, null, 2) + "\n";
        const petal = JSON.stringify({
            path: ghostty, format: "ghostty", seeds: { family: "font.face" },
            mappings: [{ from: "family", to: "font-family" }, { from: "active_font.features", to: "font-feature" }],
        });
        await Bun.write(configPath, source);
        await Bun.write(external, petal);
        expect(JSON.parse((await runCli(["peek"])).stdout)).toEqual(data);
        const query = await runCli(["peek", "-q", "selected_font.zed.features"]);
        expect(JSON.parse(query.stdout)).toEqual({ liga: false });
        const inactive = await runCli(["peek", "-q", "family", "-q", "features", "-q", "active_font"]);
        expect(inactive.stdout.trim()).toBe("undefined\nundefined\nundefined");

        const result = await runCli(["apply", "-f", "Lilex"]);
        expect(result.stderr).toBe("");
        expect(result.exitCode).toBe(0);
        const edited = await Bun.file(zed).text();
        expect(edited).toContain("// Preserve this comment.");
        expect(JSONC.parse(edited)).toEqual({ other: 5, buffer_font_features: { liga: true, calt: true } });
        const terminal = await Bun.file(ghostty).text();
        expect(terminal).toContain("# Keep me");
        expect(terminal).toContain("font-family = Lilex");
        expect(terminal).toContain("font-feature = liga,calt");
        expect(await Bun.file(join(root, tempName, "zed", "previous.json")).text()).toBe(originalZed);
        expect(await Bun.file(join(root, tempName, "ghostty", "previous.ghostty")).text()).toBe(originalGhostty);
        expect(await Bun.file(configPath).text()).toBe(source.replace('"face": "Old"', '"face": "Lilex"'));
        expect(await Bun.file(external).text()).toBe(petal);
        await expectNoWorkingCopies();
    });

    test("keeps raw peek available when a seed declaration is invalid", async () => {
        const data = { seeds: { invalid: "data..value" }, petals: [] };
        await Bun.write(configPath, JSON.stringify(data));
        expect(JSON.parse((await runCli(["peek"])).stdout)).toEqual(data);
        const result = await runCli(["peek", "-q", "petals"]);
        expect(result.exitCode).not.toBe(0);
        expect(result.stderr).toContain(`Invalid seed 'invalid' in '${configPath}'`);
        expect(result.stdout).toBe("");
        await expectNoWorkingCopies();
    });

    test("rejects unsafe keys in external seed maps with the original filename", async () => {
        const file = join(dirname(configPath), "petals", "app.json");
        await mkdir(dirname(file));
        await Bun.write(configPath, '{"petals":[]}');
        await Bun.write(file, JSON.stringify({
            path: "~/settings.json", seeds: { ["__proto__"]: "font.face" },
            mappings: [{ from: "font.face", to: "label" }],
        }));
        const result = await runCli(["peek", "-q", "petals"]);
        expect(result.exitCode).not.toBe(0);
        expect(result.stderr).toContain(`Invalid seed '__proto__' in '${file}'`);
        await expectNoWorkingCopies();
    });

    test("reports the final petal's missing seed child before staging or saving an override", async () => {
        const first = join(home, "first.json");
        const last = join(home, "last.json");
        const external = join(dirname(configPath), "petals", "last.json");
        const source = JSON.stringify({
            font: { face: "Old" }, seeds: { family: "font.face" },
            petals: [{ name: "first", path: first, mappings: [{ from: "family", to: "label" }] }],
        });
        await mkdir(dirname(external));
        await Bun.write(external, JSON.stringify({
            path: last, seeds: { profile: "font" }, mappings: [{ from: "profile.size", to: "size" }],
        }));
        const files = new Map([
            [configPath, source], [first, '{"label":"first"}\r\n'], [last, '{"size":3}\n'],
            [join(root, tempName, "first", "previous.json"), "first backup\n"],
            [join(root, tempName, "last", "previous.json"), "last backup\r\n"],
        ]);
        for (const name of ["first", "last"]) {
            await mkdir(join(root, tempName, name), { recursive: true, mode: 0o700 });
        }
        for (const [file, bytes] of files) await Bun.write(file, bytes);

        const result = await runCli(["apply", "-f", "Lilex"]);
        expect(result.exitCode).not.toBe(0);
        expect(result.stderr).toContain("Petal 'last', target 'size'");
        expect(result.stderr).toContain(`Seed 'profile' from '${external}' using 'font'`);
        expect(result.stderr).toContain("Bloom config path 'profile.size' does not exist.");
        for (const [file, bytes] of files) expect(await Bun.file(file).text()).toBe(bytes);
        await expectNoWorkingCopies();
    });
});

describe("Peek paths and seed listings", () => {
    test("lists only bundled templates without a selected palette or petal", async () => {
        const source = JSON.stringify({ seeds: { family: "font.face" }, petals: [] });
        await Bun.write(configPath, source);

        const result = await runCli(["peek", "--defaults"]);
        expect(result.exitCode).toBe(0);
        expect(JSON.parse(result.stdout)).toEqual({
            computed: { "theme.active": "palettes.${theme.palette}" },
            seeds: { active_palette: "theme.active.${petal.name}" },
        });
        expect(result.stderr).toBe("");
        expect(await Bun.file(configPath).text()).toBe(source);
        await expectNoWorkingCopies();
    });

    test("prints defaults before scoped user templates and resolved values regardless of flag order", async () => {
        const global = { family: "font.face" };
        const zed = { name: "zed", seeds: { family: "font.editor" } };
        const other = { name: "other", seeds: { family: "font.other" } };
        const source = JSON.stringify({
            theme: { palette: "night" },
            palettes: { night: { zed: "Midnight" } },
            font: { face: "Lilex", editor: "Mono" },
            seeds: global,
            petals: [zed, other],
        });
        await Bun.write(configPath, source);

        const scoped = await runCli(["peek", "--defaults", "-p", "zed"]);
        expect(scoped.exitCode).toBe(0);
        expect(JSON.parse(scoped.stdout)).toEqual(defaults);

        const result = await runCli(["peek", "-p", "zed", "--seeds", "--defaults", "active_palette", "family"]);
        const outputs = [defaults, { global, petals: [zed] }, "Midnight", "Mono"];
        expect(result.exitCode).toBe(0);
        expect(result.stdout).toBe(outputs.map(value => JSON.stringify(value, null, 2)).join("\n") + "\n");
        expect(result.stderr).toBe("");
        expect(await Bun.file(configPath).text()).toBe(source);
        await expectNoWorkingCopies();
    });

    test("withholds defaults and earlier results when a later query fails", async () => {
        await Bun.write(configPath, '{"theme":{"palette":"missing"},"petals":[]}');
        const result = await runCli(["peek", "--defaults", "theme.palette", "theme.active"]);
        expect(result.exitCode).toBe(1);
        expect(result.stdout).toBe("");
        expect(result.stderr).toContain("Active palette 'missing' is not defined");
        await expectNoWorkingCopies();
    });

    test("reads positional paths in order, preserving literal keys, indexes and repeated values", async () => {
        await Bun.write(configPath, JSON.stringify({
            font: { face: "Lilex" }, fonts: { Lilex: ["Mono", "Sans"] }, "001": false, missing: null,
        }));
        const result = await runCli(["peek", "font.face", "fonts.${font.face}[1]", "001", "missing", "font.face"]);

        expect(result.exitCode).toBe(0);
        expect(result.stdout).toBe('"Lilex"\n"Sans"\nfalse\nnull\n"Lilex"\n');
        expect(result.stderr).toBe("");
        await expectNoWorkingCopies();
    });

    test("prints seed listings, collections, legacy queries and positional paths in that order", async () => {
        await Bun.write(configPath, '{"petals":[],"enabled":false,"count":0,"label":"name"}');
        const result = await runCli(["peek", "label", "-q", "enabled", "-t", "--query", "count", "-f", "-s", "count"]);

        expect(result.exitCode).toBe(0);
        const listing = JSON.stringify({ global: {}, petals: [] }, null, 2);
        expect(result.stdout).toBe(listing + '\n[]\n{}\nfalse\n0\n"name"\n0\n');
        expect(result.stderr).toBe("");
        await expectNoWorkingCopies();
    });

    test("requires a name for -p and rejects the retired --petals flag", async () => {
        for (const flag of ["-p", "--petals"]) {
            const result = await runCli(["peek", flag]);
            expect(result.exitCode).not.toBe(0);
            expect(result.stdout.trim()).toBe("");
            expect(result.stderr).toContain(flag === "-p" ? "Not enough arguments" : "Unknown argument");
        }
        expect(await Bun.file(configPath).exists()).toBe(false);
    });

    test.each(["--petal", "-p"])("prints one complete inline or external petal with %s", async flag => {
        const zed = {
            name: "zed", path: "~/.config/zed/settings.json", format: "json",
            seeds: { features: "fonts.${font.face}.zed.features" },
            mappings: [{ from: "features", to: "buffer_font_features" }],
        };
        const terminal = {
            path: "~/.config/ghostty/config", format: "ghostty",
            mappings: [{ from: "active_palette", to: "theme" }],
        };
        const external = join(dirname(configPath), "petals", "terminal.v2.json");
        await mkdir(dirname(external));
        await Bun.write(external, JSON.stringify(terminal));
        await Bun.write(configPath, JSON.stringify({
            seeds: { family: "font.face" },
            petals: [{ name: "", path: "", mappings: [] }, zed],
        }));

        const inline = await runCli(["peek", flag, "zed"]);
        expect(inline.exitCode).toBe(0);
        expect(JSON.parse(inline.stdout)).toEqual(zed);
        const file = await runCli(["peek", flag, "terminal.v2"]);
        expect(file.exitCode).toBe(0);
        expect(JSON.parse(file.stdout)).toEqual({ ...terminal, name: "terminal.v2" });
        await expectNoWorkingCopies();
    });

    test("lists unexpanded user templates across inline and external scopes without opening destinations", async () => {
        const global = { family: "font.face", active_font: "fonts.${font.face}.${petal.name}" };
        const zed = { name: "zed", seeds: { family: "font.editor" } };
        const terminal = { name: "app.v2", seeds: { features: "fonts.${font.face}.${petal.name}.features" } };
        const mappings = [{ from: "family", to: "label" }];
        const source = JSON.stringify({
            seeds: global,
            petals: [
                { name: "", path: "", mappings: [] },
                { ...zed, path: "~/zed.json", mappings },
                { name: "other", path: "~/other.json", mappings },
            ],
        });
        const file = join(dirname(configPath), "petals", "app.v2.json");
        const external = JSON.stringify({ seeds: terminal.seeds, path: "~/terminal.json", mappings });
        await mkdir(dirname(file));
        await Bun.write(file, external);
        await Bun.write(configPath, source);

        const all = await runCli(["peek", "--seeds"]);
        expect(all.exitCode).toBe(0);
        expect(JSON.parse(all.stdout)).toEqual({ global, petals: [zed, terminal] });
        const filtered = await runCli(["peek", "-p", "app.v2", "-s"]);
        expect(JSON.parse(filtered.stdout)).toEqual({ global, petals: [terminal] });
        const inline = await runCli(["peek", "-s", "--petal", "zed"]);
        expect(JSON.parse(inline.stdout)).toEqual({ global, petals: [zed] });
        const other = await runCli(["peek", "--seeds", "--petal", "other"]);
        expect(JSON.parse(other.stdout)).toEqual({ global, petals: [] });
        expect(await Bun.file(configPath).text()).toBe(source);
        expect(await Bun.file(file).text()).toBe(external);
        expect(await Bun.file(join(home, "zed.json")).exists()).toBe(false);
        await expectNoWorkingCopies();
    });

    test("previews overrides, contextual and bundled seeds using the original combined petal index", async () => {
        const mappings = [{ from: "family", to: "label" }];
        await Bun.write(configPath, JSON.stringify({
            theme: { palette: "night" },
            palettes: { night: { zed: "Editor", "app.v2": "Terminal" } },
            font: { face: "Lilex", editor: "JetBrains Mono" },
            apps: { zed: { features: [true] }, "app.v2": { features: ["liga"] } },
            seeds: { family: "font.face", profile: "apps.${petal.name}" },
            petals: [
                { name: "", path: "", mappings: [] },
                { name: "zed", path: "~/zed.json", seeds: { family: "font.editor" }, mappings },
            ],
        }));
        const external = join(dirname(configPath), "petals", "app.v2.json");
        await mkdir(dirname(external));
        await Bun.write(external, JSON.stringify({
            path: "~/app.json", seeds: { local: "apps.${petal.name}.features[0]" }, mappings,
        }));

        const global = await runCli(["peek", "family", "profile", "active_palette", "local"]);
        expect(global.stdout).toBe('"Lilex"\nundefined\nundefined\nundefined\n');
        const editor = await runCli(["peek", "-p", "zed", "family", "profile.features[0]", "active_palette", "local"]);
        expect(editor.stdout).toBe('"JetBrains Mono"\ntrue\n"Editor"\nundefined\n');
        const terminal = await runCli(["peek", "-q", "local", "family", "profile.missing", "active_palette", "--petal", "app.v2"]);
        expect(terminal.stdout).toBe('"liga"\n"Lilex"\nundefined\n"Terminal"\n');
        await expectNoWorkingCopies();
    });

    test.each<[string[], string]>([
        [["--petal", "missing", "font"], "Unknown petal 'missing'"],
        [["--defaults", "--petal", "missing"], "Unknown petal 'missing'"],
        [["--petal", "zed", "font"], "Petal 'zed' is ambiguous"],
        [["--seeds", "--petal", "zed"], "Petal 'zed' is ambiguous"],
        [["--petal", "zed"], "Petal 'zed' is ambiguous"],
        [["--petal", "missing"], "Unknown petal 'missing'"],
        [["--petal", "zed", "--petal", "other", "font"], "Pass --petal only once"],
        [["--petal", "  ", "font"], "petal name must be nonblank"],
    ])("rejects invalid context %j without printing a partial result", async (args, reason) => {
        await Bun.write(configPath, '{"font":1,"petals":[{"name":"zed"},{"name":"zed"}]}');
        const result = await runCli(["peek", ...args]);
        expect(result.exitCode).toBe(1);
        expect(result.stdout).toBe("");
        expect(result.stderr).toContain(reason);
        await expectNoWorkingCopies();
    });

    test("withholds the listing and earlier values when the final contextual query fails", async () => {
        await Bun.write(configPath, JSON.stringify({
            font: { face: "Lilex" }, petals: [{ name: "zed", seeds: { bad: "fonts.${missing}" } }],
        }));
        const result = await runCli(["peek", "--seeds", "--petal", "zed", "font.face", "bad"]);
        expect(result.exitCode).toBe(1);
        expect(result.stdout).toBe("");
        expect(result.stderr).toContain("Seed 'bad'");
        expect(result.stderr).toContain("Missing reference 'missing'");
        await expectNoWorkingCopies();
    });

    test("bare peek and standalone defaults skip broken external definitions that block user seed listings", async () => {
        const file = join(dirname(configPath), "petals", "bad.json");
        await mkdir(dirname(file));
        await Bun.write(file, "{");
        const data = { seeds: { family: "font.face" }, petals: [] };
        await Bun.write(configPath, JSON.stringify(data));
        const raw = await runCli(["peek"]);
        expect(raw.exitCode).toBe(0);
        expect(JSON.parse(raw.stdout)).toEqual(data);
        const bundled = await runCli(["peek", "--defaults"]);
        expect(bundled.exitCode).toBe(0);
        expect(JSON.parse(bundled.stdout)).toEqual(defaults);
        const listing = await runCli(["peek", "--seeds"]);
        expect(listing.exitCode).toBe(1);
        expect(listing.stderr).toContain(file);
        expect(listing.stdout).toBe("");
        await expectNoWorkingCopies();
    });
});

describe("Omitting petal fields", () => {
    const mappings = [{ from: "family", to: "label" }];
    const seeds = { family: "font.face" };
    const zed = { name: "zed", path: "~/settings.json", format: "json", seeds, mappings };
    const external = { path: "~/config", format: "ghostty", mappings };

    beforeEach(async () => {
        const directory = join(dirname(configPath), "petals");
        await mkdir(directory);
        await Bun.write(join(directory, "ghostty.json"), JSON.stringify(external));
        await Bun.write(configPath, JSON.stringify({ font: { face: "Lilex" }, petals: [zed] }));
    });

    test("hides repeated fields on a single petal and ignores absent fields", async () => {
        const inline = await runCli(["peek", "-p", "zed", "--omit", "mappings", "-o", "seeds"]);
        expect(inline.exitCode).toBe(0);
        expect(JSON.parse(inline.stdout)).toEqual({ name: zed.name, path: zed.path, format: zed.format });
        const file = await runCli(["peek", "-o", "seeds", "--petal", "ghostty", "-o", "path"]);
        expect(file.exitCode).toBe(0);
        expect(JSON.parse(file.stdout)).toEqual({ name: "ghostty", format: "ghostty", mappings });
        expect(await Bun.file(configPath).text()).toBe(JSON.stringify({ font: { face: "Lilex" }, petals: [zed] }));
        expect(await Bun.file(join(dirname(configPath), "petals", "ghostty.json")).text()).toBe(JSON.stringify(external));
        await expectNoWorkingCopies();
    });

    test("filters only the petal list when the command also lists seeds and queries the same data", async () => {
        const result = await runCli(["peek", "--seeds", "--flower", "-o", "mappings", "--omit", "seeds", "petals", "font.face"]);
        const listing = { global: {}, petals: [{ name: "zed", seeds }] };
        const summary = [
            { name: "zed", path: zed.path, format: zed.format },
            { path: external.path, format: external.format, name: "ghostty" },
        ];
        const complete = [zed, { ...external, name: "ghostty" }];
        const outputs = [listing, summary, complete, "Lilex"].map(value => JSON.stringify(value, null, 2));
        expect(result.exitCode).toBe(0);
        expect(result.stdout).toBe(outputs.join("\n") + "\n");
        expect(result.stderr).toBe("");
        await expectNoWorkingCopies();
    });

    test.each<[string[]]>([
        [[]],
        [["--defaults"]],
        [["--petal", "zed", "--defaults"]],
        [["--seeds"]],
        [["--petal", "zed", "family"]],
        [["--petal", "zed", "--seeds"]],
        [["petals"]],
    ])("rejects --omit without a displayed petal definition %j", async args => {
        const result = await runCli(["peek", ...args, "--omit", "mappings"]);
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("Use --omit when displaying a petal");
        expect(result.stdout).toBe("");
        await expectNoWorkingCopies();
    });

    test("rejects a missing field argument", async () => {
        const result = await runCli(["peek", "-f", "--omit"]);
        expect(result.exitCode).not.toBe(0);
        expect(result.stderr).toContain("Not enough arguments following: omit");
        expect(result.stdout.trim()).toBe("");
    });
});

describe("Seed fallback workflows", () => {
    const definition = {
        path: "font.${petal.name}.features.${font.face}",
        fallback: "font.${petal.name}.features.default",
    };
    const lilex = { liga: true, calt: true, cv01: true, cv02: true };

    /**
     * Sets up an inline Zed petal and an external Ghostty petal that share a
     * font selection. Only Lilex has an explicit entry in either feature table.
     *
     * @param local Optional per-petal overrides of the global feature declaration.
     * @returns The main config's original text and paths for byte comparisons.
     */
    async function setupFontFallbacks(local: { zed?: typeof definition; ghostty?: typeof definition } = {}) {
        const zed = join(home, "settings.json");
        const ghostty = join(home, "config");
        const externalPetal = join(dirname(configPath), "petals", "ghostty.json");
        const zedBackup = join(root, tempName, "zed", "previous.json");
        const ghosttyBackup = join(root, tempName, "ghostty", "previous.ghostty");
        const config = {
            font: {
                face: "Lilex",
                zed: { features: { default: { calt: true }, Lilex: lilex } },
                ghostty: { features: { default: "calt", Lilex: "liga,calt,cv01,cv02" } },
            },
            seeds: { font_features: definition },
            petals: [{
                name: "zed", path: "~/settings.json",
                seeds: local.zed && { font_features: local.zed },
                mappings: [
                    { from: "font.face", to: "buffer_font_family" },
                    { from: "font_features", to: "buffer_font_features" },
                ],
            }],
        };
        const source = "// Keep the fallback templates\r\n" + JSON.stringify(config, null, 2).replaceAll("\n", "\r\n") + "\r\n";
        await Bun.write(configPath, source);
        await mkdir(dirname(externalPetal));
        await Bun.write(externalPetal, JSON.stringify({
            path: "~/config", format: "ghostty",
            seeds: local.ghostty && { font_features: local.ghostty },
            mappings: [
                { from: "font.face", to: "font-family" },
                { from: "font_features", to: "font-feature" },
            ],
        }, null, 4));
        await Bun.write(zed, '{\r\n  // Keep this comment\r\n  "tab_size": 2\r\n}\r\n');
        await Bun.write(ghostty, "# Terminal\nwindow-padding-x = 8\nfont-feature = old\n");
        return { zed, ghostty, externalPetal, zedBackup, ghosttyBackup, source };
    }

    test("lists both templates without reading a missing selector or printing partial query results", async () => {
        const local = { path: "profiles.${missing}", fallback: "font.ghostty.features.default" };
        const { zed, ghostty, externalPetal } = await setupFontFallbacks({ ghostty: local });
        const files = await captureFiles([configPath, externalPetal, zed, ghostty]);
        const listing = await runCli(["peek", "--seeds"]);
        expect(listing.exitCode).toBe(0);
        expect(JSON.parse(listing.stdout)).toEqual({
            global: { font_features: definition },
            petals: [{ name: "ghostty", seeds: { font_features: local } }],
        });

        const failed = await runCli(["peek", "--seeds", "-p", "ghostty", "font.face", "font_features"]);
        expect(failed.exitCode).toBe(1);
        expect(failed.stdout).toBe("");
        expect(failed.stderr).toContain("Missing reference 'missing'");
        expect(failed.stderr).toContain(externalPetal);
        await expectUnchangedFiles(files);
        await expectNoWorkingCopies();
    });

    test("switches between typed defaults and Lilex while preserving templates and pre-edit bytes", async () => {
        const { zed, ghostty, externalPetal, zedBackup, ghosttyBackup, source } = await setupFontFallbacks();
        const definitions = await captureFiles([externalPetal]);
        const preview = await runCli(["peek", "-p", "ghostty", "font_features"]);
        expect(preview.stdout).toBe('"liga,calt,cv01,cv02"\n');

        // Repeat the same fallback before restoring the explicit Lilex settings.
        let previousFace: string | undefined;
        for (const face of ["Fira Code", "Fira Code", "Lilex"]) {
            const originals = await captureFiles([zed, ghostty]);
            const result = await runCli(["apply", "-f", face]);
            expect(result.stderr).toBe("");
            expect(result.exitCode).toBe(0);
            const features = face === "Lilex" ? lilex : { calt: true };
            const terminal = face === "Lilex" ? "liga,calt,cv01,cv02" : "calt";
            const editor = await Bun.file(zed).text();
            expect(editor).toContain("// Keep this comment");
            expect(JSONC.parse(editor)).toEqual({
                tab_size: 2, buffer_font_family: face, buffer_font_features: features,
            });
            expect(await Bun.file(ghostty).text()).toBe(
                `# Terminal\nwindow-padding-x = 8\nfont-feature = ${terminal}\nfont-family = ${face}\n`,
            );
            expect(await Bun.file(configPath).text()).toBe(source.replace('"face": "Lilex"', `"face": "${face}"`));
            expect(await Bun.file(zedBackup).bytes()).toEqual(originals.get(zed)!);
            expect(await Bun.file(ghosttyBackup).bytes()).toEqual(originals.get(ghostty)!);
            if (face === previousFace) await expectUnchangedFiles(originals);
            previousFace = face;
            expect(JSON.parse((await runCli(["peek", "-p", "zed", "font_features"])).stdout)).toEqual(features);
            expect(JSON.parse((await runCli(["peek", "-p", "ghostty", "font_features"])).stdout)).toBe(terminal);
            await expectUnchangedFiles(definitions);
            await expectNoWorkingCopies();
        }
    });

    test("uses a local fallback only for the external petal that declares it", async () => {
        const local = { ...definition, fallback: "font.ghostty.features.Lilex" };
        const { zed, ghostty, externalPetal } = await setupFontFallbacks({ ghostty: local });
        const original = await captureFiles([externalPetal]);
        const result = await runCli(["apply", "-f", "Fira Code"]);
        expect(result.exitCode).toBe(0);
        expect(JSONC.parse(await Bun.file(zed).text())).toEqual({
            tab_size: 2, buffer_font_family: "Fira Code", buffer_font_features: { calt: true },
        });
        expect(await Bun.file(ghostty).text()).toContain("font-feature = liga,calt,cv01,cv02\n");
        await expectUnchangedFiles(original);
        await expectNoWorkingCopies();
    });

    test("previews an inline fallback without changing the global seed in another petal", async () => {
        const local = { path: "font.zed.custom", fallback: "font.zed.features.default" };
        const { source } = await setupFontFallbacks({ zed: local });
        const listing = await runCli(["peek", "-p", "zed", "--seeds"]);
        expect(JSON.parse(listing.stdout)).toEqual({
            global: { font_features: definition },
            petals: [{ name: "zed", seeds: { font_features: local } }],
        });
        const zed = await runCli(["peek", "-p", "zed", "font_features"]);
        const ghostty = await runCli(["peek", "-p", "ghostty", "font_features"]);
        expect(JSON.parse(zed.stdout)).toEqual({ calt: true });
        expect(JSON.parse(ghostty.stdout)).toBe("liga,calt,cv01,cv02");
        expect(await Bun.file(configPath).text()).toBe(source);
        await expectNoWorkingCopies();
    });

    test.each([
        ["validation", "", "Invalid seed 'font_features'"],
        ["resolution", "font.ghostty.features.absent", "Neither 'font.ghostty.features.Fira Code' nor fallback 'font.ghostty.features.absent' exists."],
        ["staging", "font.zed.features.default", "Cannot convert the value for Ghostty setting 'font-feature' to text"],
    ])("preserves destinations, backups and saved choices when %s fails for a fallback", async (stage, fallback, reason) => {
        const local = { ...definition, fallback };
        const { zed, ghostty, externalPetal, zedBackup, ghosttyBackup } = await setupFontFallbacks({ ghostty: local });
        for (const path of [zedBackup, ghosttyBackup]) {
            await mkdir(dirname(path), { recursive: true, mode: 0o700 });
            await Bun.write(path, `Previous backup: ${path}\r\n`);
        }
        const files = await captureFiles([configPath, externalPetal, zed, ghostty, zedBackup, ghosttyBackup]);
        const result = await runCli(["apply", "-f", "Fira Code"]);
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain(reason);
        if (stage === "validation") expect(result.stderr).toContain(externalPetal);
        if (stage === "resolution") {
            expect(result.stderr).toContain("Petal 'ghostty', target 'font-feature'");
            expect(result.stderr).toContain(`Seed 'font_features' from '${externalPetal}'`);
        }
        await expectUnchangedFiles(files);
        await expectNoWorkingCopies();
    });
});

describe("Seed workflows across config files", () => {
    const overrides = ["-t", "kanagawa", "-v", "italic", "-f", "JetBrains Mono", "-s", "16"];

    /**
     * Writes a JSONC config, an inline editor and a file-based terminal petal.
     * The two applications share a family and read different palette shapes.
     * The default font and palette differ from every command-line override.
     *
     * @param only Optional petal to configure by itself. Omit to use both sources.
     * @returns Paths for checking source isolation, output and recovery snapshots.
     */
    async function setupSeedWorkflow(only?: "zed" | "ghostty") {
        const zed = join(home, "settings.json");
        const ghostty = join(home, "config");
        const zedBackup = join(root, tempName, "zed", "previous.json");
        const ghosttyBackup = join(root, tempName, "ghostty", "previous.ghostty");
        const externalPetal = join(dirname(configPath), "petals", "ghostty.json");
        const palette = join(dirname(configPath), "palettes", "kanagawa.json");
        await mkdir(dirname(externalPetal));
        await mkdir(dirname(palette));

        const data = {
            theme: { palette: "catppuccin", variant: "regular" },
            font: { face: "Lilex", size: 14 },
            fonts: {
                Lilex: { zed: { features: { liga: true } } },
                "JetBrains Mono": { zed: { features: { liga: false, calt: true } } },
            },
            seeds: {
                family: "font.face",
                active_font: "fonts.${font.face}.${petal.name}",
                selected_theme: "theme.active.${petal.name}",
                unused: "profiles.${missing}",
            },
            petals: [{
                name: "zed", path: "~/settings.json",
                seeds: { editor_theme: "theme.active.zed.${theme.variant}" },
                mappings: [
                    { from: "editor_theme", to: "theme" },
                    { from: "family", to: "buffer_font_family" },
                    { from: "active_font.features", to: "buffer_font_features" },
                ],
            }],
        };
        const terminal = {
            path: "~/config", format: "ghostty",
            seeds: { size: "font.size" },
            mappings: [
                { from: "selected_theme", to: "theme" },
                { from: "family", to: "font-family" },
                { from: "size", to: "font-size" },
            ],
        };
        const config = only === "ghostty" ? { ...data, petals: undefined } : data;
        const source = "// Saved choices\r\n" + JSON.stringify(config, null, 2)
            .replace('"seeds": {', '"seeds": { // Keep these templates')
            .replaceAll("\n", "\r\n") + "\r\n";
        await Bun.write(configPath, source);
        if (only !== "zed") await Bun.write(externalPetal, "// Terminal settings\n" + JSON.stringify(terminal, null, 4));
        await Bun.write(join(dirname(palette), "catppuccin.json"), JSON.stringify({
            zed: { regular: "Catppuccin Mocha" }, ghostty: "Catppuccin Mocha",
        }));
        await Bun.write(palette, JSON.stringify({
            zed: { regular: "Kanagawa Dragon", italic: "Kanagawa Dragon Italic" }, ghostty: "Kanagawa Dragon",
        }));
        await Bun.write(zed, '{\r\n  // Keep editor settings\r\n  "tab_size": 2\r\n}\r\n');
        await Bun.write(ghostty, "# Keep terminal settings\nwindow-padding-x = 8\nfont-size = 12\n");

        return { zed, ghostty, zedBackup, ghosttyBackup, externalPetal, palette, source };
    }

    test("applies all overrides before resolving computed values and user templates", async () => {
        const { zed, ghostty, zedBackup, ghosttyBackup, externalPetal, palette, source } = await setupSeedWorkflow();
        const definitions = await captureFiles([externalPetal, palette, join(dirname(palette), "catppuccin.json")]);
        const originals = await captureFiles([zed, ghostty]);
        const preview = await runCli(["peek", "-p", "zed", "editor_theme", "active_font.features.liga"]);
        expect(preview.stdout).toBe('"Catppuccin Mocha"\ntrue\n');

        const result = await runCli(["apply", ...overrides]);
        expect(result.stderr).toBe("");
        expect(result.exitCode).toBe(0);
        const editor = await Bun.file(zed).text();
        expect(editor).toContain("// Keep editor settings");
        expect(JSONC.parse(editor)).toEqual({
            tab_size: 2, theme: "Kanagawa Dragon Italic", buffer_font_family: "JetBrains Mono",
            buffer_font_features: { liga: false, calt: true },
        });
        const terminal = await Bun.file(ghostty).text();
        expect(terminal).toContain("# Keep terminal settings\nwindow-padding-x = 8\n");
        expect(terminal).toContain("theme = Kanagawa Dragon\n");
        expect(terminal).toContain("font-family = JetBrains Mono\n");
        expect(terminal).toContain("font-size = 16\n");

        const expected = source.replace('"palette": "catppuccin"', '"palette": "kanagawa"')
            .replace('"variant": "regular"', '"variant": "italic"')
            .replace('"face": "Lilex"', '"face": "JetBrains Mono"')
            .replace('"size": 14', '"size": 16');
        expect(await Bun.file(configPath).text()).toBe(expected);
        expect(await Bun.file(zedBackup).bytes()).toEqual(originals.get(zed)!);
        expect(await Bun.file(ghosttyBackup).bytes()).toEqual(originals.get(ghostty)!);
        await expectUnchangedFiles(definitions);
        const after = await runCli(["peek", "-p", "zed", "editor_theme", "active_font.features.liga"]);
        expect(after.stdout).toBe('"Kanagawa Dragon Italic"\nfalse\n');
        await expectNoWorkingCopies();
    });

    test("keeps an inline family override local during apply and after saving a shared selection", async () => {
        const { zed, ghostty, source } = await setupSeedWorkflow();
        const local = source.replace('"editor_theme":', '"family": "font.editor", "editor_theme":')
            .replace('"face": "Lilex"', '"face": "Lilex", "editor": "Editor Mono"');
        await Bun.write(configPath, local);

        const result = await runCli(["apply", "-f", "JetBrains Mono"]);
        expect(result.stderr).toBe("");
        expect(result.exitCode).toBe(0);
        expect(JSONC.parse(await Bun.file(zed).text())).toMatchObject({ buffer_font_family: "Editor Mono" });
        expect(await Bun.file(ghostty).text()).toContain("font-family = JetBrains Mono");
        expect(await Bun.file(configPath).text()).toBe(local.replace('"face": "Lilex"', '"face": "JetBrains Mono"'));
        expect((await runCli(["peek", "family"])).stdout.trim()).toBe('"JetBrains Mono"');
        expect((await runCli(["peek", "-p", "zed", "family"])).stdout.trim()).toBe('"Editor Mono"');
        await expectNoWorkingCopies();
    });

    test.each(["zed", "ghostty"])("applies a single %s petal with no dependency on its sibling", async name => {
        const { zed, ghostty } = await setupSeedWorkflow(name);
        const editorOnly = name === "zed";
        const untouched = await captureFiles([configPath, editorOnly ? ghostty : zed]);
        const result = await runCli(["apply"]);
        expect(result.stderr).toBe("");
        expect(result.exitCode).toBe(0);
        if (editorOnly) {
            expect(JSONC.parse(await Bun.file(zed).text())).toMatchObject({ buffer_font_features: { liga: true } });
        } else {
            expect(await Bun.file(ghostty).text()).toContain("font-family = Lilex");
        }
        await expectUnchangedFiles(untouched);
        await expectNoWorkingCopies();
    });

    test.each([
        ["font", "font.face", "conflicts with a config root key"],
        ["size", "font.missing", "Bloom config path 'size' does not exist"],
        ["size", "fonts.${font.face}.zed.features", "Cannot convert the value for Ghostty setting 'font-size' to text"],
    ])("preserves all files and backups when the last petal defines %s as %s", async (name, template, reason) => {
        const { zed, ghostty, zedBackup, ghosttyBackup, externalPetal, palette } = await setupSeedWorkflow();
        const file = await Bun.file(externalPetal).text();
        await Bun.write(externalPetal, file.replace('"size": "font.size"', `"${name}": "${template}"`));
        for (const backup of [zedBackup, ghosttyBackup]) {
            await mkdir(dirname(backup), { recursive: true, mode: 0o700 });
            await Bun.write(backup, `previous ${backup}\r\n`);
        }
        const snapshots = await captureFiles([
            configPath, zed, ghostty, zedBackup, ghosttyBackup, externalPetal, palette,
        ]);

        const result = await runCli(["apply", ...overrides]);
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain(reason);
        await expectUnchangedFiles(snapshots);
        await expectNoWorkingCopies();
    });

    test("resolves the last petal's seed before staging an invalid first destination", async () => {
        const { zed, ghostty, zedBackup, ghosttyBackup, externalPetal, source } = await setupSeedWorkflow();
        // Only Ghostty needs the selected palette. Opening Zed early would mask that error.
        await Bun.write(configPath, source.replace('"from": "editor_theme"', '"from": "theme.palette"'));
        await Bun.write(zed, "{ invalid JSON");
        const snapshots = await captureFiles([configPath, zed, ghostty, externalPetal]);

        const result = await runCli(["apply", "-t", "unknown"]);
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("Petal 'ghostty', target 'theme'");
        expect(result.stderr).toContain("Seed 'selected_theme'");
        expect(result.stderr).toContain("Active palette 'unknown' is not defined");
        expect(await Bun.file(zedBackup).exists()).toBe(false);
        expect(await Bun.file(ghosttyBackup).exists()).toBe(false);
        await expectUnchangedFiles(snapshots);
        await expectNoWorkingCopies();
    });
});
