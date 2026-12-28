import type { BunFile } from "bun";
import { BordersContent } from "../../models/Contents/BordersContent";
import { parseBordersConfig } from "../../utils/borders";
import { FileEditor } from "./FileEditor";

/** Creates working copies of JankyBorders configuration scripts. */
export class BordersEditor extends FileEditor<BordersContent> {
    /**
     * Parses a Borders script without writing a working file.
     *
     * @param source The `bordersrc` script to read.
     * @param app An optional name for the working copy.
     * @returns Content containing the parsed document and original source bytes.
     * @throws If the source cannot be read or has no supported active Borders
     * configuration.
     */
    protected override async parse(
        source: BunFile,
        app?: string,
    ): Promise<BordersContent> {
        const snapshot = await source.arrayBuffer();
        const text = new TextDecoder().decode(snapshot);
        const document = await parseBordersConfig(text);

        return new BordersContent(this.name(source, app), document, snapshot);
    }
}
