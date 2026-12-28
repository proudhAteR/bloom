import { SourceLines, type SourceLine } from "../models/SourceLines";

export type GhosttyLine = SourceLine & (
    | { kind: "assignment"; key: string; value: string; }
    | { kind: "comment" | "blank" | "other"; }
);

/** Identifies assignments without changing the source or collapsing repeated keys. */
export function parseGhosttyConfig(source: string): GhosttyLine[] {
    return SourceLines.split(source).map(({ text, ending }) => parseLine(text, ending));
}

function parseLine(text: string, ending: string): GhosttyLine {
    const line = { text, ending };
    const trimmed = text.trim();

    if (!trimmed) return { ...line, kind: "blank" };
    if (trimmed.startsWith("#")) return { ...line, kind: "comment" };

    const separator = trimmed.indexOf("=");
    if (separator <= 0) return { ...line, kind: "other" };

    return {
        ...line,
        kind: "assignment",
        key: trimmed.slice(0, separator).trimEnd(),
        value: trimmed.slice(separator + 1).trimStart(),
    };
}
