import yargs from "yargs";
import { hideBin } from "yargs/helpers";
import { version } from "../package.json";
import { Bloom } from "../Bloom";
import * as opt from "../cli/options";
import { menu, run } from "../utils/cli";

export const argv = hideBin(process.argv);

export const cli = yargs(argv)
    .scriptName("bloom")
    .usage(
        menu()
    )
    .command(
        "edit",
        "Open Bloom’s config in your editor",
        opt.edit,
        ({ editor }) => run(async () => {
            const app = await Bloom.create();
            await app.open(editor);
        })
    )
    .command(
        "peek [paths..]",
        "Print the full config, selected values or seed definitions",
        builder => builder
            .options(opt.peek)
            .positional("paths", {
                type: "string",
                array: true,
                describe: "Config paths or seeds to resolve",
            }),
        (cmd) => run(async () => {
            const app = await Bloom.create();
            await app.peek(cmd);
        })
    )
    .command(
        "apply",
        "Apply your settings to all linked apps",
        opt.apply,
        (cmd) => run(async () => {
            const overrides = opt.override(cmd);
            const bloom = await Bloom.create();
            await bloom.apply(overrides);
        }),
    )
    .example("bloom edit -e nano", "Edit your config with Nano")
    .example("bloom peek --flower", "List petals and their mappings")
    .example("bloom peek -f -o mappings", "List petals without their mappings")
    .example("bloom peek font.face", "Show your saved font")
    .example("bloom peek --defaults", "List built-in computed paths and seeds")
    .example("bloom peek --seeds", "List your seed definitions")
    .example("bloom peek --petal zed", "Show Zed's full petal definition")
    .example("bloom peek --petal zed active_palette", "Preview Zed's active palette")
    .example('bloom apply -f "JetBrains Mono"', "Apply and save a new font")
    .example("bloom apply -t kanagawa", "Apply and save a palette selection")
    .version(version)
    .strict()
    .help()
    .alias(opt.aliases);
