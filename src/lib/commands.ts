// The command palette's brain: what a typed line means. Pure and instant: the words for pages,
// stock sections, actions and settings are matched here in both languages (accents optional);
// only company names go to the search (the SEC list, no FMP quota). "msft valoración",
// "dcf msft", "seguir ko", "oscuro" and, on a stock page, just "insiders" all work.
import { statementOf, switchHref, symbolOf } from "./desk";
import type { DocKind } from "./filingDoc";
import { TICKER } from "./search";
import type { LineKey } from "./secFinancials";

/** How much to risk: the sizing in a stock's plan (My research). */
const SIZE_WORDS = ["tamano", "size", "sizing", "kelly", "calculadora", "calculator", "dimensionar"] as const;

/** A company's places. */
export const SECTIONS = {
  chart: { words: ["grafico", "chart", "precio", "price", "resumen", "overview", "cotizacion"], path: "" },
  highlights: { words: ["negocio", "business", "calidad", "quality", "ratios", "destacados", "highlights"], path: "?tab=numbers&view=highlights" },
  management: { words: ["gestion", "management", "direccion", "capital", "recompras", "buybacks", "roiic", "asignacion", "allocation", "dilucion", "dilution", "segmentos", "segments", "regiones", "regions", "promesas", "promises", "perspectivas", "outlook", "guidance"], path: "?tab=numbers&view=management" },
  income: { words: ["estados", "statements", "financials", "finanzas", "cuentas", "cifras", "numbers", "income", "resultados"], path: "?tab=numbers&view=income" },
  balance: { words: ["balance"], path: "?tab=numbers&view=balance" },
  cashflow: { words: ["flujo", "caja", "cash", "cashflow"], path: "?tab=numbers&view=cashflow" },
  comps: { words: ["comparables", "comps", "peers", "pares", "valoracion", "valuation"], path: "?tab=numbers&view=comps" },
  history: { words: ["historia", "history", "multiplos", "multiples"], path: "?tab=numbers&view=history" },
  dcf: { words: ["dcf", "descontado", "discounted", "expectativas", "expectations", "implied", "implicito"], path: "?tab=numbers&view=dcf" },
  compare: { words: ["comparar", "compare", "versus", "vs"], path: "?tab=numbers&view=compare" },
  watch: { words: ["vigilancia", "watch", "alertas", "alerts", "senales", "flags"], path: "?tab=filings&view=watch" },
  filings: { words: ["filings", "informes", "presentaciones", "sec", "noticias", "news", "comunicados", "releases"], path: "?tab=filings&view=filings" },
  insiders: { words: ["insiders", "directivos", "form4"], path: "?tab=filings&view=insiders" },
  institutions: { words: ["institutions", "institucionales", "instituciones", "13f", "holders", "tenedores", "inversores"], path: "?tab=filings&view=institutions" },
  research: { words: ["analisis", "research", "tesis", "thesis", "notas", "notes"], path: "?tab=research" },
  size: { words: SIZE_WORDS, path: "?tab=research#size" },
} as const;
export type SectionId = keyof typeof SECTIONS;

/** Reports by the names people give them; the newest of each opens in the reader. */
export const DOCS: Record<DocKind, readonly string[]> = {
  "10-K": ["10-k", "informe", "report", "lector", "reader", "leer", "read", "annual", "anual"],
  "10-Q": ["10-q", "quarterly", "trimestral"],
  release: ["press-release", "prensa", "press"],
  "8-K": ["8-k"],
  proxy: ["proxy", "junta"],
};
/** Names of several words, or with a space where the form has a dash, as one word of `DOCS`. */
const DOC_PHRASES: [RegExp, string][] = [
  [/\b(10|8)[ ]?([kq])\b/g, "$1-$2"],
  [/\b(press|earnings|results) release\b|\b(nota|comunicado) de (prensa|resultados)\b/g, "press-release"],
  [/\b(annual report|informe anual)\b/g, "10-k"],
  [/\b(quarterly report|informe trimestral)\b/g, "10-q"],
  [/\bdef[ -]?14a\b|\bproxy statement\b|\b(convocatoria|junta) de (junta|accionistas)\b|\b14a\b/g, "proxy"],
];

