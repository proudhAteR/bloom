import type { BunFile } from "bun";
import { ShellContent } from "../../models/Contents/ShellContent";
import { SourceLines } from "../../models/SourceLines";
import { FileEditor } from "./FileEditor";

/**
 * Creates temporary working copies of annotated UTF-8 shell files.
 * The file is read as text without running the script or resolving commands.
 *
 * @example Edit a temporary copy and release it after use.
 * ```ts
 * const content = await new ShellEditor().clone("theme.sh");
 * try {
 *     content.set("family", "Example Mono");
 *     await content.apply(content.tmp);
 * } finally {
 *     await content.cleanup();
 * }
 * ```
 */
export class ShellEditor extends FileEditor<ShellContent> {
    /**
     * Captures the source once and validates it before the working file is created.
     *
     * @param source The annotated shell file.
     * @param app An optional name for the working copy.
     * @returns The editable lines and the exact source snapshot.
     * @throws If the source is unreadable, contains invalid UTF-8 or fails annotation validation.
     */
    protected override async parse(source: BunFile, app?: string): Promise<ShellContent> {
        const snapshot = await source.arrayBuffer();
        // Keep the BOM in the decoded text so it can be restored outside the first line.
        const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(snapshot);
        const bom = text.startsWith("\uFEFF") ? "\uFEFF" : "";
        const lines = SourceLines.split(text.slice(bom.length));

        return new ShellContent(this.name(source, app), lines, snapshot, bom);
    }
}
