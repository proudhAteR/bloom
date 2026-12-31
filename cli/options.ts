import type { InferredOptionTypes, Options } from "yargs";

/** Named selections and optional positional paths supplied to `bloom peek`. */
export type PeekOptions = Partial<InferredOptionTypes<typeof peek>> & {
    paths?: string[];
};

export const aliases = { help: "h" };

export const edit = {
    editor: {
        alias: "e",
        type: "string",
        describe: "Use this editor instead of VISUAL or EDITOR",
    },
} as const satisfies Record<string, Options>;

export const peek = {
    flower: {
        alias: "f",
        type: "boolean",
        configPath: "petals",
        describe: "Print all configured petals",
    },
    themes: {
        alias: "t",
        type: "boolean",
        configPath: "palettes",
        describe: "Print all defined palettes",
    },
    defaults: {
        type: "boolean",
        describe: "List built-in computed paths and seed templates",
    },
    seeds: {
        alias: "s",
        type: "boolean",
        describe: "List user-defined seed templates",
    },
    petal: {
        alias: "p",
        type: "string",
        requiresArg: true,
        describe: "Print a petal definition or select its scope for paths and seeds",
    },
    omit: {
        alias: "o",
        type: "string",
        array: true,
        nargs: 1,
        requiresArg: true,
        describe: "Hide a top-level petal field (repeatable)",
    },
    query: {
        alias: "q",
        type: "string",
        requiresArg: true,
        deprecated: "Pass paths directly to bloom peek",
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
 * Collects source paths in display order for `bloom peek`.
 *
 * The collection flags keep their original order, followed by legacy queries
 * and then positional paths. Each group preserves repeats. PeekResolver handles
 * `--defaults`, `--seeds`, `--petal` and `--omit` separately from these paths.
 *
 * @param options Parsed options, with repeated queries grouped by yargs.
 * @returns Paths to resolve against a single effective configuration.
 *
 * @example Request the palette list followed by two individual values.
 * ```ts
 * peekPaths({ themes: true, paths: ["font.face", "font.size"] });
 * // ["palettes", "font.face", "font.size"]
 * ```
 */
export function peekPaths(options: PeekOptions): string[] {
    const paths: string[] = [];
    if (options.flower) paths.push(peek.flower.configPath);
    if (options.themes) paths.push(peek.themes.configPath);

    if (options.query !== undefined) {
        const queries = Array.isArray(options.query) ? options.query : [options.query];
        paths.push(...queries);
    }

    paths.push(...options.paths ?? []);
    return paths;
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