/** Lines of the statements people ask for by name; each opens on its latest figure. */
export const FIGURES = {
  revenue: ["revenue", "revenues", "sales", "ingresos", "ventas", "facturacion"],
  grossProfit: ["gross profit", "beneficio bruto"],
  operatingIncome: ["operating income", "operating profit", "ebit", "beneficio operativo", "resultado operativo"],
  netIncome: ["net income", "net profit", "beneficio neto", "ganancia neta"],
  epsDiluted: ["eps", "bpa", "earnings per share", "beneficio por accion"],
  researchDevelopment: ["r&d", "research and development", "i+d", "investigacion y desarrollo"],
  operatingCashFlow: ["operating cash flow", "flujo de caja operativo", "flujo operativo"],
  capex: ["capex", "capital expenditures"],
  freeCashFlow: ["free cash flow", "fcf", "flujo de caja libre", "flujo libre"],
  dividendsPaid: ["dividends", "dividendos"],
  inventory: ["inventory", "inventories", "inventario", "inventarios"],
  longTermDebt: ["debt", "long term debt", "long-term debt", "deuda"],
  totalAssets: ["total assets", "activos totales"],
  dilutedShares: ["diluted shares", "acciones diluidas"],
} as const satisfies Partial<Record<LineKey, readonly string[]>>;
export type FigureLine = keyof typeof FIGURES;

export const PAGES = {
  home: { words: ["inicio", "home", "portada", "posiciones", "positions", "holdings", "lista", "watchlist", "list", "favoritos", "empresas", "companies"], href: "/" },
  portfolio: { words: ["cartera", "portfolio", "riesgo", "risk", "volatilidad", "volatility", "var", "correlacion", "correlation", "montecarlo", "beta", "drawdown", "caida"], href: "/portfolio" },
  screener: { words: ["buscador", "screener", "filtrar", "filter", "screen"], href: "/screener" },
  research: { words: ["analisis", "research", "tesis", "theses", "cuaderno", "notebook"], href: "/" },
  methodology: { words: ["metodologia", "methodology", "como", "how", "calculamos"], href: "/methodology" },
  backtest: { words: ["backtest", "backtester", "backtesting", "estrategia", "strategy", "regla", "rule", "walk-forward", "walkforward"], href: "/backtest" },
} as const;
export type PageId = keyof typeof PAGES;


export const SETTINGS = {
  dark: { words: ["oscuro", "dark", "noche", "night", "tema", "theme"] },
  light: { words: ["claro", "light", "dia", "day", "tema", "theme"] },
  es: { words: ["espanol", "spanish", "es", "idioma", "language"] },
  en: { words: ["ingles", "english", "en", "idioma", "language"] },
} as const;
export type SettingId = keyof typeof SETTINGS;

/** The list of keyboard shortcuts. */
export const SHORTCUT_WORDS = ["atajos", "shortcuts", "teclado", "keyboard", "teclas", "keys", "ayuda", "help", "?"] as const;

const ACTIONS = {
  follow: ["seguir", "follow", "anadir", "add", "guardar", "save"],
  unfollow: ["dejar", "unfollow", "quitar", "remove", "eliminar"],
} as const;
type ActionId = keyof typeof ACTIONS;

export type Command =
  /** `keep`: no view was named, so the company opens in the one on screen. */
  | { type: "stock"; symbol: string; name?: string; section: SectionId; keep?: boolean }
  /** The newest report of a kind, in the reader beside the company. */
  | { type: "doc"; symbol: string; name?: string; doc: DocKind }
  /** A line of the statements, with its latest figure's filing. */
  | { type: "figure"; symbol: string; name?: string; line: FigureLine; quarterly?: true }
  | { type: "follow"; symbol: string; name?: string; on: boolean }
  | { type: "page"; page: PageId }
  | { type: "setting"; setting: SettingId }
  | { type: "shortcuts" };

export const MAX_ITEMS = 8;

/** Lower case, no accents, single spaces. */
export const normalize = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ");

/** A typed word matches a keyword when it's the whole keyword, or the start of it (three letters or more). */
const matches = (token: string, word: string) => token === word || (token.length >= 3 && word.startsWith(token));
const anyWord = (token: string, words: readonly string[]) => words.some((w) => matches(token, w));

export type CompanyCommand = Extract<Command, { type: "stock" | "doc" | "figure" }>;

/** The address a company's command opens, from the page on screen (`path` and `search` are its address). */
export function hrefFor(c: CompanyCommand, path = "", search = ""): string {
  if (c.type === "doc") {
    // The same company's page stays as it is and the report opens beside it; another opens on its filings.
    const here = symbolOf(path) === c.symbol && !path.endsWith("/report");
    const p = new URLSearchParams(here ? search : "tab=filings&view=filings");
    for (const k of ["s", "at"]) p.delete(k);
    p.set("doc", c.doc);
    return `/stock/${encodeURIComponent(c.symbol)}?${p.toString()}`;
  }
  if (c.type === "figure") return `/stock/${encodeURIComponent(c.symbol)}?tab=numbers&view=${statementOf(c.line)}${c.quarterly ? "&per=quarterly" : ""}&line=${c.line}`;
  if (c.keep) return switchHref(c.symbol, path, search);
  const s = encodeURIComponent(c.symbol);
  return `/stock/${s}${SECTIONS[c.section].path}`;
}

