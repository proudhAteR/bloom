import { readFileSync } from "node:fs";
import {
    LangVariant,
    createSourceIndex,
    getProcessor,
    walk,
    type DblQuoted,
    type File,
    type ParamExp,
    type Word,
    type WordPart,
} from "sh-syntax";
import wasmPath from "sh-syntax/main.wasm" with { type: "file" };
import { SourceLines, type SourceLine } from "./SourceLines";

const SAFE_UNQUOTED_VALUE = /^[A-Za-z0-9_@%+=:,./-]+$/;
const OPTION_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** The quote character surrounding a shell word, if any. */
export type ShellQuote = "" | "'" | '"';

/** A static shell word value together with its original quote style. */
export interface ShellValue {
    value: string;
    quote: ShellQuote;
}

/** A static `key=value` shell word. */
export interface ShellAssignment extends ShellValue {
    key: string;
}

/** A parsed shell command invocation. */
export class ShellCall {
    constructor(
        /** The static command name as written, for example `app` or `/usr/bin/app`. */
        public readonly name: string,
        /** The command word. */
        public readonly command: ShellWord,
        /** The argument words in source order. */
        public readonly args: readonly ShellWord[],
        /** Whether the command runs in the background with a trailing `&`. */
        public readonly background: boolean,
    ) {}
}

/** A parsed shell array assignment such as `options=(alpha beta)`. */
export class ShellArray {
    constructor(
        /** The variable name being assigned. */
        public readonly name: string,
        /** The array elements as static shell words, in source order. */
        public readonly elements: readonly ShellWord[],
        /** The UTF-16 source offset of the closing `)`. */
        public readonly close: number,
    ) {}
}

/**
 * A parsed shell word with source offsets and static value helpers.
 *
 * Dynamic shell constructs such as parameter expansion, command substitution,
 * arithmetic, and brace expansion are rejected by the value helpers so callers
 * never mistake a runtime expression for a literal setting.
 */
export class ShellWord {
    private readonly startOffset: number;
    private readonly endOffset: number;

    constructor(
        private readonly source: string,
        private readonly word: Word,
        private readonly toIndex: (byteOffset: number) => number,
    ) {
        this.startOffset = toIndex(word.start);
        let end = toIndex(word.end);
        while (
            end > this.startOffset
            && (source[end - 1] === "\r" || source[end - 1] === "\n")
        ) {
            end--;
        }
        this.endOffset = end;
    }

    /** The UTF-16 source offset where this word starts. */
    public get start(): number {
        return this.startOffset;
    }

    /** The UTF-16 source offset where this word ends. */
    public get end(): number {
        return this.endOffset;
    }

    /** The exact source text of this word. */
    public get raw(): string {
        return this.source.slice(this.start, this.end);
    }

    /**
     * Decodes a static shell word.
     *
     * Unquoted escapes and simple single or double quotes are decoded. Shell
     * expansions are not evaluated and throw instead.
     *
     * @returns The decoded text and the word's quote style.
     * @throws A {@link TypeError} if the word contains a dynamic shell construct.
     *
     * @example Read a quoted value.
     * ```ts
     * const word = call.args[0];
     * const { value, quote } = word.value();
     * ```
     */
    public value(): ShellValue {
        const parts = this.word.parts;
        if (parts.length === 1) {
            const only = parts[0]!;
            if (only.type === "SglQuoted" && !only.dollar) {
                return { value: only.value, quote: "'" };
            }
            if (only.type === "DblQuoted" && !only.dollar) {
                return { value: decodeDoubleQuoted(only), quote: '"' };
            }
            if (only.type === "Lit") {
                return { value: decodeLiteral(only.value), quote: "" };
            }
        }

        return {
            value: parts.map((part) => this.decodePart(part)).join(""),
            quote: "",
        };
    }

