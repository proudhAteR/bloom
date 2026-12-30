import { parsePath } from "dot-prop";
import type { JsonContent, JsonValue } from "../models/Contents/JsonContent";
import type { ComputedSource, SeedDefinition, SeedSource } from "../models/Seed";
import { isNonEmptyString, isRecord } from "../utils/validation";
import { ConfigPathResolver } from "./ConfigPathResolver";

interface RegisteredSeed extends SeedDefinition {
    readonly references: readonly string[];
}

type Registry = Map<string, RegisteredSeed>;

/**
 * Resolves one leading seed per read. Definitions belong to one effective view.
 * Petal context belongs to an individual read and is never saved on the resolver.
 */
export class SeedResolver {
    private readonly paths: ConfigPathResolver;
    private readonly globals: Registry = new Map();
    private readonly locals = new Map<string, Registry>();
    private readonly computed: Registry = new Map();

    /** Supply an effective clone, since materialize() writes computed values to it. */
    public constructor(
        private readonly config: JsonContent,
        sources: readonly SeedSource[] = [],
        computedSources: readonly ComputedSource[] = [],
    ) {
        this.paths = new ConfigPathResolver(config);
        for (const source of sources) this.register(source);
        for (const source of computedSources) this.register(source);
        this.validateReferences();
    }

    /** Populate computed destinations once, without aliasing objects from the source. */
    public materialize(): void {
        for (const { name, template, origin } of this.computed.values()) {
            if (this.config.read(name) !== undefined) {
                throw new TypeError(`Computed path '${name}' from '${origin}' is already defined.`);
            }

            const value = this.paths.read(template);
            if (value !== undefined && typeof value !== "function") this.config.set(name, structuredClone(value));
        }
    }

    /** Context-free reads skip local seeds and definitions requiring a petal. */
    public readPath(path: string, petalName?: string): JsonValue | undefined {
        const name = this.leadingName(path);
        const seed = name ? this.find(name, petalName) : undefined;
        if (!seed) return this.paths.read(path);

        const { references } = seed;
        if (!petalName?.trim() && references.includes("petal.name")) return this.paths.read(path);

        try {
            return this.readSeed(seed, path.slice(seed.name.length), petalName);
        } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            throw new TypeError(
                `Seed '${seed.name}' from '${seed.origin}' using '${seed.template}': ${reason}`,
                { cause: error },
            );
        }
    }

    private readSeed(seed: RegisteredSeed, suffix: string, petalName?: string): JsonValue | undefined {
        const target = this.paths.expand(seed.template, { petalName });
        const value = this.paths.readConcrete(target);
        if (value === undefined && seed.references.some(ref => ref !== "petal.name")) {
            throw new TypeError(`Bloom config path '${target}' resolved from '${seed.template}' does not exist.`);
        }
        if (value === undefined || !suffix) return value;

        // Only the definition has petal context. Suffix selectors always read the config root.
        const resolved = target + this.paths.expand(suffix);
        const result = this.paths.readConcrete(resolved);
        if (result === undefined && this.paths.references(suffix).length > 0) {
            throw new TypeError(`Bloom config path '${resolved}' does not exist.`);
        }
        return result;
    }

    private leadingName(path: string): string | undefined {
        return /^[A-Za-z_][A-Za-z0-9_]*(?=\.|\[|$)/.exec(path)?.[0];
    }

    private find(name: string, petal?: string): RegisteredSeed | undefined {
        const local = petal === undefined ? undefined : this.locals.get(petal)?.get(name);
        return local ?? this.globals.get(name);
    }

    private localRegistry(petal: string): Registry {
        let registry = this.locals.get(petal);
        if (!registry) {
            registry = new Map();
            this.locals.set(petal, registry);
        }
        return registry;
    }

    private register(source: SeedSource | ComputedSource): void {
        const computed = "computed" in source;
        const definitions = computed ? source.computed : source.seeds;
        const petal = computed ? undefined : source.petal;
        const { origin } = source;
        if (!isRecord(definitions)) throw new TypeError(`Expected a definition map in '${origin}'.`);
        if (petal !== undefined && !isNonEmptyString(petal)) {
            throw new TypeError(`Expected a nonblank petal name in '${origin}'.`);
        }

        const registry = computed ? this.computed : petal === undefined ? this.globals : this.localRegistry(petal);
        const kind = computed ? "computed path" : "seed";
        for (const [name, template] of Object.entries(definitions)) {
            const existing = registry.get(name);
            if (existing) {
                throw new TypeError(`Duplicate ${kind} '${name}' in '${existing.origin}' and '${origin}'.`);
            }

            try {
                if (!computed && this.leadingName(name) !== name) {
                    throw new TypeError("Expected a simple identifier.");
                }
                const segments = parsePath(name);
                if (!name.trim() || segments.length === 0 || segments.includes("") || name.includes("${")) {
                    throw new TypeError("Invalid or unsafe destination name.");
                }
                if (!isNonEmptyString(template)) throw new TypeError("Expected a nonblank source path.");
                const references = Object.freeze(this.paths.references(template));
                registry.set(name, Object.freeze({ name, template, origin, petal, references }));
            } catch (error) {
                const reason = error instanceof Error ? error.message : String(error);
                throw new TypeError(`Invalid ${kind} '${name}' in '${origin}': ${reason}`, { cause: error });
            }
        }
    }

    /** Reject chains after registration so the result is independent of declaration order. */
    private validateReferences(): void {
        for (const registry of [this.globals, this.computed, ...this.locals.values()]) {
            for (const { name, template, origin, petal } of registry.values()) {
                const target = this.leadingName(template);
                if (target && this.find(target, petal)) {
                    throw new TypeError(`Definition '${name}' in '${origin}' cannot reference seed '${target}'.`);
                }
            }
        }
    }
}
