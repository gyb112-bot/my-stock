"""예측이 왜 맞고 틀리는지 매일 저녁 자동으로 검토해서 data/game.json에 적는다 (Claude 비용 없음).

    python review.py        # 다시 계산해서 보여 주기 (저장함)

1. 예측마다: 예측 뒤 등락 = 시장 몫 + 섹터 몫 + 그 종목만의 몫. 예측을 틀리게 만든 가장 큰 몫이 '원인'
   - 시장: 코스피(미국은 S&P500). 섹터: pool.py에서 같은 섹터 다른 종목들의 평균에서 시장을 뺀 것
   - 1% 안쪽으로 틀린 것은 '작은 흔들림'으로 둔다 (원인을 따질 만큼 움직이지 않음)
   - 예측 방향과 반대로 7% 넘게 가면 '크게 틀림'으로 표시하고 뉴스 제목을 붙인다
2. 유형마다(급등 뒤 내림, 급락 뒤 오름 등): 예측할 때 말한 확률만큼 맞았는지 비교.
   20건·예측일 5일이 넘었는데 우연으로 보기 어렵게(1.64 표준편차) 모자라면 '방법 다시 보기' 경고
   한두 건 틀렸다고 방법을 바꾸지 않는다 (그러면 지난 일에만 맞는 방법이 된다)

참고 (2026-12-29 검증, 고른 '내림' 예측 2018~26년): 5일 20% 넘게 오른 종목을 내림으로 본 것은 적중 60~64%로 다른 예측과
비슷하지만, 10% 넘게 크게 틀리는 일이 8~17%로 '오름' 예측(3~5%)보다 잦다
"""
import datetime as dt
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pandas as pd

import closes
from pool import POOL

FILE = Path(__file__).parent / "data" / "game.json"
SEC = {c: k for k, st in POOL for _, c in st}
PEERS = {k: [c for _, c in st] for k, st in POOL}
BIG = 7


def kind(p, r5):
    if p["direction"] == "내림":
        return "급등 뒤 내림" if r5 >= 15 else "내림 (평소 움직임)"
    return "급락 뒤 오름" if r5 <= -10 else "오름 (평소 움직임)"


