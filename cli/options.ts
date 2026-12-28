import type { InferredOptionTypes, Options } from "yargs";
export type PeekOptions = Partial<InferredOptionTypes<typeof peek>>;

export const aliases = { help: "h" };

export const edit = {
    editor: {
        alias: "e",
        type: "string",
        describe: "Use this editor instead of VISUAL or EDITOR",
    },
} as const satisfies Record<string, Options>;

export const peek = {
    petals: {
        alias: "p",
        type: "boolean",
        configPath: "petals",
        describe: "Print the configured petals and their mappings",
    },
    themes: {
        alias: "t",
        type: "boolean",
        configPath: "palettes",
        describe: "Print all defined palettes"
    },
    query: {
        alias: "q",
        type: "string",
        describe: "Print a config value by path, including ${...} references",
    },
} as const satisfies Record<string, Options & { configPath?: string }>;

export const apply = {
    font: {
        alias: "f",
        type: "string",
        requiresArg: true,
        configPath: "font.face",
        describe: "Override font.face and save it after all petals update",
    },
    size: {
        alias: "s",
        type: "number",
        requiresArg: true,
        configPath: "font.size",
        describe: "Apply and save a new font size",
    },
    theme: {
        alias: "t",
        type: "string",
        configPath: "theme.palette",
        describe: "Override theme.palette with a defined palette name and apply"
    },
    variant: {
        alias: "v",
        type: "string",
        configPath: "theme.variant",
        describe: "Override theme.variant for the active palette and apply"
    }
} as const satisfies Record<string, Options & { configPath: string }>;

/**
 * Collects the config paths requested by `bloom peek` in option declaration order.
 *
 * An enabled flag reads the `configPath` declared on its option. Options
 * without a `configPath`, such as `--query`, supply a path themselves, including
 * any placeholders that Bloom will resolve when it reads the config. Reading
 * only declared option names prevents aliases from duplicating output.
 *
 * @param options Parsed selections, with repeated queries grouped by yargs.
 * @returns The selected paths, or an empty array to request the full config.
 */
export function peekPaths(options: PeekOptions): string[] {
    const names = Object.keys(peek) as (keyof PeekOptions)[];
    return names
        .flatMap(name => {
            const selected = options[name];
            if (selected === undefined || selected === false) return [];
            const configPath = "configPath" in peek[name] ? peek[name].configPath : undefined;
            return configPath !== undefined ? [configPath] : selected;
        })
        .filter((path): path is string => typeof path === "string");
}

/** Yargs groups repeated flags into arrays, but each apply override is a scalar. */
export function override(options: InferredOptionTypes<typeof apply>) {
    const names = Object.keys(apply) as (keyof typeof apply)[];
    return Object.fromEntries(names.map(name => {
        const value = options[name];
        if (Array.isArray(value)) {
            throw new Error(`Pass --${name} (-${apply[name].alias}) only once.`);
        }
        // Yargs parses a nonnumeric size as NaN, which JSON would save as null.
        if (name === "size" && value !== undefined
            && (typeof value !== "number" || !Number.isFinite(value))) {
            throw new Error("Pass --size (-s) a finite number.");
        }
        return [apply[name].configPath, value];
    }));
}
