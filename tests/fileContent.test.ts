import { describe, expect, test } from "bun:test";
import { GhosttyContent } from "../models/Contents/GhosttyContent";
import { JsonContent } from "../models/Contents/JsonContent";
import { TomlContent } from "../models/Contents/TomlContent";
import { parseGhosttyConfig } from "../utils/ghostty";

describe("FileContent data compatibility", () => {
    test("JSON, TOML and Ghostty retain writable, enumerable data fields", () => {
        const json = new JsonContent("json", {}, new ArrayBuffer(0));
        const toml = new TomlContent("toml", {}, new ArrayBuffer(0));
        const ghostty = new GhosttyContent("ghostty", [], new ArrayBuffer(0));

        json.data = { color: "blue" };
        toml.data = { color: "blue" };
        ghostty.data = parseGhosttyConfig("color = blue\n");

        expect(json.read("color")).toBe("blue");
        expect(toml.read("color")).toBe("blue");
        expect(ghostty.read("color")).toBe("blue");
        for (const content of [json, toml, ghostty]) {
            expect({ ...content }.data).toBe(content.read());
        }
    });
});