def run(news=None):
    g = json.loads(FILE.read_text(encoding="utf-8"))
    todo = [p for p in g["picks"] if p.get("group") != "미국섹터" and p["ticker"] not in closes.INDEX and not (p.get("review") or {}).get("final")]
    need = {p["ticker"] for p in todo} | {"KS11", "US500"} | {c for p in todo for c in PEERS.get(SEC.get(p["ticker"]), [])}

    def get(t):
        try:
            return t, closes.regular(t, days=60)[0]
        except Exception:
            return t, None
    with ThreadPoolExecutor(6) as ex:
        D = dict(ex.map(get, sorted(need)))

    def move(t, p, end):
        """예측 시점부터 end까지 등락(%). 장중에 한 예측은 그날 시가를 출발점으로 본다."""
        d, b = D.get(t), pd.Timestamp(p["ref_date"])
        if d is None or b not in d.index or end not in d.index:
            return None
        return (d.Close[end] / (d.Open[b] if p.get("basis") else d.Close[b]) - 1) * 100

    big = []
    for p in todo:
        d, b = D.get(p["ticker"]), pd.Timestamp(p["ref_date"])
        if d is None or b not in d.index:
            continue
        done = p.get("hit") is not None
        end = pd.Timestamp(p["target_date"]) if done else d.index[-1]
        if end < b or (end == b and not p.get("basis")) or end not in d.index:
            continue
        ret = p["ret"] if done else (d.Close[end] / p["ref_price"] - 1) * 100
        mk = move("KS11" if p["ticker"].isdigit() else "US500", p, end)
        if mk is None:
            continue
        sec = SEC.get(p["ticker"])
        ps = [x for x in (move(c, p, end) for c in PEERS.get(sec, []) if c != p["ticker"]) if x is not None]
        se = sum(ps) / len(ps) - mk if len(ps) >= 3 else 0.0
        part = {"시장": mk, "섹터": se, "종목": ret - mk - se}
        against = -1 if p["direction"] == "오름" else 1               # 양수면 예측과 반대로 밀어낸 몫
        old = d.Close[d.index < b] if p.get("basis") else d.Close[d.index <= b]
        r5 = 0                                                      # 예측할 때까지 5일 동안 오른 정도
        if len(old) > 6:
            r5 = (p["ref_price"] / old.iloc[-5] - 1) * 100 if p.get("basis") else (old.iloc[-1] / old.iloc[-6] - 1) * 100
        r = {"date": end.strftime("%Y-%m-%d"), "ret": round(float(ret), 1), **{k: round(float(v), 1) for k, v in part.items()},
             "sector_name": sec, "r5": round(float(r5), 1), "kind": kind(p, r5), "wrong": bool(ret * against > 0), "final": done}
        if r["wrong"]:
            r["cause"] = max(part, key=lambda k: part[k] * against) if ret * against >= 1 else "작은 흔들림"
            r["big"] = bool(ret * against >= BIG)
            if r["big"]:
                r["news"] = (p.get("review") or {}).get("news")
                big.append((p, r))
        p["review"] = r
    for p, r in big[:8]:
        try:
            r["news"] = [n["title"] for n in (news(f'"{p["name"]}"') if news else [])[:2]] or r["news"]
        except Exception:
            pass

    R = [p for p in g["picks"] if p.get("review") and p.get("h", 3) == 3]     # 같은 종목의 1~5일 예측을 다 세면 다섯 번 세게 된다
    R = list({(p["ticker"], p["ref_date"], p.get("group")): p for p in reversed(R)}.values())     # 같은 날 다시 적은 것은 처음 것만
    wrong = [p for p in R if p["review"]["wrong"]]
    kinds = []
    for k in ("급등 뒤 내림", "내림 (평소 움직임)", "급락 뒤 오름", "오름 (평소 움직임)"):
        z = [p for p in R if p["review"]["kind"] == k and p.get("hit") is not None]
        q = [max(p["prob_up"], 100 - p["prob_up"]) / 100 for p in z]
        n, days, hit, exp = len(z), len({p["ref_date"] for p in z}), sum(p["hit"] for p in z), sum(q)
        sd = sum(x * (1 - x) for x in q) ** .5
        kinds.append({"kind": k, "n": n, "days": days, "hit": hit, "expected": round(exp, 1),
                      "waiting": sum(p["review"]["kind"] == k and p.get("hit") is None for p in R),
                      "alert": bool(n >= 20 and days >= 5 and hit < exp - 1.64 * sd)})
    g["review"] = {"at": dt.datetime.now(dt.timezone(dt.timedelta(hours=9))).isoformat(timespec="minutes"), "n": len(R), "wrong": len(wrong),
                   "causes": {c: sum(p["review"]["cause"] == c for p in wrong) for c in ("시장", "섹터", "종목", "작은 흔들림")}, "kinds": kinds}
    FILE.write_text(json.dumps(g, ensure_ascii=False, indent=1), encoding="utf-8")
    for k in kinds:
        if k["alert"]:
            print(f"검토 경고: '{k['kind']}' 예측이 말한 확률보다 뚜렷이 못 맞힘 ({k['hit']}/{k['n']}, 기대 {k['expected']})")
    print(f"예측 검토: {len(R)}개 중 틀리는 쪽 {len(wrong)}개, 원인 {g['review']['causes']}")
    return g


if __name__ == "__main__":
    for p in sorted((p for p in run()["picks"] if p.get("review")), key=lambda p: -abs(p["review"]["ret"])):
        r = p["review"]
        print(f"{p['ref_date']} {p['name']} {p['direction']} {r['ret']:+}% = 시장 {r['시장']:+} 섹터 {r['섹터']:+} 종목 {r['종목']:+} | {r['kind']} (직전 5일 {r['r5']:+}%) | {'원인 ' + r['cause'] if r['wrong'] else '맞음'}{' ★크게' if r.get('big') else ''}")
