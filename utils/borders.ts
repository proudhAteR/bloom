import {
    ShellScript,
    type ShellArray,
    type ShellQuote,
    type ShellWord,
} from "../models/ShellScript";

/** A Borders setting name and its decoded value. */
export interface BordersOption {
    key: string;
    value: string;
}

/** The quote character surrounding an existing option value, if any. */
export type BordersQuote = ShellQuote;

/** A parsed option together with the source span needed to update it in place. */
export interface BordersLocatedOption extends BordersOption {
    /** UTF-16 source offset of the complete `key=value` token. */
    start: number;
    /** UTF-16 source offset just after the complete `key=value` token. */
    end: number;
    /** Quote style used by the existing value. */
    quote: BordersQuote;
}

/** Where a missing option is inserted in the active Borders configuration. */
export interface BordersInsertion {
    /** UTF-16 source offset where the option text is inserted. */
    offset: number;
    /** Whether the new option occupies its own line before the target line. */
    separateLine: boolean;
    /** Indentation used when inserting a separate line. */
    indent: string;
    /** Line ending used when inserting a separate line. */
    ending: string;
}

/** Parsed shell source and the active Borders invocation's editable options. */
export interface BordersDocument {
    /** Exact source text, updated in place by {@link updateBordersOption}. */
    source: string;
    /** Active option occurrences in source order, including duplicates. */
    options: BordersLocatedOption[];
    /** Location used to append an option that is not present yet. */
    insertion: BordersInsertion;
}

/**
 * Parses a JankyBorders configuration script into editable options.
 *
 * Supported scripts configure `borders` either with a direct command such as
 * `borders style=round width=6.0` or through an array assignment passed as
 * `borders "${options[@]}"`. Comments and unrelated script text are ignored.
 * Values may be unquoted, single-quoted, or double-quoted; shell expansions
 * and line continuations are rejected when they contain dynamic expressions.
 *
 * @param source The complete `bordersrc` script text.
 * @returns The exact source, active options, and insertion target.
 * @throws If the script has no active `borders` command, references an unknown
 * array, uses shell syntax not supported by the static option reader, or has
 * invalid or unterminated shell syntax.
 *
 * @example Read the options from a standard `bordersrc`.
 * ```ts
 * const document = await parseBordersConfig(
 *     'options=(style=round width=6.0)\nborders "${options[@]}"\n',
 * );
 * // document.options -> [{ key: "style", value: "round", ... }, ...]
 * ```
 */
export async function parseBordersConfig(source: string): Promise<BordersDocument> {
    if (/\\\r?\n/.test(source)) {
        throw new TypeError(
            "Unsupported line continuation in the Borders config.",
        );
    }
    const script = await ShellScript.parse(source);
    const invocation = script.calls("borders").at(-1);
    if (!invocation) {
        throw new TypeError("No active Borders command found in the Borders config.");
    }

    const reference = invocation.args.length === 1
        ? invocation.args[0]!.arrayReference()
        : undefined;
    if (reference !== undefined) {
        const array = script.array(reference);
        if (!array) {
            throw new TypeError(
                `Borders references unknown options array '${reference}'.`,
            );
        }
        const options = array.elements.map(parseOption);
        return {
            source,
            options,
            insertion: arrayInsertion(script, array, options),
        };
    }

    if (invocation.args.some((arg) => arg.arrayReference() !== undefined)) {
        throw new TypeError(
            "Unsupported Borders invocation: an options array must be the only argument.",
        );
    }

    const options = invocation.args.map(parseOption);
    const anchor = invocation.args.at(-1) ?? invocation.command;
    return {
        source,
        options,
        insertion: {
            offset: anchor.end,
            separateLine: false,
            indent: "",
            ending: "",
        },
    };
}

/**
 * Applies one option edit to a parsed Borders document in place.
 *
 * Existing options are replaced at their exact source span, preserving keys,
 * spacing, comments, and quoting style. Missing options are appended to the
 * active options array or `borders` command using the document's insertion
 * target. Existing option and insertion offsets are shifted as needed so
 * multiple edits can be chained without reparsing.
 *
 * @param document The parsed document to edit.
 * @param key The option name to update or append.
 * @param value The single-line decoded value to render using shell quoting.
 * @throws If the value contains a line break or a NUL character.
 *
 * @example Append a missing option to an array-based config.
 * ```ts
 * const document = await parseBordersConfig('options=()\nborders "${options[@]}"\n');
 * updateBordersOption(document, "width", "6.0");
 * ```
 */
export function updateBordersOption(
    document: BordersDocument,
    key: string,
    value: string,
): void {
    if (/[\r\n\0]/.test(value)) {
        throw new TypeError(
            `Borders option '${key}' requires a single-line string.`,
        );
    }

    const source = document.source;
    const existing = document.options.findLastIndex((option) => option.key === key);
    if (existing >= 0) {
        const option = document.options[existing]!;
        const replacement = `${key}=${ShellScript.quote(value, option.quote)}`;
        const previousEnd = option.end;
        const delta = replacement.length - (option.end - option.start);
        document.source = source.slice(0, option.start)
            + replacement
            + source.slice(option.end);
        option.value = value;
        option.end = option.start + replacement.length;
        shiftOffsets(document, previousEnd, delta);
        return;
    }

    const token = `${key}=${ShellScript.quote(value, "")}`;
    const { offset, separateLine, indent, ending } = document.insertion;
    const inserted = separateLine ? indent + token + ending : (
        (offset === 0 || /[\s(]$/.test(source.slice(offset - 1, offset)) ? "" : " ")
        + token
    );
    const start = separateLine
        ? offset + indent.length
        : offset + inserted.length - token.length;

    document.source = source.slice(0, offset) + inserted + source.slice(offset);
    shiftOffsets(document, offset, inserted.length);
    document.insertion.offset = offset + inserted.length;
    document.options.push({
        key,
        value,
        start,
        end: start + token.length,
        quote: "",
    });
}

function parseOption(word: ShellWord): BordersLocatedOption {
    const option = word.assignment();
    if (!option) {
        throw new TypeError(`Unsupported Borders argument '${word.raw}'.`);
    }
    return {
        key: option.key,
        value: option.value,
        start: word.start,
        end: word.end,
        quote: option.quote,
    };
}

function arrayInsertion(
    script: ShellScript,
    array: ShellArray,
    options: readonly BordersLocatedOption[],
): BordersInsertion {
    const close = array.close;
    const lineStart = script.lineStart(close);
    const before = script.source.slice(lineStart, close);
    if (before.trim() !== "") {
        return {
            offset: close,
            separateLine: false,
            indent: "",
            ending: "",
        };
    }

    const last = options.at(-1);
    const indent = last
        ? script.indentationAt(last.start)
        : before + "\t";
    return {
        offset: lineStart,
        separateLine: true,
        indent,
        ending: script.lineEndingBefore(lineStart),
    };
}

function shiftOffsets(
    document: BordersDocument,
    threshold: number,
    delta: number,
): void {
    if (delta === 0) return;
    for (const option of document.options) {
        if (option.start >= threshold) {
            option.start += delta;
            option.end += delta;
        }
    }
    if (document.insertion.offset >= threshold) {
        document.insertion.offset += delta;
    }
}
