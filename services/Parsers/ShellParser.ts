import { forEachChild, parse, type Command, type SyntaxNode, type Word } from "unbash";
import { ShellArray } from "../../models/Shell/ShellArray";
import { ShellCommand } from "../../models/Shell/ShellCommand";
import { ShellScript } from "../../models/Shell/ShellScript";
import { ShellVariable } from "../../models/Shell/ShellVariable";
import { ShellWord, type ShellQuote } from "../../models/Shell/ShellWord";

/** Parser input with a mapping back to the original script's UTF-16 offsets. */
interface PreparedSource {
    source: string;
    text: string;
    index(offset: number): number;
}

/** Converts Bash syntax into Bloom models without running commands or expanding values. */
export class ShellParser {
    /**
     * Inspects direct statements only. Nested scripts are validated but never
     * contribute commands or arrays to the enclosing configuration.
     *
     * @param source The original Bash script, including line endings.
     * @returns A document with all supported top-level declarations in source order.
     * @throws TypeError for parser diagnostics or an unterminated here-document.
     *
     * @example Read an option from an existing array.
     * ```ts
     * const script = new ShellParser().parse("options=(width=6)");
     * script.arrays("options")[0]?.at(0)?.assignment()?.value; // "6"
     * ```
     */
    public parse(source: string): ShellScript {
        const document = this.prepareSource(source);
        const ast = parse(document.text);
        this.validate(ast);

        const commands: ShellCommand[] = [];
        const arrays: ShellArray[] = [];
        const variables: ShellVariable[] = [];
        const unsupported = new Set<string>();

        for (const statement of ast.commands) {
            const command = statement.command;
            if (command.type !== "Command") continue;

            const background = statement.background ?? false;
            if (command.name) {
                const executable = this.word(command.name, document, true);
                if (executable.isStatic) {
                    const args = this.arguments(command, document, unsupported);
                    commands.push(new ShellCommand(executable, args, background));
                }
                continue;
            }

            // Prefix assignments on a command only affect that invocation.
            for (const entry of command.prefix) {
                if (entry.type !== "Assignment") continue;
                if (background || entry.append || entry.index) {
                    unsupported.add(entry.name);
                    continue;
                }
                if (entry.value.type === "Word") {
                    const word = this.word(entry.value, document);
                    if (word.isStatic) variables.push(new ShellVariable(entry.name, word));
                    else unsupported.add(entry.name);
                    continue;
                }

                const array = this.array(entry.name, entry.value.elements, document);
                if (array) arrays.push(array);
                else unsupported.add(entry.name);
            }
        }

        return new ShellScript(source, commands, arrays, variables, unsupported);
    }

    /** unbash can return a partial tree and report errors inside lazy substitutions. */
    private validate(node: SyntaxNode): void {
        if (node.type === "Script" && node.errors?.length) {
            throw new TypeError(`Invalid shell script: ${node.errors[0]!.message}`);
        }
        if (node.type === "HereDoc" && !node.closing) {
            throw new TypeError("Unterminated shell heredoc.");
        }
        forEachChild(node, child => this.validate(child));
    }

    /** Declaration builtins can write variables through their arguments. */
    private arguments(
        command: Command,
        document: PreparedSource,
        unsupported: Set<string>,
    ): ShellWord[] {
        const args: ShellWord[] = [];
        const declaration = command.name?.value === "declare" || command.name?.value === "typeset";
        for (const argument of command.args) {
            if (argument.type === "Assignment") {
                unsupported.add(argument.name);
            } else {
                const word = this.word(argument, document);
                // A separate `declare -A opts` changes how Bash interprets a later opts=(...).
                if (declaration && word.value && !word.value.startsWith("-")) {
                    unsupported.add(word.value);
                }
                args.push(word);
            }
        }
        return args;
    }

    /** Explicit subscripts break the correspondence between source and array indices. */
    private array(name: string, elements: readonly Word[], document: PreparedSource): ShellArray | undefined {
        // Check the source spelling so a quoted literal like "[4]=red" stays an element.
        if (elements.some(word => /^\[.*\]\+?=/s.test(word.text))) return undefined;
        return new ShellArray(name, elements.map(word => this.word(word, document)));
    }

    /** Keep multiline tokens intact, including continuations across normalized CRLFs. */
    private word(word: Word, document: PreparedSource, executable = false): ShellWord {
        const start = document.index(word.pos);
        const end = document.index(word.end);
        const raw = document.source.slice(start, end);
        // Executable paths like ~/.bun/bin/app are matched by spelling, never expanded.
        const literal = this.isStatic(word) && (executable || !this.expandsTilde(word));
        const value = literal ? word.value : undefined;
        const quote = this.quoteStyle(word);
        const wholeQuoted = quote !== "" && word.parts?.length === 1;
        return new ShellWord(raw, value, start, end, quote, wholeQuoted);
    }

    /** unbash leaves unquoted home-directory expansions inside literal text. */
    private expandsTilde(word: Word): boolean {
        if (word.text.startsWith("~")) return true;
        const afterSeparator = /[:=]~/;
        if (!word.parts) return afterSeparator.test(word.text);
        return word.parts.some(part => part.type === "Literal" && afterSeparator.test(part.text));
    }

    /** Only expose single-line literals. A parser value can still contain shell expansions. */
    private isStatic(word: Word): boolean {
        if (/[\r\n\0]/.test(word.text)) return false;
        if (!word.parts) return true;

        return word.parts.every(part => {
            switch (part.type) {
                case "Literal":
                case "SingleQuoted":
                    return true;
                case "DoubleQuoted":
                    return part.parts.every(child => child.type === "Literal");
                default:
                    return false;
            }
        });
    }

    /** Recognizes a single quoted word or a quoted value following a literal `key=`. */
    private quoteStyle(word: Word): ShellQuote {
        const parts = word.parts;
        if (!parts?.length || parts.length > 2) return "";
        const first = parts[0]!;
        if (parts.length === 2 && (first.type !== "Literal" || !first.value.endsWith("="))) {
            return "";
        }

        const quoted = parts.at(-1)!;
        if (quoted.type === "SingleQuoted") return "'";
        if (quoted.type === "DoubleQuoted") return '"';
        return "";
    }

    /**
     * unbash treats carriage returns as word content. Parse a normalized copy
     * and map each character boundary back to the original source in one pass.
     * LF-only files need no offset table.
     */
    private prepareSource(source: string): PreparedSource {
        if (!source.includes("\r\n")) return { source, text: source, index: offset => offset };

        const text = source.replaceAll("\r\n", "\n");
        const offsets = new Uint32Array(text.length + 1);
        let original = 0;
        for (let i = 0; i < text.length; i++) {
            offsets[i] = original;
            original += source.startsWith("\r\n", original) ? 2 : 1;
        }
        offsets[text.length] = source.length;
        return { source, text, index: offset => offsets[offset]! };
    }
}
