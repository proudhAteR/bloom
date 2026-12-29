import type { ShellArray } from "./ShellArray";
import type { ShellCommand } from "./ShellCommand";

/**
 * A Bash document with its supported top-level commands and array declarations.
 * Lookups retain duplicate names so callers can detect ambiguous targets.
 */
export class ShellScript {
    public constructor(
        /** Exact source text, including its original line endings. */
        public readonly source: string,
        private readonly commandList: readonly ShellCommand[],
        private readonly arrayList: readonly ShellArray[],
        private readonly unsupported: ReadonlySet<string>,
    ) {}

    /**
     * Lists commands with a static executable in top-level source order.
     *
     * @param name An optional basename or exact executable path.
     * @returns All matching invocations, including repeated commands.
     *
     * @example Find every invocation of an app, regardless of its directory.
     * ```ts
     * const commands = script.commands("app");
     * ```
     */
    public commands(name?: string): readonly ShellCommand[] {
        if (name === undefined) return this.commandList;
        return this.commandList.filter(command => command.matches(name));
    }

    /**
     * Lists ordinary top-level array declarations in source order.
     *
     * @param name An optional array name.
     * @returns Every matching declaration, including duplicate names.
     *
     * @example Inspect an array declared exactly once.
     * ```ts
     * const options = script.arrays("options");
     * if (options.length === 1) console.log(options[0]?.elements);
     * ```
     */
    public arrays(name?: string): readonly ShellArray[] {
        if (name === undefined) return this.arrayList;
        return this.arrayList.filter(array => array.name === name);
    }

    /**
     * Reports unsupported top-level writes that could conflict with a declaration.
     *
     * @param name The variable name to check.
     * @returns Whether a declaration clause, append, explicit index or background
     * assignment prevents treating the matching declaration as unambiguous.
     */
    public hasUnsupportedAssignment(name: string): boolean {
        return this.unsupported.has(name);
    }
}