export interface Parsed {
  section: SectionId | null;
  action: ActionId | null;
  doc: DocKind | null;
  figure: FigureLine | null;
  /** The words left: a ticker or a company name. */
  rest: string;
  /** A lone word read as a section by its start ("dis" → DCF) that could also be a ticker (DIS). */
  alt?: string;
}

const exactly = (tok: string, words: readonly string[]) => words.includes(tok);
/** Little words that join the others ("dejar de seguir", "go to") and name nothing. */
const FILLER = new Set(["de", "del", "la", "el", "los", "las", "al", "of", "the", "to", "ir", "ver", "see", "open", "abrir"]);

/**
 * Splits a line into a section, report, figure or action keyword and the company part. Whole
 * keywords win over abbreviations, so "dis dcf" is Disney's DCF; one keyword of each kind at most.
 */
export function parse(q: string): Parsed {
  const { figure, rest: line } = figureIn(DOC_PHRASES.reduce((s, [from, to]) => s.replace(from, to), normalize(q)));
  const tokens = line.split(" ").filter(Boolean);
  // Alone, a little word may be a ticker (DE is Deere): it's filler only beside other words.
  const used = tokens.map((t) => FILLER.has(t) && tokens.some((o) => !FILLER.has(o)));
  let section: SectionId | null = null;
  let action: ActionId | null = null;
  let doc: DocKind | null = null;
  const docIds = Object.keys(DOCS) as DocKind[];
  const sectionIds = Object.keys(SECTIONS) as SectionId[];
  const actionIds = Object.keys(ACTIONS) as ActionId[];
  for (const exact of [true, false]) {
    const hit = (tok: string, words: readonly string[]) => (exact ? exactly(tok, words) : anyWord(tok, words));
    tokens.forEach((tok, i) => {
      if (used[i]) return;
      const a = actionIds.find((k) => hit(tok, ACTIONS[k]));
      if (a) {
        action ??= a; // "dejar de seguir": the first action word decides, the second is part of it
        used[i] = true;
      }
    });
    // Actions name no section, so beside one a word is only a section when typed in full:
    // "follow dis" follows Disney rather than opening a DCF.
    if (!exact && action) continue;
    tokens.forEach((tok, i) => {
      if (used[i] || doc) return;
      const d = docIds.find((k) => hit(tok, DOCS[k]));
      // Abbreviated, a word is a report only when no section starts the same way.
      if (!d || (!exact && sectionIds.some((k) => hit(tok, SECTIONS[k].words)))) return;
      doc = d;
      used[i] = true;
    });
    tokens.forEach((tok, i) => {
      if (used[i] || section || doc || figure) return;
      const s = sectionIds.find((k) => hit(tok, SECTIONS[k].words));
      if (s) {
        section = s;
        used[i] = true;
      }
    });
  }
  const rest = tokens.filter((_, i) => !used[i]).join(" ");
  const lone = tokens.length === 1 && !figure ? tokens[0] : null;
  const alt = !rest && lone && TICKER.test(lone.toUpperCase()) && lone.length <= 5 && !sectionIds.some((k) => exactly(lone, SECTIONS[k].words)) && !docIds.some((k) => exactly(lone, DOCS[k])) && !actionIds.some((k) => exactly(lone, ACTIONS[k])) ? lone : undefined;
  return { section, action, doc, figure, rest, alt };
}

/** The figure a line names ("msft net income"), its longest name first, and the words without it. */
function figureIn(line: string): { figure: FigureLine | null; rest: string } {
  const padded = ` ${line} `;
  const names = (Object.keys(FIGURES) as FigureLine[]).flatMap((k) => FIGURES[k].map((name) => ({ k, name }))).sort((a, b) => b.name.length - a.name.length);
  for (const { k, name } of names) if (padded.includes(` ${name} `)) return { figure: k, rest: padded.replace(` ${name} `, " ").trim() };
  return { figure: null, rest: line };
}

export interface Context {
  /** The stock on screen, if any: "dcf" alone then means its DCF. */
  symbol?: string;
  /** Recently viewed and followed stocks, for suggestions with nothing typed. */
  recent: string[];
  following: string[];
  /** Search results for the company part (empty while loading or when there's none). */
  results: { symbol: string; name: string }[];
}

