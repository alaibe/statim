import { filterPalette, type PaletteEntry, type PaletteGroup } from "./command-palette";

const entry = (label: string, kind: PaletteEntry["kind"] = "item"): PaletteEntry => ({
  id: label,
  label,
  kind,
  run: () => {},
});
const labels = ({ groups }: { groups: PaletteGroup[] }) => groups.map((g) => [g.label, g.entries.map((e) => e.label)]);

describe("filterPalette", () => {
  const groups: PaletteGroup[] = [
    { label: "Chats", entries: [entry("Sam's testing things"), entry("team_gen"), entry("Alice")] },
    { label: "Go to", entries: [entry("Settings", "place"), entry("Chats", "place")] },
  ];

  it("keeps the given order when nothing is typed", () => {
    expect(filterPalette(groups, " ")).toEqual({ groups, spans: new Map(), missed: false });
  });

  it("ranks entries and puts the group with the best one first", () => {
    expect(labels(filterPalette(groups, "settings"))).toEqual([
      ["Go to", ["Settings"]],
      ["Chats", ["Sam's testing things"]],
    ]);
    const teamgen = filterPalette(groups, "teamgen");
    expect(labels(teamgen)).toEqual([["Chats", ["team_gen"]]]);
    expect(teamgen.spans.get(groups[0].entries[1])).toEqual([[0, 8]]);
  });

  it("limits # to items and > to actions and places", () => {
    expect(labels(filterPalette(groups, "#set"))).toEqual([["Chats", ["Sam's testing things"]]]);
    expect(labels(filterPalette(groups, ">set"))).toEqual([["Go to", ["Settings"]]]);
  });

  it("offers the closest name when nothing matches, within a typo for every three letters", () => {
    const near = filterPalette(groups, "teamgne");
    expect([labels(near), near.missed]).toEqual([[["Chats", ["team_gen"]]], true]);
    expect(labels(filterPalette(groups, ">setitngs"))).toEqual([["Go to", ["Settings"]]]);
    expect(filterPalette(groups, "zebra").groups).toEqual([]);
  });
});
