import { escapePath } from "dot-prop";
import { ConfigPathResolver } from "../services/ConfigPathResolver";
import { isRecord } from "../utils/validation";
import type { JsonContent, JsonValue } from "./Contents/JsonContent";

/**
 * Read-only view of Bloom's config with palettes combined and `theme.active` resolved.
 *
 * The view wraps a separate {@link JsonContent} document, so reads never modify
 * the persisted config. It also turns lookups that need a named but undefined
 * palette into actionable diagnostics while preserving missing-path behavior
 * for configs without a palette selection.
 */
export class EffectiveConfig {
    private readonly paths: ConfigPathResolver;

    public constructor(private readonly content: JsonContent) {
        this.paths = new ConfigPathResolver(content);
    }

    /**
     * Reads a static or interpolated config path from the effective view.
     *
     * When `petalName` is supplied, a leading `active_palette` path segment is a
     * petal-scoped macro for `theme.active.<petalName>`. For example, in a
     * petal named `ghostty`, `active_palette` reads `theme.active.ghostty` and
     * `active_palette.${theme.variant}` reads
     * `theme.active.ghostty.${theme.variant}`.
     *
     * @param path A static path or a path containing `${...}` references.
     * @param petalName Optional current petal name for the `active_palette` macro.
     * @returns The selected JSON value, or `undefined` for a missing static path.
     * @throws A {@link TypeError} if interpolation fails or a lookup needs a
     * named palette that is not defined.
     *
     * @example Read a variant from the active palette.
     * ```ts
     * const theme = effective.readPath("theme.active.zed.${theme.variant}");
     * ```
     */
    public readPath(path: string, petalName?: string): JsonValue | undefined {
        const resolvedPath = petalName === undefined ? path : this.petalPath(path, petalName);
        let value: JsonValue | undefined;
        try {
            value = this.paths.read(resolvedPath);
        } catch (error) {
            const missing = this.usesActivePalette(resolvedPath) ? this.activePaletteError() : undefined;
            if (missing) throw new TypeError(missing, { cause: error });
            throw error;
        }

        if (value === undefined && this.usesActivePalette(resolvedPath)) {
            const missing = this.activePaletteError();
            if (missing) throw new TypeError(missing);
        }

        return value;
    }

    /** Expands the petal-scoped `active_palette` macro to `theme.active.<petalName>`. */
    private petalPath(path: string, petalName: string): string {
        if (!petalName.trim()) return path;
        if (path === "active_palette") return `theme.active.${escapePath(petalName)}`;
        if (path.startsWith("active_palette.") || path.startsWith("active_palette[")) {
            return `theme.active.${escapePath(petalName)}${path.slice("active_palette".length)}`;
        }
        return path;
    }

    /**
     * Explains an active palette selection that does not name a defined palette.
     *
     * Empty or absent selections are allowed for configs that do not need an
     * active palette. Returns `undefined` when the selection is empty or resolves.
     */
    private activePaletteError(): string | undefined {
        const data = this.content.read();
        if (!isRecord(data) || !isRecord(data.theme)) return undefined;

        const selection = data.theme.palette;
        if (typeof selection !== "string" || selection === "") return undefined;

        const palettes = isRecord(data.palettes) ? data.palettes : {};
        if (Object.hasOwn(palettes, selection)) return undefined;

        const names = Object.keys(palettes).sort();
        const available = names.length
            ? `Defined palettes: ${names.join(", ")}.`
            : "No palettes are defined.";
        return `Active palette '${selection}' is not defined in 'palettes'. ${available}`;
    }

    /** Detects paths that require the computed active palette. */
    private usesActivePalette(path: string): boolean {
        return path === "theme.active"
            || path.startsWith("theme.active.")
            || path.startsWith("theme.active[")
            || path.startsWith("palettes.${theme.palette}");
    }
}
