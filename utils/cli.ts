import yoctoSpinner from "yocto-spinner";

function paint(text: string, shade: number): string {
    const color = process.stdout.isTTY && Bun.enableANSIColors && !process.env.NO_COLOR && process.env.TERM !== "dumb";
    return color ? `\x1b[38;5;${shade}m${text}\x1b[0m` : text;
}

/** Keep the banner out of pipes and narrow terminals. */
export function menu(): string {
    const { isTTY, columns } = process.stdout;
    const usage = paint("Usage", 120) + "  bloom <command> [options]";
    if (!isTTY || columns < 60) return usage;

    const wordmark = [
        paint("██████╗ ██╗      ██████╗  ██████╗ ███╗   ███╗", 225),
        paint("██╔══██╗██║     ██╔═══██╗██╔═══██╗████╗ ████║", 218),
        paint("██████╔╝██║     ██║   ██║██║   ██║██╔████╔██║", 212),
        paint("██╔══██╗██║     ██║   ██║██║   ██║██║╚██╔╝██║", 211),
        paint("██████╔╝███████╗╚██████╔╝╚██████╔╝██║ ╚═╝ ██║", 205),
        paint("╚═════╝ ╚══════╝ ╚═════╝  ╚═════╝ ╚═╝     ╚═╝", 204),
    ];

    const blossom = [
        paint("    ▟█▄█▙", 225) + paint("   ✧", 223),
        paint(" ▄▄ ", 225) + paint("▜███▛", 218) + paint(" ▄▄", 225),
        paint("▟██", 218) + paint("█▙▝█▘▟█", 211) + paint("██▙", 218),
        paint("▝▀█", 218) + paint("█▀▘", 205) + paint("✦", 221) + paint("▝▀█", 205) + paint("█▀▘", 218),
        paint("  ▟█", 218) + paint("██▀██", 211) + paint("█▙", 218),
        paint("✧ ", 223) + paint("▝▀▀▘ ▝▀▀▘", 225),
    ];

    const banner = wordmark.map((line, i) => `${line}  ${blossom[i]}`).join("\n");
    return `${banner}\n${usage}`;
}

/** Reports a CLI failure without exposing an internal stack trace. */
export function report(error: unknown): void {
    const detail = error instanceof Error ? error.message : String(error);
    console.error(`Error: ${detail}`);
    process.exitCode = 1;
}

/**
 * Shows progress on stderr only if an interactive command is still running
 * after half a second. Skip the spinner entirely in scripts because even a
 * non-animated spinner can write its label to redirected output.
 *
 * Clearing the timer and stopping the spinner before returning lets the caller
 * print errors on a clean line with the cursor restored.
 */
async function withSpinner(action: () => Promise<unknown>, text: string): Promise<void> {
    if (!process.stdout.isTTY || !process.stderr.isTTY || process.env.TERM === "dumb" || "CI" in process.env) {
        await action();
        return;
    }

    const spinner = yoctoSpinner({ text, color: "magenta", stream: process.stderr });
    const timer = setTimeout(() => spinner.start(), 500);
    try {
        await action();
    } finally {
        clearTimeout(timer);
        spinner.stop();
    }
}

/**
 * Runs a CLI action and converts rejected operations into user-facing errors.
 *
 * @param action The command to run, including any setup and cleanup.
 * @param progress Optional message for slow interactive commands. Omit it for
 * commands that print data or hand control to another program.
 */
export async function run(action: () => Promise<unknown>, progress?: string): Promise<void> {
    try {
        if (progress) await withSpinner(action, progress);
        else await action();
    } catch (error) {
        report(error);
    }
}
