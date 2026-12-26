import { expect, it } from "vitest";
import { annualReportFile, currentReportFiles, parseIndex } from "./filingFiles";

const row = (name: string, type: string, href = `/Archives/edgar/data/1/${name}`) => `<tr><td scope="row">1</td><td scope="row">desc</td><td scope="row"><a href="${href}">${name}</a></td><td scope="row">${type}</td><td scope="row">1</td></tr>`;
const index = `<table class="tableFile" summary="Document Format Files"><tr><th>Seq</th></tr>
${row("k.htm", "8-K", "/ix?doc=/Archives/edgar/data/1/k.htm")}${row("ex99-1.htm", "EX-99.1")}${row("ex99-2.htm", "EX-99.2")}${row("ex10.htm", "EX-10.1")}${row("logo.jpg", "GRAPHIC")}
</table><table summary="Data Files">${row("x.xsd", "EX-101.SCH")}</table>`;

it("lists a filing's documents from its index page, and what to read with the form", () => {
  const files = parseIndex(index);
  expect(files).toEqual([{ name: "k.htm", type: "8-K" }, { name: "ex99-1.htm", type: "EX-99.1" }, { name: "ex99-2.htm", type: "EX-99.2" }, { name: "ex10.htm", type: "EX-10.1" }]);
  expect(currentReportFiles(files, files[0]).map((f) => f.name)).toEqual(["ex99-1.htm", "ex99-2.htm", "k.htm"]);
  expect(annualReportFile(files)).toBeNull();
  expect(annualReportFile([{ name: "ar.htm", type: "EX-13" }])?.name).toBe("ar.htm");
  expect(parseIndex("<html>down for maintenance</html>")).toEqual([]);
});
