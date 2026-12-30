/** Maps seed names to source path templates. */
export type SeedMap = Readonly<Record<string, string>>;

/** Definitions supplied by one global or petal-specific source. */
export interface SeedSource {
    readonly seeds: SeedMap;
    readonly origin: string;
    readonly petal?: string;
}

/** Internal definitions materialized on the effective configuration only. */
export interface ComputedSource {
    readonly computed: SeedMap;
    readonly origin: string;
}

/** A registered path and its declaration context for diagnostics. */
export interface SeedDefinition {
    readonly name: string;
    readonly template: string;
    readonly origin: string;
    readonly petal?: string;
}

/** An absent selection needs no value. A broken selection fails only on dependent reads. */
export type ComputedAvailability =
    | { readonly state: "ready" }
    | { readonly state: "absent" }
    | { readonly state: "unavailable"; readonly reason: string };
