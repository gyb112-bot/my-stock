"""확신 예측: 장이 열린 뒤 75종목을 계산해서 확신이 큰 것만 하루 최대 5개 골라 data/game.json에 적는다.

    python auto.py          # 지금 가격으로 계산해 보여 주기만
    python auto.py --save   # 기록까지 (collect.py가 평일 아침 첫 수집 때 자동으로 부른다)

방법 (2026-12-24 검증, 국내 75종목 2014~2026년, '그때까지의 자료만으로' 채점)
  - 기준: 아침 시가 → 그날을 포함해 3번째 정규장 종가. 재료 24가지(최근 등락, 이평선 거리, 변동폭, 거래량,
    코스피, 섹터, 환율, 밤사이 미국장, 시가 갭)를 로지스틱 회귀로 합친다. 계수는 auto_model.json
  - 오를 확률이 50%에서 8.7%p 넘게 벗어난 것만 고른다 → 방향 적중 57% (방법을 고른 2018~23년 56.8%,
    고를 때 안 본 2024~26년 57.2%, 해마다 54~64%). 모든 종목을 다 예측하면 52~53%
  - 주의: 지금 살아남은 종목으로 검증해서 '오름' 쪽은 실제보다 조금 좋게 나왔을 수 있다. 확률 숫자도 넉넉한 편
"""
import datetime as dt
import json
import re
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import FinanceDataReader as fdr
import numpy as np
import pandas as pd
import requests

import closes

ROOT = Path(__file__).parent
GAME = ROOT / "data" / "game.json"
KST = dt.timezone(dt.timedelta(hours=9))
MAX_PER_DAY = 5


def now_price(code):
    """네이버 분봉의 가장 최근 (시각, 가격)."""
    r = requests.get("https://fchart.stock.naver.com/sise.nhn", timeout=15, headers={"User-Agent": "Mozilla/5.0"},
                     params={"symbol": code, "timeframe": "minute", "count": 3, "requestType": 0})
    a = re.findall(r'data="([^"]+)"', r.text)[-1].split("|")
    return a[0], float(a[4])


def asof(s, day):
    """day 이전(그날 빼고) 마지막 값."""
    return float(s[s.index < day].iloc[-1])


def features(codes, sector, today):
    def one(c):
        try:
            d = closes.regular(c, days=460)[0]
            d = d[(d.index < today) & (d.Volume > 0)]
            return c, (d if len(d) >= 130 else None)
        except Exception:
            return c, None

    def us(s):
        d, tz = closes.regular(s, days=60)
        return s, d.Close[[closes.finished(x, tz) for x in d.index]] if s != "KRW=X" else d.Close
    with ThreadPoolExecutor(6) as ex:
        D = {c: d for c, d in ex.map(one, codes) if d is not None}
        U = dict(ex.map(us, ["US500", "SOX", "^VIX", "KRW=X"]))
    if len(D) < len(codes) * 0.8:
        raise RuntimeError(f"시세를 {len(D)}/{len(codes)}개만 받음")
    ks = fdr.DataReader("KS11", (today - pd.Timedelta(days=460)).strftime("%Y-%m-%d"))["Close"].dropna()
    ks = ks[ks.index < today]
    last = ks.index[-1]                                   # 직전 거래일
    D = {c: d for c, d in D.items() if d.index[-1] == last}
    with ThreadPoolExecutor(8) as ex:
        N = {c: v for c, v in zip(D, ex.map(now_price, D))}
    m = {f"m{n}": (ks.iloc[-1] / ks.iloc[-1 - n] - 1) * 100 for n in (1, 5, 20)}
    m["m200"] = (ks.iloc[-1] / ks.tail(200).mean() - 1) * 100
    m["brd"] = float(np.mean([d.Close.iloc[-1] > d.Close.tail(20).mean() for d in D.values()]))
    wk = last - pd.Timedelta(days=7)
    m["vix"] = asof(U["^VIX"], last)
    m["us0"] = (asof(U["US500"], last) / asof(U["US500"], wk) - 1) * 100
    m["fx5"] = (asof(U["KRW=X"], last) / asof(U["KRW=X"], wk) - 1) * 100
    m["us"] = (asof(U["US500"], today) / asof(U["US500"], last) - 1) * 100
    m["sox"] = (asof(U["SOX"], today) / asof(U["SOX"], last) - 1) * 100
    m["dvix"] = asof(U["^VIX"], today) - m["vix"]
    r5 = {c: (d.Close.iloc[-1] / d.Close.iloc[-6] - 1) * 100 for c, d in D.items()}
    rows = {}
    for c, d in D.items():
        k, r = d.Close, d.Close.pct_change() * 100
        p = k.iloc[-1]
        x = {f"r{n}": (p / k.iloc[-1 - n] - 1) * 100 for n in (1, 5, 20, 60)}
        x["d20"] = (p / k.tail(20).mean() - 1) * 100
        x["d200"] = (p / k.tail(200).mean() - 1) * 100
        x["hi60"], x["lo60"] = (p / k.tail(60).max() - 1) * 100, (p / k.tail(60).min() - 1) * 100
        x["vol"] = r.tail(20).std()
        x["vr"] = x["vol"] / r.tail(120).std()
        x["volr"] = np.log(d.Volume.iloc[-1] / d.Volume.tail(20).mean())
        h, lo = d.High.iloc[-1], d.Low.iloc[-1]
        x["clv"] = (2 * p - h - lo) / (h - lo) if h > lo else 0
        same = [r5[o] for o in D if o != c and sector.get(o, -1) == sector.get(c, -1)]
        x["s5"] = float(np.mean(same)) if same else 0
        x["gap"] = (N[c][1] / p - 1) * 100
        rows[c] = {**x, **m}
    return pd.DataFrame(rows).T, N


