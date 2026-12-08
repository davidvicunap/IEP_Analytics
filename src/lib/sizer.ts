// The position-size calculator: how many shares a rule gives, from the account, an entry, a stop
// (a price you choose, or n average true ranges from the entry) and how much of the account you
// accept to lose if the stop is reached (a fixed share, or a fraction of Kelly). Pure; the
// formulas are quant/sizing.ts. It sizes an idea; it never says whether to trade it.
import { atrStop, fixedFractional, kellyFraction, type SizeResult } from "./quant/sizing";
import type { Direction } from "./thesis";
import type { ClosedTrade } from "./trades";

export const KELLY_MULTIPLES = [1, 0.5, 0.25] as const;
export type KellyMultiple = (typeof KELLY_MULTIPLES)[number];
/** Half-Kelly: about three quarters of full Kelly's growth with half its swings (Thorp 2006). */
export const DEFAULT_KELLY: KellyMultiple = 0.5;
export const DEFAULT_ATR_MULTIPLE = 2;
/** Your own record counts once it has this many closed trades; fewer say little about the odds. */
export const MIN_TRADES = 20;
/** Above this share of the account at risk on one idea, Kelly is shown with a warning. */
export const KELLY_WARN = 0.25;
/** A position worth more than this share of the account is said to be concentrated. */
export const CONCENTRATED = 0.25;

export type StopRule = { kind: "price"; price: number | null } | { kind: "atr"; atr: number | null; multiple: number | null };
export type RiskRule = { kind: "fixed"; pct: number | null } | { kind: "kelly"; winRate: number | null; payoff: number | null; multiple: KellyMultiple };

export interface SizerInput {
  /** In US dollars, like the prices. */
  account: number | null;
  entry: number | null;
  direction: Direction;
  stop: StopRule;
  risk: RiskRule;
  /** The broker sells fractions of a share (sizes round down to thousandths, else to whole shares). */
  fractions: boolean;
  /** The plan's target, when it has one: what the size would gain there. */
  target?: number | null;
}

/** Which input is missing or out of range; the calculator marks that field and says why. */
export type SizerIssue = "account" | "entry" | "stop" | "stopSide" | "atr" | "multiple" | "pct" | "winRate" | "payoff";

export interface Sized {
  stop: number;
  /** The share of the account that would be lost if the stop is reached. */
  riskFraction: number;
  /** Full Kelly and the fraction used, when sizing by Kelly. */
  kelly: { full: number; chosen: number } | null;
  size: SizeResult;
  /** Kelly at the chosen fraction puts more than KELLY_WARN of the account at risk. */
  kellyHigh: boolean;
  /** The position is worth more than CONCENTRATED of the account. */
  concentrated: boolean;
  /** At the target, when it lies on the gaining side: the money gained and its multiple of the money at risk. */
  reward: { money: number; ratio: number } | null;
}

export type SizerOutcome =
  | { ok: true; value: Sized }
  | { ok: false; issues: SizerIssue[] }
  /** Kelly is zero or negative: with these odds the rule sizes nothing. */
  | { ok: false; noEdge: true; kelly: number; issues: [] };

const pos = (v: number | null): v is number => v !== null && Number.isFinite(v) && v > 0;
const side = (d: Direction) => (d === "up" ? "long" : "short");