/** The commands for a typed line, best first. */
export function commandsFor(q: string, ctx: Context): Command[] {
  const out: Command[] = [];
  const seen = new Set<string>();
  const push = (c: Command) => {
    const k = JSON.stringify("symbol" in c ? { ...c, name: undefined } : c);
    if (!seen.has(k) && out.length < MAX_ITEMS) {
      seen.add(k);
      out.push(c);
    }
  };
  const norm = normalize(q);

  if (!norm) {
    if (ctx.symbol) for (const s of ["income", "comps", "insiders", "research"] as const) push({ type: "stock", symbol: ctx.symbol, section: s });
    for (const s of ctx.recent.slice(0, 4)) push({ type: "stock", symbol: s, section: "chart", keep: true });
    for (const p of ["screener", "research", "portfolio"] as const) push({ type: "page", page: p });
    push({ type: "shortcuts" });
    return out;
  }

  const { section, action, doc, figure, rest, alt } = parse(q);
  /** What the line asks of a company: a figure, a report or a view, or just the company. */
  const asked = (symbol: string, name?: string): Command | null =>
    figure ? { type: "figure", symbol, name, line: figure, ...(doc === "10-Q" ? { quarterly: true as const } : {}) } : doc ? { type: "doc", symbol, name, doc } : section ? { type: "stock", symbol, name, section } : null;
  const tokens = norm.split(" ");

  // Pages and settings whose words cover everything typed. Typed in full ("dark", "lista"), they
  // come before a guessed ticker; abbreviated, after the stocks.
  const covers = (words: readonly string[]) => tokens.every((tok) => anyWord(tok, words));
  const whole = (words: readonly string[]) => tokens.every((tok) => exactly(tok, words));
  const others: { c: Command; exact: boolean }[] = [
    ...(Object.keys(PAGES) as PageId[]).filter((p) => covers(PAGES[p].words)).map((p) => ({ c: { type: "page", page: p } as Command, exact: whole(PAGES[p].words) })),
    ...(Object.keys(SETTINGS) as SettingId[]).filter((k) => covers(SETTINGS[k].words)).map((k) => ({ c: { type: "setting", setting: k } as Command, exact: whole(SETTINGS[k].words) })),
    ...(covers(SHORTCUT_WORDS) ? [{ c: { type: "shortcuts" } as Command, exact: whole(SHORTCUT_WORDS) }] : []),
  ];
  const found = ctx.results.some((r) => r.symbol === rest.toUpperCase());
  if (!found) for (const o of others) if (o.exact) push(o.c);

  // "dis" is Disney once the search has found it; until then (or without it) it may be the DCF.
  const other = alt ? { symbol: alt.toUpperCase(), name: ctx.results.find((r) => r.symbol === alt.toUpperCase())?.name } : null;
  const openOther = () => other && push({ type: "stock", ...other, section: "chart", keep: true });
  if (other?.name !== undefined) openOther();

  // A company was named: its section (or the view on screen), or the action on it.
  if (rest) {
    const symbols: { symbol: string; name?: string }[] = [];
    const typed = rest.toUpperCase();
    const known = [...ctx.following, ...ctx.recent];
    // A typed ticker opens at once, unless the search found companies and it isn't one of them ("coca").
    const isTicker = TICKER.test(typed) && !rest.includes(" ") && (ctx.results.length === 0 || found);
    if (isTicker) symbols.push({ symbol: typed, name: ctx.results.find((r) => r.symbol === typed)?.name });
    for (const r of ctx.results) symbols.push(r);
    // Followed and recent stocks first among equals: they're the likely ones.
    symbols.sort((a, b) => (a.symbol === typed ? -1 : b.symbol === typed ? 1 : 0) || +known.includes(b.symbol) - +known.includes(a.symbol));
    for (const s of symbols) {
      if (action) push({ type: "follow", symbol: s.symbol, name: s.name, on: action === "follow" });
      else push(asked(s.symbol, s.name) ?? { type: "stock", symbol: s.symbol, name: s.name, section: "chart", keep: true });
    }
  } else if (ctx.symbol && (action || asked(ctx.symbol))) {
    // Nothing but a section or an action: the stock on screen.
    if (action) push({ type: "follow", symbol: ctx.symbol, on: action === "follow" });
    else push(asked(ctx.symbol)!);
  }
  openOther();

  for (const o of others) push(o.c);
  return out;
}
