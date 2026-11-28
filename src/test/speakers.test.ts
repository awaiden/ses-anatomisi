import { describe, expect, it } from "vitest";
import { parseLyricsScript } from "../lib/phonetics";

const base = [{ id: "spk_1", name: "KONUŞMACI 1", color: "#E86B43" }];

describe("lyrics are never turned into speakers", () => {
  it.each([
    ["[ 00:04.43 ] Merhaba dünya"],
    ["[00:04:43] Merhaba dünya"],
    ["00:04.43 Merhaba dünya"],
    ["[Nakarat]\nMerhaba dünya"],
    ["[Verse 2]\nMerhaba dünya"],
    ["[x2]\nMerhaba dünya"],
    ["[Müzik]\nMerhaba dünya"],
    ["[bu satır çok uzun bir şarkı sözüdür]\nMerhaba dünya"],
    ["2024: Merhaba dünya"],
  ])("keeps a single speaker for %j", (raw) => {
    const [words, speakers] = parseLyricsScript(raw, base);
    expect(speakers.map((s) => s.name)).toEqual(["KONUŞMACI 1"]);
    expect(words.map((w) => w.text)).toContain("Merhaba");
    expect(words.map((w) => w.text)).toContain("dünya");
  });

  it("still creates real speakers from [NAME] headers, capped at four", () => {
    const raw = ["[A1]", "bir", "[B2]", "iki", "[C3]", "üç", "[D4]", "dört", "[E5]", "beş"].join("\n");
    const [, speakers] = parseLyricsScript(raw, base);
    expect(speakers.length).toBe(4);
    expect(speakers[1].name).toBe("A1");
  });
});
