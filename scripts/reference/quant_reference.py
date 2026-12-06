"""Independent reference values for src/lib/quant (the tests in src/lib/quant/*.test.ts).

A different implementation from the TypeScript module: Python's standard library does the
statistics (statistics.mean/stdev/covariance/correlation/quantiles) and the normal distribution
(statistics.NormalDist, built on math.erf), and the loops here are written from the textbook
definitions, not translated from the TypeScript. Run it to refresh the fixture:

    python3 scripts/reference/quant_reference.py > src/lib/__fixtures__/quant-reference.json

The price series are synthetic and deterministic (a linear congruential generator), so the
fixture is the same on every machine.
"""
import json
import math
import statistics as st

N = st.NormalDist()


def lcg(seed):
    x = seed
    while True:
        x = (1103515245 * x + 12345) % 2**31
        yield x / 2**31


def series(n=161):
    u = lcg(20261204)
    asset, bench = [100.0], [400.0]
    for _ in range(n - 1):
        rb = 0.0003 + (next(u) - 0.5) * 0.024
        ra = 0.0002 + 1.3 * rb + (next(u) - 0.5) * 0.03
        asset.append(round(asset[-1] * (1 + ra), 4))
        bench.append(round(bench[-1] * (1 + rb), 4))
    return asset, bench


def returns(p):
    return [p[i] / p[i - 1] - 1 for i in range(1, len(p))]


def max_drawdown(v):
    best = (0.0, 0, 0)
    peak = 0
    for i in range(1, len(v)):
        if v[i] > v[peak]:
            peak = i
        dd = (v[peak] - v[i]) / v[peak]
        if dd > best[0]:
            best = (dd, peak, i)
    depth, pk, tr = best
    rec = next((i for i in range(tr + 1, len(v)) if v[i] >= v[pk]), None)
    return {"depth": depth, "peak": pk, "trough": tr, "recovery": rec, "length": (rec if rec is not None else len(v) - 1) - pk}


def pct(xs, p):
    """Quantile at a whole percent p (1..99), type 7 (inclusive), from the standard library."""
    return st.quantiles(xs, n=100, method="inclusive")[p - 1]


def var_block(r, conf):
    p = round((1 - conf) * 100)
    q = pct(r, p)
    tail = [x for x in r if x <= q]
    mu, sd = st.mean(r), st.stdev(r)
    out = {"historicalVaR": -q, "historicalCVaR": -st.mean(tail)}
    for h in (1, 10):
        out[f"parametricVaR_h{h}"] = -(mu * h + N.inv_cdf(1 - conf) * sd * math.sqrt(h))
        out[f"parametricCVaR_h{h}"] = -(mu * h - sd * math.sqrt(h) * N.pdf(N.inv_cdf(conf)) / (1 - conf))
    return out


def sma(x, n):
    return [None if i < n - 1 else sum(x[i - n + 1 : i + 1]) / n for i in range(len(x))]


def ema(x, n):
    out = [None] * len(x)
    if len(x) < n:
        return out
    k = 2 / (n + 1)
    out[n - 1] = sum(x[:n]) / n
    for i in range(n, len(x)):
        out[i] = x[i] * k + out[i - 1] * (1 - k)
    return out


def rsi(c, n=14):
    out = [None] * len(c)
    ch = [c[i] - c[i - 1] for i in range(1, len(c))]
    up = [max(x, 0) for x in ch]
    dn = [max(-x, 0) for x in ch]
    ag, al = sum(up[:n]) / n, sum(dn[:n]) / n
    out[n] = 100 - 100 / (1 + ag / al)
    for i in range(n, len(ch)):
        ag = (ag * (n - 1) + up[i]) / n
        al = (al * (n - 1) + dn[i]) / n
        out[i + 1] = 100 - 100 / (1 + ag / al)
    return out


def bars_from(closes):
    u = lcg(7)
    bars = []
    for i, c in enumerate(closes):
        prev = closes[i - 1] if i else c
        hi = max(c, prev) * (1 + next(u) * 0.01)
        lo = min(c, prev) * (1 - next(u) * 0.01)
        bars.append({"high": round(hi, 4), "low": round(lo, 4), "close": c})
    return bars


def true_ranges(b):
    return [max(b[i]["high"] - b[i]["low"], abs(b[i]["high"] - b[i - 1]["close"]), abs(b[i]["low"] - b[i - 1]["close"])) for i in range(1, len(b))]


def black_scholes(kind, S, K, T, r, s, q=0.0):
    d1 = (math.log(S / K) + (r - q + s * s / 2) * T) / (s * math.sqrt(T))
    d2 = d1 - s * math.sqrt(T)
    Nd = N.cdf
    if kind == "call":
        price = S * math.exp(-q * T) * Nd(d1) - K * math.exp(-r * T) * Nd(d2)
    else:
        price = K * math.exp(-r * T) * Nd(-d2) - S * math.exp(-q * T) * Nd(-d1)
    return {"price": price, "d1": d1, "d2": d2}