    /**
     * Interprets this word as a static `key=value` assignment.
     *
     * @returns The key, decoded value, and value quote style, or `undefined`
     * when the word is not shaped like an assignment.
     * @throws A {@link TypeError} if the value contains a dynamic shell construct.
     *
     * @example Read a static key-value argument.
     * ```ts
     * const option = word.assignment();
     * // { key: "width", value: "5.0", quote: "" }
     * ```
     */
    public assignment(): ShellAssignment | undefined {
        const parts = this.word.parts;
        if (parts.length === 0) return undefined;

        const decoded = this.value();
        const separator = decoded.value.indexOf("=");
        if (separator <= 0) return undefined;

        const key = decoded.value.slice(0, separator);
        if (!OPTION_KEY.test(key)) return undefined;

        let quote = decoded.quote;
        const first = parts[0]!;
        if (quote === "" && first.type === "Lit" && parts.length === 2) {
            const decodedFirst = decodeLiteral(first.value);
            const only = parts[1]!;
            if (decodedFirst === `${key}=` && only.type === "SglQuoted" && !only.dollar) {
                quote = "'";
            } else if (decodedFirst === `${key}=` && only.type === "DblQuoted" && !only.dollar) {
                quote = '"';
            }
        }

        return {
            key,
            value: decoded.value.slice(separator + 1),
            quote,
        };
    }

    /**
     * Recognizes a simple array expansion such as `"${options[@]}"`.
     *
     * @returns The referenced array name, or `undefined` when the word is not a
     * plain array expansion.
     *
     * @example Resolve `app "${options[@]}"`.
     * ```ts
     * const name = call.args[0]?.arrayReference(); // "options"
     * ```
     */
    public arrayReference(): string | undefined {
        const parts = this.word.parts;
        if (parts.length !== 1) return undefined;

        let part: WordPart = parts[0]!;
        if (part.type === "DblQuoted") {
            if (part.dollar || part.parts.length !== 1) return undefined;
            part = part.parts[0]!;
        }
        if (part.type !== "ParamExp") return undefined;

        return this.simpleArrayExpansion(part);
    }

    private simpleArrayExpansion(part: ParamExp): string | undefined {
        if (
            part.short || part.flags || part.excl || part.length || part.width || part.isSet
            || part.split !== 0 || part.globSubst !== 0 || part.rcExpand !== 0
            || !part.param || part.nestedParam || part.subscripts.length > 0
            || part.modifiers.length > 0 || part.slice || part.repl || part.exp
            || part.names !== 0 || !part.index || part.index.type !== "Word"
        ) {
            return undefined;
        }

        try {
            const index = new ShellWord(this.source, part.index, this.toIndex);
            return index.value().value === "@" ? part.param.value : undefined;
        } catch {
            return undefined;
        }
    }

    private decodePart(part: WordPart): string {
        if (part.type === "Lit") return decodeLiteral(part.value);
        if (part.type === "SglQuoted") {
            if (part.dollar) throw unsupported(part.type);
            return part.value;
        }
        if (part.type === "DblQuoted") {
            if (part.dollar) throw unsupported(part.type);
            return decodeDoubleQuoted(part);
        }
        throw unsupported(part.type);
    }
}

/**
 * Represents a parsed Bash script and its original source text.
 *
 * Provides access to static commands, array declarations, shell words,
 * and source positions without executing the script.
 *
 * Converts UTF-8 byte offsets to UTF-16 indices so callers can slice the
 * original JavaScript string even when it contains multibyte characters.
 *
 * The parser is initialized once from the WASM bundled with Bloom, so it works
 * in the compiled standalone binary as well as from TypeScript source.
 *
 * @example Inspect a command and its arguments.
 * ```ts
 * const script = await ShellScript.parse("app width=6");
 * const command = script.calls("app")[0];
 * const option = command?.args[0]?.assignment();
 * ```
 */
export class ShellScript {
    /** The exact source text passed to {@link parse}. */
    public readonly source: string;

