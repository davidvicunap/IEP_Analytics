import { describe, expect, it } from "vitest";
import ref from "../__fixtures__/quant-reference.json";
import { must } from "./result";
import { orderFlows, sameMoneyIn } from "./benchmark";

describe("the same money in a benchmark", () => {
  it("hand-checked: $1,000 at 100, $500 more at 125, $600 out at 150; worth 120 now", () => {
    // 10 units, +4 units, −4 units: 10 units × 120 = 1,200; result 1,200 + 600 − 1,500 = 300 (20 %).
    const close: Record<string, number> = { "2026-01-05": 100, "2026-03-02": 125, "2026-06-01": 150 };
    const r = must(sameMoneyIn([{ date: "2026-06-01", amount: -600 }, { date: "2026-01-05", amount: 1000 }, { date: "2026-03-02", amount: 500 }], (d) => close[d] ?? null, 120));
    expect(r.units).toBeCloseTo(10, 12);
    expect(r).toMatchObject({ invested: 1500, withdrawn: 600 });
    expect(r.value).toBeCloseTo(1200, 9);
    expect(r.result).toBeCloseTo(300, 9);
    expect(r.ret).toBeCloseTo(0.2, 12);
  });

  it("agrees with the Python reference", () => {
    const bench = ref.series.benchmark;
    const flows = ref.sameMoney.flows.map(([day, amount]) => ({ date: `d${String(day).padStart(3, "0")}`, amount }));
    const r = must(sameMoneyIn(flows, (d) => bench[Number(d.slice(1))], bench.at(-1)!));
    const out = ref.sameMoney.out!;
    expect(r.units).toBeCloseTo(out.units, 10);
    expect(r.value).toBeCloseTo(out.value, 8);
    expect(r.result).toBeCloseTo(out.result, 8);
    expect(r.ret).toBeCloseTo(out.ret, 12);
    expect(ref.sameMoney.overdrawn).toBeNull();
    expect(sameMoneyIn([{ date: "d000", amount: 1000 }, { date: "d090", amount: -5000 }], (d) => bench[Number(d.slice(1))], bench.at(-1)!)).toEqual({ ok: false, reason: "overdrawn" });
  });

  it("says why instead of a number: nothing in, a date before the history, a bad price", () => {
    expect(sameMoneyIn([], () => 100, 100)).toEqual({ ok: false, reason: "empty" });
    expect(sameMoneyIn([{ date: "2019-01-02", amount: 100 }], () => null, 100)).toEqual({ ok: false, reason: "missing_price" });
    expect(sameMoneyIn([{ date: "2026-01-02", amount: 100 }], () => 100, 0)).toEqual({ ok: false, reason: "invalid_input" });
  });

  it("books money in before money out on the same day", () => {
    expect(orderFlows([{ date: "2026-01-02", amount: -50 }, { date: "2026-01-02", amount: 100 }, { date: "2026-01-01", amount: 10 }]).map((f) => f.amount)).toEqual([10, 100, -50]);
  });
});