def predict(X):
    M = json.loads((ROOT / "auto_model.json").read_text(encoding="utf-8"))
    Z = pd.DataFrame({f: ((X[f].clip(*M["clip"][f]) - M["mean"][f]) / M["std"][f]).fillna(0) for f in M["features"]})
    s = M["intercept"] + sum(Z[f] * M["coef"][f] for f in M["features"])
    for f, g in (("r5", "r5n"), ("m5", "m5n")):
        s = s + np.minimum(Z[f], 0) ** 2 * M["coef"][g]
    s = s + np.maximum(Z["vix"], 0) ** 2 * M["coef"]["vixp"]
    return 1 / (1 + np.exp(-s)), M["threshold"]


def run(save=False):
    now = dt.datetime.now(KST)
    today = pd.Timestamp(now.date())
    day = today.strftime("%Y-%m-%d")
    g = json.loads(GAME.read_text(encoding="utf-8"))
    if save and g.get("auto_last") == day:
        return []
    t, _ = now_price("005930")
    if t[:8] != today.strftime("%Y%m%d") or not "0900" <= t[8:12] <= ("1030" if save else "1530"):
        print("확신 예측: 장 초반이 아니라서 건너뜀 (시가 기준으로 검증한 방법)")
        return []
    latest = json.loads((ROOT / "data" / "latest.json").read_text(encoding="utf-8"))
    names = {s["ticker"]: s["name"] for s in latest["stocks"] if s.get("market") == "KR"}
    sector = {c: i for i, s in enumerate(latest["sectors"]) for c in s["tickers"]}
    X, N = features(list(names), sector, today)
    p, th = predict(X)
    p = p[[X.gap[c] == X.gap[c] and abs(X.gap[c]) < 25 for c in p.index]].astype(float)
    order = (p - .5).abs().sort_values(ascending=False)
    pick = [c for c in order.index if order[c] >= th][:MAX_PER_DAY]
    print(f"확신 예측 {day}: {len(p)}종목 계산, 문턱 ±{th * 100:.1f}%p 넘은 것 {(order >= th).sum()}개")
    out = [{"made_at": f"{day}T{N[c][0][8:10]}:{N[c][0][10:12]}+09:00", "round": 0, "group": "확신", "ticker": c, "name": names[c],
            "direction": "오름" if p[c] > .5 else "내림", "prob_up": round(p[c] * 100, 1), "ref_date": day, "ref_price": N[c][1],
            "nth_close": 3, "target_date": None, "basis": "예측 당시 가격 (장중)", "price": None, "ret": None, "hit": None} for c in pick]
    for q in out:
        print(f"  {q['name']} {q['direction']} (오름 {q['prob_up']}%) 기준 {q['ref_price']:,.0f}")
    if save:
        g["auto_last"] = day
        g["picks"] += out
        GAME.write_text(json.dumps(g, ensure_ascii=False, indent=1), encoding="utf-8")
    return p, X


if __name__ == "__main__":
    run("--save" in sys.argv)