    /** The source split into lines with original line endings retained. */
    public readonly lines: readonly SourceLine[];

    private readonly toIndex: (byteOffset: number) => number;
    private readonly lineStarts: readonly number[];
    private readonly callList: readonly ShellCall[];
    private readonly arrayList: readonly ShellArray[];

    private constructor(source: string, ast: File) {
        this.source = source;
        this.lines = SourceLines.split(source);
        this.toIndex = createSourceIndex(source);
        this.lineStarts = lineStarts(this.lines);

        const calls: ShellCall[] = [];
        const arrays: ShellArray[] = [];
        walk(ast, (node, parent) => {
            if (node.type === "CallExpr" && node.args.length > 0) {
                const words = node.args.map(
                    (word) => new ShellWord(source, word, this.toIndex),
                );
                let name: string;
                try {
                    name = words[0]!.value().value;
                } catch {
                    return;
                }
                calls.push(new ShellCall(
                    name,
                    words[0]!,
                    words.slice(1),
                    parent?.type === "Stmt" && parent.background,
                ));
            } else if (node.type === "Assign" && node.array && node.name) {
                const elements = node.array.elems.flatMap((element) => (
                    element.value
                        ? [new ShellWord(source, element.value, this.toIndex)]
                        : []
                ));
                arrays.push(new ShellArray(
                    decodeLiteral(node.name.value),
                    elements,
                    this.toIndex(node.array.rparen.offset),
                ));
            }
        });
        this.callList = calls;
        this.arrayList = arrays;
    }

    /**
     * Parses shell source.
     *
     * @param source The complete shell script text.
     * @returns The parsed script with exact source and AST inspection helpers.
     * @throws A {@link TypeError} if the script has invalid or unterminated shell syntax.
     *
     * @example Find command invocations.
     * ```ts
     * const script = await ShellScript.parse(source);
     * const calls = script.calls("app");
     * ```
     */
    public static async parse(source: string): Promise<ShellScript> {
        let ast: File;
        try {
            const parse = await shellProcessor();
            ast = await parse(source, {
                variant: LangVariant.LangBash,
                keepComments: true,
            });
        } catch (error) {
            throw parseError(error);
        }
        return new ShellScript(source, ast);
    }