def same_money(flows, prices):
    """Long & Nickels' index comparison: each flow buys (or, negative, sells) the benchmark at that
    day's close. None when a sale takes out more than the benchmark holding is worth."""
    units = invested = withdrawn = 0.0
    for day, amount in flows:
        if amount > 0:
            invested += amount
        else:
            withdrawn -= amount
        units += amount / prices[day]
        if units < -1e-9:
            return None
    value = units * prices[-1]
    result = value + withdrawn - invested
    return {"units": units, "value": value, "invested": invested, "withdrawn": withdrawn, "result": result, "ret": result / invested}


def main():
    asset, bench = series()
    ra, rb = returns(asset), returns(bench)
    P, rf = 252, 0.04
    ex = [x - rf / P for x in ra]
    dd_sq = [min(0.0, x - rf / P) ** 2 for x in ra]
    years = (len(asset) - 1) / P
    stats = {
        "mean": st.mean(ra),
        "stdev": st.stdev(ra),
        "pstdev": st.pstdev(ra),
        "median": st.median(ra),
        "annualizedVolatility": st.stdev(ra) * math.sqrt(P),
        "sharpe": st.mean(ex) / st.stdev(ex) * math.sqrt(P),
        "downsideDeviation": math.sqrt(sum(dd_sq) / len(ra)),
        "sortino": (st.mean(ra) - rf / P) / math.sqrt(sum(dd_sq) / len(ra)) * math.sqrt(P),
        "covariance": st.covariance(ra, rb),
        "correlation": st.correlation(ra, rb),
        "beta": st.covariance(ra, rb) / st.variance(rb),
        "cagr": (asset[-1] / asset[0]) ** (1 / years) - 1,
        "totalReturn": asset[-1] / asset[0] - 1,
        "annualizedReturn": (asset[-1] / asset[0]) ** (P / len(ra)) - 1,
        "maxDrawdown": max_drawdown(asset),
        "var95": var_block(ra, 0.95),
        "var99": var_block(ra, 0.99),
        "logReturnSum": sum(math.log(asset[i] / asset[i - 1]) for i in range(1, len(asset))),
    }
    # The classic RSI example closes (Wilder's method, as in StockCharts' ChartSchool sheet).
    closes = [44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.10, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28, 46.00, 46.03, 46.41, 46.22, 45.64, 46.21, 46.25, 45.71, 46.45, 45.78, 45.35, 44.03, 44.18, 44.22, 44.57, 43.42, 42.66, 43.13]
    bars = bars_from(asset[:40])
    tr = true_ranges(bars)
    wilder = [None] * len(bars)
    wilder[14] = sum(tr[:14]) / 14
    for i in range(15, len(bars)):
        wilder[i] = (wilder[i - 1] * 13 + tr[i - 1]) / 14
    indicators = {
        "closes": closes,
        "rsi14": rsi(closes),
        "sma10": sma(closes, 10),
        "ema10": ema(closes, 10),
        "bars": bars,
        "atr14": sum(tr[-14:]) / 14,
        "atrWilder14": wilder,
    }
    normal = {
        "cdf": [[x, N.cdf(x)] for x in (-8, -6, -3, -1.96, -1, -0.5, 0, 0.5, 1, 1.6448536269514722, 1.96, 3, 6, 8)],
        "pdf": [[x, N.pdf(x)] for x in (-3, -1, 0, 0.5, 2)],
        "inv": [[p, N.inv_cdf(p)] for p in (1e-10, 1e-4, 0.001, 0.01, 0.02425, 0.025, 0.05, 0.3, 0.5, 0.7, 0.95, 0.975, 0.97575, 0.99, 0.999, 1 - 1e-6)],
    }
    options = [
        {"in": {"type": t, "spot": S, "strike": K, "years": T, "rate": r, "vol": s, "dividendYield": q}, "out": black_scholes(t, S, K, T, r, s, q)}
        for (t, S, K, T, r, s, q) in [
            ("call", 42, 40, 0.5, 0.1, 0.2, 0),
            ("put", 42, 40, 0.5, 0.1, 0.2, 0),
            ("call", 100, 110, 1.5, 0.03, 0.35, 0.02),
            ("put", 100, 110, 1.5, 0.03, 0.35, 0.02),
            ("call", 250, 180, 0.05, 0.045, 0.6, 0),
            ("put", 250, 180, 0.05, 0.045, 0.6, 0),
        ]
    ]
    # Your money, on the same days, in the benchmark (the day indexes are into the benchmark series).
    flows = [(0, 10000.0), (20, 5000.0), (70, -6000.0), (120, 2500.0), (150, -1000.0)]
    same = {"flows": flows, "out": same_money(flows, bench), "overdrawn": same_money([(0, 1000.0), (90, -5000.0)], bench)}
    json.dump({"note": "Generated by scripts/reference/quant_reference.py (Python standard library). Do not edit by hand.", "series": {"asset": asset, "benchmark": bench, "periodsPerYear": P, "riskFree": rf}, "stats": stats, "indicators": indicators, "normal": normal, "options": options, "sameMoney": same}, __import__("sys").stdout, indent=1)
    print()


if __name__ == "__main__":
    main()
