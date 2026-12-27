import { expect, it } from "vitest";
import { findLine } from "./findLine";

const lines = [
  { id: "segments:cloud", text: "Intelligent Cloud segment revenue", change: false },
  { id: "kpi:azure", text: "Azure revenue, growth Azure and other cloud services revenue crecimiento", change: true },
  { id: "kpi:ms-cloud", text: "Microsoft Cloud revenue, growth crecimiento", change: true },
  { id: "regions:latam", text: "América Latina Latin America region revenue ingresos", change: false },
  { id: "products:search", text: "Search advertising product revenue", change: false },
];
const id = (q: string) => findLine(q, lines);

it("finds the line a few words name", () => {
  expect(id("azure growth")).toEqual({ id: "kpi:azure", asChange: false });
  expect(id("azure")?.id).toBe("kpi:azure");
  expect(id("crecimiento de azure")?.id).toBe("kpi:azure");
  expect(id("intelligent cloud")).toEqual({ id: "segments:cloud", asChange: false });
  expect(id("america latina")?.id).toBe("regions:latam"); // accents don't matter
  expect(id("search ads")).toBeNull();
  expect(id("search adv")?.id).toBe("products:search");
});

it("reads an amount as change when growth is asked of it", () => {
  expect(id("latin america growth")).toEqual({ id: "regions:latam", asChange: true });
  expect(id("latin america")).toEqual({ id: "regions:latam", asChange: false });
});

it("says there's none rather than guess", () => {
  expect(id("oracle cloud")).toBeNull();
  expect(id("growth")).toBeNull();
  expect(id("")).toBeNull();
});
