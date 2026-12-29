import type { ShellArray } from "./ShellArray";
import type { ShellCommand } from "./ShellCommand";
import type { ShellTarget } from "./ShellTarget";
import type { ShellVariable } from "./ShellVariable";

/**
 * A Bash document with its original source and pending in-memory edits.
 * Plural lookups retain duplicates. Singular lookups require a unique target.
 */
export class ShellScript {
    public constructor(
        /** Exact source text, including its original line endings. */
        public readonly source: string,
        private readonly commandList: readonly ShellCommand[],
        private readonly arrayList: readonly ShellArray[],
        private readonly variableList: readonly ShellVariable[],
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
     * Finds a standalone variable by name.
     * @returns The editable variable or undefined if absent.
     * @throws TypeError for unsupported or conflicting declarations.
     */
    public variable(name: string): ShellVariable | undefined {
        return this.declaration(name, this.variableList);
    }

    /**
     * Finds an ordinary array by name.
     * @returns The array or undefined if absent.
     * @throws TypeError for unsupported or conflicting declarations.
     */
    public array(name: string): ShellArray | undefined {
        return this.declaration(name, this.arrayList);
    }

    /**
     * Finds a single top-level command by basename or exact executable path.
     * @throws TypeError if more than one invocation matches.
     */
    public command(name: string): ShellCommand | undefined {
        return this.unique(this.commands(name), name);
    }

    /** Scalar and array assignments share the same Bash variable namespace. */
    private declaration<T extends ShellVariable | ShellArray>(
        name: string,
        declarations: readonly T[],
    ): T | undefined {
        if (this.hasUnsupportedAssignment(name)) {
            throw new TypeError(`Unsupported shell assignment for '${name}'.`);
        }
        if (this.variableList.some(item => item.name === name) && this.arrays(name).length) {
            throw new TypeError(`Conflicting scalar and array declarations for '${name}'.`);
        }
        return this.unique(declarations.filter(item => item.name === name), name);
    }

    private unique<T>(matches: readonly T[], name: string): T | undefined {
        if (matches.length > 1) {
            throw new TypeError(`Multiple shell declarations match '${name}'.`);
        }
        return matches[0];
    }

    /**
     * Reports unsupported top-level writes that could conflict with a declaration.
     *
     * @param name The variable name to check.
     * @returns Whether a dynamic value, declaration clause, append, explicit index
     * or background assignment conflicts with a supported declaration.
     */
    public hasUnsupportedAssignment(name: string): boolean {
        return this.unsupported.has(name);
    }

    /** Collects only updated targets. Inspecting a word never changes its output. */
    private modifications(): ShellTarget[] {
        const edits: ShellTarget[] = this.variableList.filter(variable => variable.modified);
        for (const array of this.arrayList) {
            for (const word of array.elements) {
                if (word.pending) edits.push(word.pending);
            }
        }
        for (const command of this.commandList) {
            for (const word of command.args) {
                if (word.pending) edits.push(word.pending);
            }
        }
        return edits;
    }

    /**
     * Renders pending changes against the original source, without writing a file.
     * Editing from right to left keeps all remaining offsets valid.
     *
     * @returns The complete updated script, including untouched text and line endings.
     * @throws TypeError for overlapping source ranges.
     *
     * @example Change a value while retaining the trailing comment.
     * ```ts
     * const script = new ShellParser().parse("SIZE=14 # points");
     * script.variable("SIZE")?.set("16");
     * script.render(); // "SIZE=16 # points"
     * ```
     */
    public render(): string {
        const edits = this.modifications().sort((a, b) => b.word.start - a.word.start);
        let result = this.source;
        let boundary = result.length;
        for (const target of edits) {
            const { start, end } = target.word;
            if (end > boundary) throw new TypeError("Overlapping shell edits.");
            result = result.slice(0, start) + target.render() + result.slice(end);
            boundary = start;
        }
        return result;
    }
}