export function sizePosition(input: SizerInput): SizerOutcome {
  const issues: SizerIssue[] = [];
  if (!pos(input.account)) issues.push("account");
  if (!pos(input.entry)) issues.push("entry");

  let stop: number | null = null;
  if (input.stop.kind === "price") {
    if (!pos(input.stop.price)) issues.push("stop");
    else stop = input.stop.price;
  } else {
    const { atr, multiple } = input.stop;
    if (!pos(atr)) issues.push("atr");
    if (!pos(multiple) || multiple > 10) issues.push("multiple");
    if (pos(atr) && pos(multiple) && multiple <= 10 && pos(input.entry)) {
      const s = atrStop(input.entry, atr, multiple, side(input.direction));
      if (s.ok) stop = Math.round(s.value * 100) / 100;
      else issues.push("multiple"); // n ATRs below the entry reach zero
    }
  }
  if (stop !== null && pos(input.entry) && (input.direction === "up" ? stop >= input.entry : stop <= input.entry)) issues.push("stopSide");

  let riskFraction: number | null = null;
  let kelly: Sized["kelly"] = null;
  if (input.risk.kind === "fixed") {
    const { pct } = input.risk;
    if (!pos(pct) || pct > 1) issues.push("pct");
    else riskFraction = pct;
  } else {
    const { winRate, payoff, multiple } = input.risk;
    if (winRate === null || !(winRate > 0 && winRate < 1)) issues.push("winRate");
    if (!pos(payoff)) issues.push("payoff");
    if (winRate !== null && winRate > 0 && winRate < 1 && pos(payoff)) {
      const full = kellyFraction(winRate, payoff);
      if (full.ok) {
        if (full.value <= 0 && !issues.length) return { ok: false, noEdge: true, kelly: full.value, issues: [] };
        kelly = { full: full.value, chosen: full.value * multiple };
        riskFraction = kelly.chosen;
      }
    }
  }

  if (issues.length || stop === null || riskFraction === null) return { ok: false, issues };
  const size = fixedFractional({ account: input.account!, riskFraction, entry: input.entry!, stop, direction: side(input.direction), step: input.fractions ? 0.001 : 1 });
  if (!size.ok) return { ok: false, issues: ["stopSide"] };
  const t = input.target;
  const gain = pos(t ?? null) ? (input.direction === "up" ? t! - input.entry! : input.entry! - t!) : null;
  const reward = gain !== null && gain > 0 ? { money: Math.round(size.value.shares * gain * 100) / 100, ratio: gain / size.value.perShare } : null;
  return {
    ok: true,
    value: {
      stop,
      riskFraction,
      kelly,
      size: size.value,
      kellyHigh: kelly !== null && kelly.chosen > KELLY_WARN,
      concentrated: size.value.fractionOfAccount > CONCENTRATED,
      reward,
    },
  };
}

// ---- Your own odds ------------------------------------------------------------------------------

export interface TradeOdds {
  /** Closed trades counted: each buy closed by a sell (a sell that closes two buys counts twice). */
  n: number;
  wins: number;
  losses: number;
  /** wins ÷ n; a trade that broke even counts, and isn't a win. */
  winRate: number;
  /** Average gain of the winners ÷ average loss of the losers, each as a % of what was paid. */
  payoff: number;
  avgWin: number;
  avgLoss: number;
  from: string;
  to: string;
}

export type TradeOddsOutcome = { ok: true; value: TradeOdds } | { ok: false; issue: "tooFew" | "noWins" | "noLosses"; n: number };

/** The win rate and payoff ratio of your closed trades, once there are MIN_TRADES of them. */
export function tradeOdds(closed: readonly ClosedTrade[]): TradeOddsOutcome {
  const n = closed.length;
  if (n < MIN_TRADES) return { ok: false, issue: "tooFew", n };
  const wins = closed.filter((c) => c.ret > 0);
  const losses = closed.filter((c) => c.ret < 0);
  if (!wins.length) return { ok: false, issue: "noWins", n };
  if (!losses.length) return { ok: false, issue: "noLosses", n };
  const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
  const avgWin = mean(wins.map((c) => c.ret));
  const avgLoss = mean(losses.map((c) => -c.ret));
  const dates = closed.map((c) => c.sellDate).sort();
  return { ok: true, value: { n, wins: wins.length, losses: losses.length, winRate: wins.length / n, payoff: avgWin / avgLoss, avgWin, avgLoss, from: dates[0], to: dates[dates.length - 1] } };
}
