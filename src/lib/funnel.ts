// First-party measurement: a short list of named events (what people do in the app, never amounts
// or tickers they hold) and the funnel the product plan asks about: did people come back, add
// what they own, set an exit, turn alerts on, receive alerts and open them; and the path from
// following a stock to a fair value of their own and a plan. Pure and tested.

export const EVENT_NAMES = [
  "visit", // once per day per device
  "company_followed", // followed a stock (from its page or the command palette); never which one
  "position_added",
  "import_done", // retired with the broker import; kept so earlier rows still count
  "plan_saved", // the guided plan saved a watched thesis
  "fair_value_set", // a fair value typed on a hub row, or saved from the DCF (props: first, true the first time for that stock; from: "dcf")
  "alerts_push_on",
  "alerts_telegram_on", // retired with Telegram alerts; kept so earlier rows still count
  "alert_sent", // server side, per delivery
  "alert_opened", // a page opened from a notification or a Telegram button
  "company_switched", // moved to another company on the desk (props: by, "keys", "list" or "swipe")
  "line_charted", // charted a line above its table
  "line_compared", // put another company or line beside it
  "chart_saved", // kept a chart on a board
  "figure_opened", // opened a figure's filing beside the statements
  "filing_read", // opened a report beside the page
  "figure_in_filing", // opened a figure, or what management said about it, at its place in the filing
  "filing_searched", // looked for words inside a filing; never which ones
  "filing_found", // opened a report from the command palette
] as const;
export type EventName = (typeof EVENT_NAMES)[number];
export const isEventName = (v: unknown): v is EventName => typeof v === "string" && (EVENT_NAMES as readonly string[]).includes(v);

/** Only small, non-identifying properties are kept (a channel, a count). */
export function cleanProps(raw: unknown): Record<string, string | number | boolean> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>).slice(0, 5)) {
    if (!/^[a-z][a-zA-Z]{0,19}$/.test(k)) continue;
    if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
    else if (typeof v === "boolean") out[k] = v;
    else if (typeof v === "string" && /^[a-z_]{1,20}$/.test(v)) out[k] = v;
  }
  return out;
}

export interface EventRow {
  owner: string;
  name: EventName;
  at: string;
}

export const FUNNEL_STEPS = ["visit", "position", "exit", "alertsOn", "alertSent", "alertOpened"] as const;
export type FunnelStep = (typeof FUNNEL_STEPS)[number];

/** From following to your own work: followed a stock, then set a fair value on the hub, then saved a guided plan. */
export const PATH_STEPS = ["followed", "fairValue", "plan"] as const;
export type PathStep = (typeof PATH_STEPS)[number];

/** What the desk is for: moving between companies without losing the view, and reading the filing behind a figure. */
export const DESK_TASKS = ["line_charted", "line_compared", "chart_saved", "company_switched", "figure_opened", "figure_in_filing", "filing_read", "filing_found", "filing_searched"] as const satisfies readonly EventName[];
export type DeskTask = (typeof DESK_TASKS)[number];

export interface Funnel {
  people: number;
  active7: number;
  active30: number;
  /** How many people reached each step at least once. */
  steps: Record<FunnelStep, number>;
  /** Nested: each step counts only people who also did the ones before it. */
  path: Record<PathStep, number>;
  /** How many people did each of the desk's tasks, and how many times in all. */
  desk: Record<DeskTask, { people: number; times: number }>;
  /** People whose first visit was 14+ days ago, and how many of them came back in days 7–14 after it. */
  week2: { eligible: number; returned: number };
}

const DAY = 86_400_000;

export function funnel(rows: EventRow[], now: Date): Funnel {
  const by = new Map<string, EventRow[]>();
  for (const r of rows) by.set(r.owner, [...(by.get(r.owner) ?? []), r]);
  const t = now.getTime();
  const has = (list: EventRow[], ...names: EventName[]) => list.some((r) => names.includes(r.name));
  const steps: Record<FunnelStep, number> = { visit: 0, position: 0, exit: 0, alertsOn: 0, alertSent: 0, alertOpened: 0 };
  const path: Record<PathStep, number> = { followed: 0, fairValue: 0, plan: 0 };
  const desk = Object.fromEntries(DESK_TASKS.map((k) => [k, { people: 0, times: 0 }])) as Funnel["desk"];
  let active7 = 0;
  let active30 = 0;
  const week2 = { eligible: 0, returned: 0 };
  for (const list of by.values()) {
    const times = list.map((r) => Date.parse(r.at)).sort((a, b) => a - b);
    const last = times.at(-1)!;
    if (t - last <= 7 * DAY) active7++;
    if (t - last <= 30 * DAY) active30++;
    if (has(list, "visit")) steps.visit++;
    if (has(list, "position_added", "import_done")) steps.position++;
    if (has(list, "plan_saved")) steps.exit++;
    if (has(list, "alerts_push_on", "alerts_telegram_on")) steps.alertsOn++;
    if (has(list, "alert_sent")) steps.alertSent++;
    if (has(list, "alert_opened")) steps.alertOpened++;
    if (has(list, "company_followed")) {
      path.followed++;
      if (has(list, "fair_value_set")) {
        path.fairValue++;
        if (has(list, "plan_saved")) path.plan++;
      }
    }
    for (const k of DESK_TASKS) {
      const times = list.filter((r) => r.name === k).length;
      if (times > 0) desk[k].people++;
      desk[k].times += times;
    }
    const visits = list.filter((r) => r.name === "visit").map((r) => Date.parse(r.at)).sort((a, b) => a - b);
    const first = visits[0];
    if (first !== undefined && t - first >= 14 * DAY) {
      week2.eligible++;
      if (visits.some((v) => v - first >= 7 * DAY && v - first < 14 * DAY)) week2.returned++;
    }
  }
  return { people: by.size, active7, active30, steps, path, desk, week2 };
}
