"""맞추기 놀이 기록과 채점 (data/game.json). 예측만 적고 보유 종목·평단은 적지 않는다.

    python game.py        # 날짜가 된 예측을 정규장 종가로 채점하고 성적을 보여 준다

collect.py가 자료를 모을 때마다 score()를 불러서 자동으로 채점된다.
"""
import json
from pathlib import Path

import pandas as pd

import closes

FILE = Path(__file__).parent / "data" / "game.json"


def score():
    if not FILE.exists():
        return None
    g = json.loads(FILE.read_text(encoding="utf-8"))
    for p in g["picks"]:
        if p.get("hit") is not None:
            continue
        try:
            df, tz = closes.regular(p["ticker"], days=60)
        except Exception as e:
            print(f"맞추기 놀이: {p['name']} 시세를 못 받아서 나중에 채점해요 ({type(e).__name__})")
            continue
        b = pd.Timestamp(p["ref_date"])
        if not p.get("target_date"):          # 확신 예측: 예측한 날을 포함해 n번째 정규장 종가
            after = df.index[df.index >= b]
            if len(after) < p["nth_close"] or after[0] != b or not closes.finished(after[p["nth_close"] - 1], tz):
                continue
            p["target_date"] = after[p["nth_close"] - 1].strftime("%Y-%m-%d")
        t = pd.Timestamp(p["target_date"])
        if t not in df.index or b not in df.index or not closes.finished(t, tz):
            continue
        p["price"] = round(float(df.Close[t]), 2)
        p["ret"] = round((p["price"] / p["ref_price"] - 1) * 100, 2)
        p["hit"] = p["ret"] > 0 if p["direction"] == "오름" else p["ret"] < 0
    done = [p for p in g["picks"] if p.get("hit") is not None]
    g["summary"] = {"n": len(done), "hit": sum(p["hit"] for p in done),
                    "brier": round(sum((p["prob_up"] / 100 - (p["ret"] > 0)) ** 2 for p in done) / len(done), 3) if done else None}
    FILE.write_text(json.dumps(g, ensure_ascii=False, indent=1), encoding="utf-8")
    return g


if __name__ == "__main__":
    g = score()
    for p in g["picks"]:
        r = "대기" if p.get("hit") is None else f"{p['ret']:+.2f}% {'맞음' if p['hit'] else '틀림'}"
        print(f"{p['ref_date']}→{p['target_date']} {p['name']:8s} {p['direction']} (오름 {p['prob_up']}%) {r}")
    s = g["summary"]
    print(f"성적 {s['hit']}/{s['n']} · 확률 오차 {s['brier']} (모두 50%라고 하면 0.25, 낮을수록 좋음)")
