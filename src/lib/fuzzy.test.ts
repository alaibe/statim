import { search } from "./fuzzy";

const same = (name: string) => name;
const spans = (label: string, query: string) =>
  search([label], same, query).hits[0]?.spans.map(([start, end]) => label.slice(start, end));
const found = (names: string[], query: string) => {
  const { hits, near } = search(names, same, query);
  return { names: hits.map((hit) => hit.item), near };
};

describe("search", () => {
  it("finds a name typed without its separators, or by any part of it", () => {
    expect(spans("team_gen", "teamgen")).toEqual(["team_gen"]);
    expect(spans("team_gene", "gene")).toEqual(["gene"]);
    expect(spans("Team-Gen", "team gen")).toEqual(["Team-Gen"]);
  });

  it("takes letters in order with gaps, and words in any order", () => {
    expect(spans("team_gen", "tmgn")).toEqual(["t", "m_g", "n"]);
    expect(spans("Open settings", "settings open")).toEqual(["Open settings"]);
  });

  it("ignores case and accents", () => {
    expect(spans("Café Zoë", "zoe CAFE")).toEqual(["Café Zoë"]);
  });

  it("picks word starts over letters inside words", () => {
    expect(spans("go to settings", "gts")).toEqual(["g", "t", "s"]);
  });

  it("ranks a run of letters above the same letters scattered", () => {
    expect(found(["garden scene", "team_gene"], "gene")).toEqual({ names: ["team_gene", "garden scene"], near: false });
  });

  it("offers the nearest name when none matches, within a typo for every three letters", () => {
    const names = ["Export chat", "team_gen", "Settings"];
    expect(found(names, "exprot")).toEqual({ names: ["Export chat"], near: true });
    expect(found(names, "teamgne")).toEqual({ names: ["team_gen"], near: true });
    expect(found(names, "settinggs")).toEqual({ names: ["Settings"], near: true });
    expect(found(names, "sexxings")).toEqual({ names: ["Settings"], near: true });
    expect(found(names, "zebra")).toEqual({ names: [], near: false });
    expect(found(names, "tx")).toEqual({ names: [], near: false });
  });

  it("finds nothing for a query without letters or digits", () => {
    expect(found(["team_gen"], "_")).toEqual({ names: [], near: false });
  });
});
