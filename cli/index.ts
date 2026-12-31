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
        "peek",
        "Print the full config or selected values",
        opt.peek,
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
        }, "Applying settings…"),
    )
    .example("bloom edit -e nano", "Edit your config with Nano")
    .example("bloom peek -p", "List petals and their mappings")
    .example("bloom peek -q font.face", "Show your saved font")
    .example('bloom apply -f "JetBrains Mono"', "Apply and save a new font")
    .example("bloom apply -t kanagawa", "Apply and save a palette selection")
    .version(version)
    .strict()
    .help()
    .alias(opt.aliases);
