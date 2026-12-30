/**
 * A value paired with the name and location of its first declaration.
 *
 * @typeParam T The value stored by the registry. The readonly fields protect
 * the association between the name and value, while the value may be mutable.
 */
export interface Definition<T> {
    /** Literal key within the registry's scope. */
    readonly name: string;
    /** Original value supplied by the declaring source. */
    readonly value: T;
    /** File or inline location shown when another definition claims this name. */
    readonly origin: string;
}
