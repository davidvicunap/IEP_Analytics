// The filing reader's payloads: types only, safe to import from the browser.
import type { DocKind, FilingDoc } from "./filingDoc";
import type { RiskDiff } from "./riskChanges";
import type { Filing } from "./filingsShared";

export interface DocPayload {
  symbol: string;
  cik: number;
  name: string;
  filing: Filing;
  kind: DocKind | null;
  /** The other reports filed with this one (a quarter's press release and its 10-Q), this one included. */
  event: Filing[];
  /** The same report of other periods, newest first, this one included. */
  versions: Filing[];
  doc: FilingDoc;
}

/** This year's risk titles against the 10-K before, or why there is no comparison. */
export type RisksPayload = { prior: Filing; diff: RiskDiff } | { note: "noPrior" | "noTitles" };
