"""맞추기 놀이 기록과 채점 (data/game.json). 예측만 적고 보유 종목·평단은 적지 않는다.

    python game.py        # 날짜가 된 예측을 정규장 종가로 채점하고 성적을 보여 준다

collect.py가 자료를 모을 때마다 score()를 불러서 자동으로 채점된다.
"""
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pandas as pd

import closes

FILE = Path(__file__).parent / "data" / "game.json"

# 채점 예정일을 화면에 보여 줄 때만 쓴다 (실제 채점은 정말 장이 열린 날로 센다). 2027년 3월까지 적어 둠
HOLIDAYS = {"KR": {"2026-12-25", "2026-12-31", "2027-01-01", "2027-02-08", "2027-02-09", "2027-03-01"},
            "US": {"2026-12-25", "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26"}}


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
            return t, closes.regular(t, days=60)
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
        p["hit"] = p["ret"] > 0 if p["direction"] == "오름" else p["ret"] < 0
    done = [p for p in g["picks"] if p.get("hit") is not None and p.get("group") != "미국섹터"]   # 미국 한 달 예측은 따로 센다
    g["summary"] = {"n": len(done), "hit": sum(p["hit"] for p in done),
                    "brier": round(sum((p["prob_up"] / 100 - (p["ret"] > 0)) ** 2 for p in done) / len(done), 3) if done else None}
    FILE.write_text(json.dumps(g, ensure_ascii=False, indent=1), encoding="utf-8")
    return g


if __name__ == "__main__":
    g = score()
    for p in g["picks"]:
        r = "대기" if p.get("hit") is None else f"{p['ret']:+.2f}% {'맞음' if p['hit'] else '틀림'}"
        print(f"{p['ref_date']}→{p['target_date'] or str(p['nth_close'] - 1) + '거래일 뒤'} {p['name']:8s} {p['direction']} (오름 {p['prob_up']}%) {r}")
    s = g["summary"]
    print(f"성적 {s['hit']}/{s['n']} · 확률 오차 {s['brier']} (모두 50%라고 하면 0.25, 낮을수록 좋음)")
