import type { SeedResolver } from "../services/SeedResolver";
import type { JsonValue } from "./Contents/JsonContent";

/** Read-only view of computed values, ordinary configuration paths and scoped seeds. */
export class EffectiveConfig {
    public constructor(private readonly seeds: SeedResolver) { }

    /** Only mapping reads supply a petal name. Queries use the global context. */
    public read(path: string, petalName?: string): JsonValue | undefined {
        return this.seeds.readPath(path, petalName);
    }
}