    /**
     * Renders a value as a shell word.
     *
     * @param value The single-line value to encode.
     * @param quote The preferred quote style; an empty style writes unquoted
     * values when shell-safe and falls back to single quotes otherwise.
     * @returns A shell-safe word containing only the encoded value.
     * @throws A {@link TypeError} if the value contains a line break or NUL.
     *
     * @example Encode a value containing shell syntax.
     * ```ts
     * ShellScript.quote("gradient(a,b)"); // "'gradient(a,b)'"
     * ```
     */
    public static quote(value: string, quote: ShellQuote = ""): string {
        if (/[\r\n\0]/.test(value)) {
            throw new TypeError("Shell values cannot contain line breaks or NUL characters.");
        }
        if (quote === "'") return singleQuote(value);
        if (quote === '"') {
            return `"${value.replace(/[\\"$`]/g, "\\$&")}"`;
        }
        return SAFE_UNQUOTED_VALUE.test(value) ? value : singleQuote(value);
    }

    /**
     * Lists parsed command invocations in source order.
     *
     * @param name An optional command name or path basename to match.
     * @returns Matching calls; all static command calls when `name` is omitted.
     *
     * @example Select the last `app` invocation.
     * ```ts
     * const call = script.calls("app").at(-1);
     * ```
     */
    public calls(name?: string): readonly ShellCall[] {
        if (name === undefined) return this.callList;
        return this.callList.filter(
            (call) => call.name === name || call.name.endsWith(`/${name}`),
        );
    }

    /**
     * Finds the last array assignment with a given variable name.
     *
     * @param name The variable name.
     * @returns The matching array or `undefined` when it is absent.
     *
     * @example Read the elements of an options array.
     * ```ts
     * const elements = script.array("options")?.elements ?? [];
     * ```
     */
    public array(name: string): ShellArray | undefined {
        return this.arrayList.findLast((array) => array.name === name);
    }

    /**
     * Finds the UTF-16 source offset where the line containing `offset` begins.
     *
     * @param offset A UTF-16 source offset.
     * @returns The start offset of its line.
     *
     * @example Locate the line containing a closing parenthesis.
     * ```ts
     * const start = script.lineStart(array.close);
     * ```
     */
    public lineStart(offset: number): number {
        return this.lineStarts[this.lineIndex(offset)]!;
    }

    /**
     * Returns the leading spaces or tabs of the line containing `offset`.
     *
     * @param offset A UTF-16 source offset.
     * @returns The line's indentation.
     *
     * @example Reuse the indentation of an existing element.
     * ```ts
     * const indent = script.indentationAt(first.start);
     * ```
     */
    public indentationAt(offset: number): string {
        const text = this.lines[this.lineIndex(offset)]?.text ?? "";
        return /^[ \t]*/.exec(text)?.[0] ?? "";
    }

    /**
     * Returns the line ending used immediately before the line at `offset`.
     *
     * @param offset A UTF-16 source offset.
     * @returns The previous line's ending, the first ending in the file, or `\n`.
     *
     * @example Match CRLF when inserting a line before a closing parenthesis.
     * ```ts
     * const ending = script.lineEndingBefore(script.lineStart(array.close));
     * ```
     */
    public lineEndingBefore(offset: number): string {
        const previous = this.lines[this.lineIndex(offset) - 1]?.ending;
        return previous || this.lines.find((line) => line.ending)?.ending || "\n";
    }

    private lineIndex(offset: number): number {
        const clamped = Math.min(Math.max(offset, 0), this.source.length);
        let line = 0;
        while (
            line + 1 < this.lineStarts.length
            && clamped >= this.lineStarts[line + 1]!
        ) {
            line++;
        }
        return line;
    }
}

let processor: ReturnType<typeof getProcessor> | undefined;

async function shellProcessor(): Promise<ReturnType<typeof getProcessor>> {
    processor ??= getProcessor(readFileSync(wasmPath));
    await processor.init();
    return processor;
}

function decodeLiteral(raw: string): string {
    let value = "";
    for (let index = 0; index < raw.length; index++) {
        const char = raw[index]!;
        if (char === "\\" && index + 1 < raw.length) {
            value += raw[++index]!;
        } else {
            value += char;
        }
    }
    return value;
}

function decodeDoubleQuoted(quoted: DblQuoted): string {
    let value = "";
    for (const part of quoted.parts) {
        if (part.type !== "Lit") throw unsupported(part.type);
        const raw = part.value;
        for (let index = 0; index < raw.length; index++) {
            const char = raw[index]!;
            if (char === "\\") {
                const next = raw[index + 1];
                if (next !== undefined && '"\\$`'.includes(next)) {
                    value += next;
                    index++;
                    continue;
                }
            }
            value += char;
        }
    }
    return value;
}

function singleQuote(value: string): string {
    return `'${value.replaceAll("'", "'\\''")}'`;
}

function unsupported(type: string): TypeError {
    return new TypeError(`Unsupported shell expression '${type}' in static value.`);
}

function parseError(error: unknown): TypeError {
    const message = error instanceof Error ? error.message : String(error);
    if (/closing quote|EOF/i.test(message)) {
        return new TypeError(`Unterminated shell syntax: ${message}`);
    }
    return new TypeError(`Invalid shell script: ${message}`);
}

function lineStarts(lines: readonly SourceLine[]): number[] {
    const starts: number[] = [];
    let offset = 0;
    for (const line of lines) {
        starts.push(offset);
        offset += line.text.length + line.ending.length;
    }
    return starts;
}
