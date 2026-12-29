import { basename } from "node:path";
import { ShellTarget } from "./ShellTarget";
import type { ShellWord } from "./ShellWord";

/**
 * A command with a statically readable executable word.
 *
 * Identifies commands from the script alone, without consulting PATH,
 * expanding home directories, or checking the filesystem.
 */
export class ShellCommand {
    /** Decoded executable, including any directory prefix. */
    public readonly executable: string;

    /** Executable basename, independent of its installation directory. */
    public readonly name: string;

    /** @throws A TypeError if the executable requires shell evaluation. */
    public constructor(
        /** Original executable word, including quoting and source offsets. */
        public readonly command: ShellWord,
        /** Argument words in source order. */
        public readonly args: readonly ShellWord[],
        /** Whether this invocation uses the background operator. */
        public readonly background: boolean,
    ) {
        if (command.value === undefined) {
            throw new TypeError("Expected a static executable name.");
        }
        this.executable = command.value;
        this.name = basename(this.executable);
    }

    /**
     * Matches a basename or an exact decoded executable path.
     *
     * @param name A command name or path as specified in the script.
     * @returns Whether the invocation matches the requested name or path.
     *
     * @example Look up an invocation of `~/.bun/bin/bloom`.
     * ```ts
     * command.matches("bloom"); // true
     * command.matches("~/.bun/bin/bloom"); // true
     * command.matches("bin/bloom"); // false
     * ```
     */
    public matches(name: string): boolean {
        return this.name === name || this.executable === name;
    }

    /**
     * Retrieves an editable `key=value` argument by name.
     * @returns The target or undefined if the option is absent.
     * @throws TypeError for duplicate keys or non-static arguments.
     */
    public assignment(key: string): ShellTarget | undefined {
        return ShellTarget.find(this.args, key);
    }
}
