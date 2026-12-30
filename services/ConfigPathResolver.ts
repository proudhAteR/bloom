import { escapePath } from "dot-prop";
import type { JsonContent, JsonValue } from "../models/Contents/JsonContent";

/** Only definition templates receive a context. Ordinary paths use config keys. */
export interface PathContext {
    readonly petalName?: string;
}

/**
 * Resolves paths against one in-memory configuration. Each placeholder selects
 * a literal key or numeric index. Returned values are never interpolated.
 */
export class ConfigPathResolver {
    public constructor(private readonly config: JsonContent) { }

    /** Missing static paths return undefined. An unresolved interpolated path is an error. */
    public read(template: string, context?: PathContext): JsonValue | undefined {
        if (!template.includes("${")) return this.config.read(template);

        const path = this.expand(template, context);
        const value = this.lookup(path, template);
        if (value === undefined) {
            throw new TypeError(`Bloom config path '${path}' resolved from '${template}' does not exist.`);
        }
        return value;
    }

    /** Read an already expanded path without parsing inserted key text as placeholders. */
    public readConcrete(path: string): JsonValue | undefined {
        const value = this.config.read(path);
        return typeof value === "function" ? undefined : value;
    }

    /** Expand once, escaping dots, brackets and backslashes in each selected key. */
    public expand(template: string, context?: PathContext): string {
        return this.interpolate(template, key => this.resolveReference(key, template, context));
    }

    /** Inspect a definition without looking up its selectors or requiring a petal. */
    public references(template: string): string[] {
        const references: string[] = [];
        this.interpolate(template, key => {
            references.push(key);
            return "";
        });
        return references;
    }

    /** Share placeholder parsing between definition validation and actual reads. */
    private interpolate(template: string, resolve: (key: string) => string): string {
        if (!template.includes("${")) return template;

        return template.replace(/\\\$\{[^{}]*\}|\$\{([^{}]*)\}|[{}]/g, (token, key?: string) => {
            if (token.startsWith("\\")) return token;
            const reference = key?.trim();
            if (!reference) throw new TypeError(`Malformed placeholder in '${template}'.`);
            return resolve(reference);
        });
    }

    private resolveReference(reference: string, template: string, context?: PathContext): string {
        if (context !== undefined && reference === "petal.name") {
            if (!context.petalName?.trim()) throw new TypeError(`Missing petal context in '${template}'.`);
            return escapePath(context.petalName);
        }

        const selector = this.lookup(reference, template);
        if (selector === undefined) {
            throw new TypeError(`Missing reference '${reference}' in '${template}'.`);
        }
        if (typeof selector === "number" && Number.isSafeInteger(selector) && selector >= 0) {
            return String(selector);
        }
        if (typeof selector !== "string" || !selector.trim()) {
            throw new TypeError(
                `Reference '${reference}' in '${template}' must be a nonblank string or a nonnegative integer.`,
            );
        }
        if (selector.includes("${")) {
            throw new TypeError(`Recursive interpolation through '${reference}' in '${template}' is not supported.`);
        }
        return escapePath(selector);
    }

    private lookup(path: string, template: string): JsonValue | undefined {
        try {
            return this.readConcrete(path);
        } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            throw new TypeError(`Invalid path '${path}' in '${template}'. ${reason}`, { cause: error });
        }
    }
}
