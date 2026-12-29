"""맞추기 놀이 기록과 채점 (data/game.json). 예측만 적고 보유 종목·평단은 적지 않는다.

    python game.py        # 날짜가 된 예측을 정규장 종가로 채점하고 성적을 보여 준다

collect.py가 자료를 모을 때마다 score()를 불러서 자동으로 채점된다.
"""
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from statistics import NormalDist

import pandas as pd

import closes

FILE = Path(__file__).parent / "data" / "game.json"

# 채점 예정일을 화면에 보여 줄 때만 쓴다 (실제 채점은 정말 장이 열린 날로 센다). 2027년 3월까지 적어 둠
HOLIDAYS = {"KR": {"2026-12-25", "2026-12-31", "2027-01-01", "2027-02-08", "2027-02-09", "2027-03-01"},
            "US": {"2026-12-25", "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26"}}


# 확률 → 예상 가격 (2026-12-29 검증, 170종목. 2018~23년으로 숫자를 고르고 2024~26년으로 확인)
#   예상 등락 = K × 그 종목의 h일 변동폭 × 확률을 정규분포 위치로 바꾼 값, 범위 = 예상 ± 변동폭의 약 0.9배
#   → 실제 가격이 범위 안에 든 비율 70% (S&P 500도 66~70%). 예상가 하나만 보면 '그대로'라고 하는 것보다 조금 나은 정도라 범위를 꼭 같이 보여 준다
FORECAST = {1: (.30, -.892, .909), 2: (.40, -.901, .942), 3: (.40, -.919, .956), 4: (.45, -.926, .969), 5: (.45, -.930, .972)}


def tick(v, code):
    """국내 주식은 호가 단위로 맞춘다."""
    if not code.isdigit():
        return round(v, 2)
    u = next((u for m, u in ((2e3, 1), (5e3, 5), (2e4, 10), (5e4, 50), (2e5, 100), (5e5, 500)) if v < m), 1000)
    return float(round(v / u) * u)


def forecast(p, close):
    """예측에 예상 가격(pred)과 70% 범위(lo, hi)를 붙인다. 기준일까지(장중 예측은 전날까지)의 종가만 쓴다."""
    h, b = p.get("h") or p.get("nth_close", 4) - 1, pd.Timestamp(p["ref_date"])
    r = (close[close.index < b] if p.get("basis") else close[close.index <= b]).pct_change().mul(100).clip(-30, 30).dropna()
    if h not in FORECAST or len(r) < 60:
        return
    k, lo, hi = FORECAST[h]
    sd = (r.tail(20).std() + r.tail(60).std()) / 2 * h ** .5
    mid = k * NormalDist().inv_cdf(p["prob_up"] / 100)
    p["pred"], p["lo"], p["hi"] = (tick(p["ref_price"] * (1 + sd * x / 100), p["ticker"]) for x in (mid, mid + lo, mid + hi))


def due(p):
    """기준일을 포함해 nth_close번째 거래일."""
    off, d, n = HOLIDAYS["KR" if p["ticker"].isdigit() else "US"], pd.Timestamp(p["ref_date"]), 1
    while n < p["nth_close"]:
        d += pd.Timedelta(days=1)
        n += d.weekday() < 5 and d.strftime("%Y-%m-%d") not in off
    return d.strftime("%Y-%m-%d")


def score():
    if not FILE.exists():
        return None
    g = json.loads(FILE.read_text(encoding="utf-8"))
    def get(t):
        try:
            return t, closes.regular(t, days=130)
        except Exception as e:
            return t, e
    with ThreadPoolExecutor(6) as ex:
        price = dict(ex.map(get, sorted({p["ticker"] for p in g["picks"] if p.get("hit") is None})))
    for p in g["picks"]:
        if p.get("hit") is not None:
            continue
        if isinstance(price[p["ticker"]], Exception):
            print(f"맞추기 놀이: {p['name']} 시세를 못 받아서 나중에 채점해요 ({type(price[p['ticker']]).__name__})")
            continue
        df, tz = price[p["ticker"]]
        p["now"] = {"date": df.index[-1].strftime("%Y-%m-%d"), "price": round(float(df.Close.iloc[-1]), 2)}   # 화면의 '지금' 가격
        b = pd.Timestamp(p["ref_date"])
        if "pred" not in p and p.get("group") != "미국섹터" and p["ref_date"] >= "2026-12-28":
            forecast(p, df.Close)
        if not p.get("target_date"):          # 확신 예측: 기준일을 포함해 n번째 정규장 종가
            p["due"] = due(p)
            after = df.index[df.index >= b]
            if len(after) < p["nth_close"] or after[0] != b or not closes.finished(after[p["nth_close"] - 1], tz):
                continue
            p["target_date"] = after[p["nth_close"] - 1].strftime("%Y-%m-%d")
        t = pd.Timestamp(p["target_date"])
        if t not in df.index or b not in df.index or not closes.finished(t, tz):
            continue
        p["price"] = round(float(df.Close[t]), 2)
        p["ret"] = round((p["price"] / p["ref_price"] - 1) * 100, 2)
        p.pop("now", None)
        if "pred" in p:
            p["in_range"] = p["lo"] <= p["price"] <= p["hi"]
        p["hit"] = p["ret"] > 0 if p["direction"] == "오름" else p["ret"] < 0
    done = [p for p in g["picks"] if p.get("hit") is not None and p.get("group") != "미국섹터"]   # 미국 한 달 예측은 따로 센다
    g["summary"] = {"n": len(done), "hit": sum(p["hit"] for p in done),
                    "brier": round(sum((p["prob_up"] / 100 - (p["ret"] > 0)) ** 2 for p in done) / len(done), 3) if done else None}
    rng = [p for p in done if "in_range" in p]
    g["summary"]["range"] = {"n": len(rng), "in": sum(p["in_range"] for p in rng)}
    FILE.write_text(json.dumps(g, ensure_ascii=False, indent=1), encoding="utf-8")
    return g


if __name__ == "__main__":
    g = score()
    for p in g["picks"]:
        r = "대기" if p.get("hit") is None else f"{p['ret']:+.2f}% {'맞음' if p['hit'] else '틀림'}"
        print(f"{p['ref_date']}→{p['target_date'] or str(p['nth_close'] - 1) + '거래일 뒤'} {p['name']:8s} {p['direction']} (오름 {p['prob_up']}%) {r}")
    s = g["summary"]
    print(f"성적 {s['hit']}/{s['n']} · 확률 오차 {s['brier']} (모두 50%라고 하면 0.25, 낮을수록 좋음)")
