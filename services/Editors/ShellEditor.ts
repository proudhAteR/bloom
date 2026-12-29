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
        const text = this.decode(snapshot);
        const bom = text.startsWith("\uFEFF") ? "\uFEFF" : "";
        const lines = SourceLines.split(text.slice(bom.length));

        return new ShellContent(this.name(source, app), lines, snapshot, bom);
    }

    /**
     * Decodes the source with its byte order mark intact and reports the same
     * diagnostic across Bun versions. The original error is available as the cause.
     *
     * @param snapshot The original source bytes.
     * @returns The decoded source text.
     * @throws TypeError if the snapshot contains invalid UTF-8.
     */
    private decode(snapshot: ArrayBuffer): string {
        const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
        try {
            return decoder.decode(snapshot);
        } catch (error) {
            throw new TypeError("Shell configuration must contain valid UTF-8.", { cause: error });
        }
    }
}
