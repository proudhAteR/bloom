import { ShellTarget } from "./ShellTarget";
import type { ShellWord } from "./ShellWord";

/**
 * A standalone Bash variable whose editable span covers only its value.
 * For `FONT="Mono"`, the name and equals sign remain outside the edit.
 */
export class ShellVariable extends ShellTarget {
    public constructor(
        /** Case-sensitive variable name as declared in the script. */
        public readonly name: string,
        word: ShellWord,
    ) {
        super(word);
    }
}
