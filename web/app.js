// 나만의 증권 — data/*.json 을 읽어 그리기만 한다 (주문 기능 없음)
const SLOT_ORDER = [["us", "07:00 미국장"], ["mid", "장중 한국장"], ["close", "18:00 마감"]];
const state = {
  latest: null, index: null, briefs: {}, claude: {}, claudeDates: [], flows: null, score: null, game: null,
  date: null, slot: null, open: null, allNews: false,
  mkt: localStorage.getItem("mkt") || "전체", filter: "전체", sort: localStorage.getItem("sort") || "기본",
  tab: localStorage.getItem("tab") || "관심",
  board: localStorage.getItem("board") || "미국 | 한국", boardMore: {},
  focusView: localStorage.getItem("focusView") || "섹터별",
  flowSpan: localStorage.getItem("flowSpan") || "5일",
  flowView: localStorage.getItem("flowView") || "돈의 양", mapMkt: localStorage.getItem("mapMkt") || "국내",
  mapSize: localStorage.getItem("mapSize") || "시총", moneyMkt: localStorage.getItem("moneyMkt") || "국내", charts: null, chartsLoading: false,
};
const bigWon = v => v == null ? "—" : v >= 1e12 ? `${(v / 1e12).toLocaleString("ko-KR", { maximumFractionDigits: v >= 1e14 ? 0 : 1 })}조` : `${Math.round(v / 1e8).toLocaleString("ko-KR")}억`;
const firstSentence = t => (t || "").split(/(?<=\.)\s/)[0];

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const $ = id => document.getElementById(id);
async function getJSON(path) {
  try { const r = await fetch(path + "?t=" + Date.now()); return r.ok ? await r.json() : null; } catch { return null; }
}
const cls = v => v == null ? "" : v > 0 ? "up" : v < 0 ? "dn" : "";
const pct = (v, d = 2) => v == null ? "—" : (v > 0 ? "+" : "") + v.toFixed(d) + "%";
const num = v => v == null ? "—" : Math.round(v).toLocaleString("ko-KR");
const won = (v, market) => v == null ? "—" : market === "US" ? "$" + v.toFixed(2) : Math.round(v).toLocaleString("ko-KR") + "원";
const md = d => d ? `${+d.slice(5, 7)}/${+d.slice(8, 10)}` : "";
function price(s, market) { return !s || s.price == null ? "—" : won(s.price, market); }
function timeAgo(iso) {
  const m = Math.round((Date.now() - new Date(iso)) / 60000);
  if (m < 60) return `${Math.max(m, 1)}분 전`;
  if (m < 60 * 24) return `${Math.round(m / 60)}시간 전`;
  return `${Math.round(m / 1440)}일 전`;
}
const COLORS = ["#3182f6", "#f04452", "#00a661", "#ff8a00", "#8b5cf6", "#0bb5c9", "#e5487a", "#4e5968"];
function logoHTML(stock, small) {
  const c = COLORS[[...stock.name].reduce((a, ch) => a + ch.charCodeAt(0), 0) % COLORS.length];
  const ini = `<div class="ini ${small ? "logo-s" : ""}" style="background:${c}">${esc(stock.name.slice(0, 1))}</div>`;
  if (!stock.logo) return ini;
  return `<img class="logo ${small ? "logo-s" : ""}" src="../${esc(stock.logo)}" alt="" onerror="this.outerHTML=this.dataset.f" data-f='${ini.replace(/'/g, "&#39;")}'>`;
}
function spark(vals, w = 90, h = 30) {
  const v = (vals || []).filter(x => x != null);
  if (v.length < 2) return "";
  const lo = Math.min(...v), hi = Math.max(...v), span = hi - lo || 1;
  const pts = v.map((x, i) => `${(i / (v.length - 1) * w).toFixed(1)},${(h - 3 - (x - lo) / span * (h - 6)).toFixed(1)}`).join(" ");
  const col = v[v.length - 1] >= v[0] ? "var(--up)" : "var(--dn)";
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><polyline points="${pts}" fill="none" stroke="${col}" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
}

// ── 쉬운 설명 (읽는 법 칸 + 종목 상세에 같이 씀) ───────────────
const MEANING = {
  streak: {
    up: "같은 쪽이 며칠째 계속 사 모으는 중이에요. 큰돈이 방향을 정했을 수 있어서 흐름이 이어지는 경우가 많아요. 다만 지수·환율이 바뀌면 한꺼번에 방향을 틀기도 해요.",
    dn: "며칠째 계속 팔고 있어요. 이익을 챙기거나 비중을 줄이는 중일 수 있어요. 매도가 멈추는지(연속이 끊기는지) 확인하는 게 먼저예요.",
  },
  spike: {
    up: "오늘 평소보다 훨씬 많이 샀어요. 뉴스·실적 같은 재료가 있었는지 확인하세요. 하루로 끝나는 경우도 많아서 내일도 이어지는지 보는 게 중요해요.",
    dn: "오늘 평소보다 훨씬 많이 팔았어요. 악재가 있었는지 확인하세요. 크게 판 다음 날 주가가 더 약한 경우가 많아요.",
  },
  both: { up: "외국인과 기관이 같은 날 함께 샀어요('쌍끌이'). 두 큰손이 같은 방향이라 의미가 큰 편이에요." },
  retail: { dn: "외국인·기관이 판 물량을 개인이 받아 간 날이에요. 이런 날이 이어지면 오르는 힘이 약한 경우가 많아요." },
  hold: {
    up: "외국인이 가진 주식 비중이 늘었어요 = 여러 날에 걸쳐 꾸준히 사 모았다는 뜻이에요. 하루 매수보다 긴 흐름을 보여 줘요.",
    dn: "외국인이 가진 비중이 줄었어요 = 꾸준히 팔고 있다는 뜻이에요.",
  },
  short: { dn: "주가가 내릴 쪽에 거는 매도(공매도)가 평소보다 많아졌어요. 누르는 힘이 될 수 있어요. 반대로 나중에 되갚으려 살 때(숏커버링) 급하게 오르기도 해요." },
};
const meaning = s => MEANING[s.kind]?.[s.dir] || "";

const GUIDE = [
  ["수급이 뭐예요?", "누가(외국인·기관·개인) 이 주식을 사고팔았는지예요. '순매수'는 산 게 판 것보다 많다는 뜻이고 '순매도'는 반대예요. 외국인과 기관은 돈이 커서 주가 방향에 영향을 많이 줘요."],
  ["외국인 · 며칠 연속 순매수", MEANING.streak.up],
  ["기관 · 며칠 연속 순매도", MEANING.streak.dn],
  ["평소의 몇 배 (쏠림)", "최근 20일 평균보다 그날 매매가 몇 배 컸는지예요. 2.5배 이상이면 표시해요. " + MEANING.spike.up.split(". ").slice(1).join(". ")],
  ["외국인·기관 함께 순매수", MEANING.both.up],
  ["개인만 순매수", MEANING.retail.dn],
  ["외국인 보유율 늘어남·줄어듦", MEANING.hold.up + " 줄어들면 반대로 꾸준히 팔고 있다는 뜻이에요."],
  ["공매도 비중이 평소의 몇 배", MEANING.short.dn],
  ["'수급 확인' 테두리는 언제?", "평소의 4배 이상 쏠림, 7일 이상 연속 매매, 외국인·기관이 둘 다 평소보다 많이 산 날, 외국인 보유율 2.5%p 이상 변화, 공매도 급증 중 하나라도 있으면 주황 테두리로 표시해요. '좋다/나쁘다'가 아니라 '오늘 한번 들여다볼 종목'이라는 뜻이에요."],
  ["꼭 기억할 것", "수급은 '누가 샀나'일 뿐 앞으로 오른다는 보장이 아니에요. 주가·거래량과 같은 방향일 때(예: 외국인 매수 + 주가 상승 + 거래량 증가) 의미가 커지고, 반대일 때는 조심해서 봐요."],
];
const BOX_GUIDE = [
  ["박스권(횡보)이 뭐예요?", "주가가 한동안 일정한 위·아래 가격 사이에서만 오르내리는 상태예요. 위 가격은 팔려는 사람이 많은 자리(저항), 아래 가격은 사려는 사람이 많은 자리(지지)라고 봐요."],
  ["여기서는 어떻게 찾아요?", "종가가 그 종목의 평소 움직임에 맞춘 폭(8~15%) 안에서 10거래일 이상 머물면 박스로 표시해요. 박스 위·아래 가격은 그 기간의 가장 높은·낮은 종가예요."],
  ["단기 매매에서 어떻게 봐요?", "박스 위를 거래량과 함께 뚫으면(돌파) 새 흐름이 시작될 수 있어서 많이 지켜봐요. 박스 아래로 빠지면(이탈) 약해졌다는 신호로 봐요. 박스 안에서는 아래쪽이 사는 자리, 위쪽이 파는 자리로 쓰는 사람이 많아요."],
  ["토스증권에서 박스 그리는 법", "① 종목 상세의 '토스증권에서 차트 보기'를 누르거나, 토스증권 웹(tossinvest.com)에서 종목을 열어요. ② 차트 위 '일'을 눌러 일봉으로 바꿔요. ③ 차트 위쪽 연필 모양 '그리기'를 누르면 추세선·수평선·사각형 등이 나와요. 여기서 '사각형'을 골라요. ④ 이 화면에 나온 '박스 시작일'의 '위 가격' 자리를 누른 채, 오늘 날짜의 '아래 가격' 자리까지 끌어서 놓아요. ⑤ 더 쉬운 방법: '수평선'으로 위 가격과 아래 가격에 선을 하나씩 그어도 같은 뜻이에요. ⑥ 다 쓰면 '지표 및 그리기 제거' 버튼으로 지울 수 있어요. (토스증권 웹 화면 기준으로 확인했어요. 휴대폰 앱은 메뉴 위치가 조금 다를 수 있어요.)"],
];
// 이평선 분류 (collect.py 의 ma_trend 와 같은 이름)
const MA_INFO = {
  돌파: { icon: "🚀", short: "거래량 실어 이평선 위로", tone: "hot",
    mean: "주가가 20일선(또는 60일선) 아래에 있다가 평소보다 많은 거래량과 함께 위로 올라선 날이에요. 새 상승 흐름의 시작일 수 있어요. 다음 날 다시 선 아래로 내려가면 '가짜 돌파'일 수 있으니 하루 더 지켜봐요." },
  골든크로스: { icon: "✨", short: "5일선이 20일선 위로", tone: "hot",
    mean: "짧은 평균(5일선)이 긴 평균(20일선)을 아래에서 위로 뚫었어요. 최근 일주일 주가가 한 달 평균보다 강해졌다는 뜻이에요. 이미 꽤 오른 뒤에 나오기도 해서 늦은 신호일 수 있어요." },
  눌림목: { icon: "🎯", short: "오르다 20일선까지 쉬는 중", tone: "good",
    mean: "오르던 종목이 잠깐 쉬면서 20일선 근처까지 내려온 상태예요. 추세매매에서 많이 기다리는 자리예요. 20일선에서 버티고 다시 오르는지 확인하고, 20일선을 깨고 내려가면 조심해요." },
  정배열: { icon: "📈", short: "5>20>60일선, 오르는 중", tone: "good",
    mean: "위에서부터 5일선 > 20일선 > 60일선(> 120일선) 순서로 놓인 상태예요. 짧게 봐도 길게 봐도 오르는 중이라는 뜻이에요. 다만 20일선에서 15% 넘게 떠 있으면 쉬어 가는 경우가 많아요." },
  이탈: { icon: "⚠️", short: "20일선 아래로 · 데드크로스", tone: "bad",
    mean: "주가가 20일선(또는 60일선) 아래로 내려왔거나, 5일선이 20일선 아래로 꺾였어요(데드크로스). 단기 흐름이 약해졌다는 신호예요." },
  역배열: { icon: "📉", short: "5<20<60일선, 내리는 중", tone: "bad",
    mean: "5일선 < 20일선 < 60일선 순서예요. 계속 내려가는 중이라는 뜻이라, 바닥을 확인하기 전에는 단기매매로 들어가기 어려운 자리예요." },
  혼조: { icon: "〰️", short: "방향이 섞임", tone: "",
    mean: "이평선 방향이 섞여 있어서 뚜렷한 흐름이 없어요." },
};
const MA_GUIDE = [
  ["이평선(이동평균선)이 뭐예요?", "최근 며칠 종가의 평균을 날마다 이어 그린 선이에요. 5일선은 약 1주, 20일선은 약 한 달, 60일선은 석 달, 120일선은 반년 평균이에요. 주가가 선 위에 있으면 그 기간에 산 사람들이 평균적으로 이익이라 버티는 힘이 되고(지지), 선 아래면 본전 생각에 팔려는 사람이 많아 누르는 힘이 돼요(저항)."],
  ["단기 추세매매에서는 어떻게 써요?", "보통 20일선을 '생명선'으로 봐요. 20일선이 위로 향하고 주가가 그 위에 있으면 추세가 살아 있다고 보고, 20일선 근처까지 내려왔다가 다시 오를 때(눌림목)나 이평선을 뚫고 올라설 때(돌파)를 들어갈 자리로 많이 봐요. 20일선을 거래량 실어 깨고 내려가면 정리하는 기준으로 써요."],
  ...["돌파", "골든크로스", "눌림목", "정배열", "이탈", "역배열"].map(k => [`${MA_INFO[k].icon} ${k}`, MA_INFO[k].mean]),
  ["전광판 '오늘 집중' 은 어떻게 골라요?", "돌파·골든크로스·눌림목·정배열 중 하나이면서 외국인·기관 매수, 거래량 증가 같은 다른 신호가 같은 방향으로 받쳐 주는 종목을 점수로 골라요. 많이 떠 있거나(20일선 +15%↑) 매도 수급이 강하면 점수를 깎아요. '살 종목'이 아니라 '오늘 차트를 먼저 열어 볼 종목'이에요."],
  ["꼭 기억할 것", "이평선은 지난 가격의 평균이라 늘 한발 늦어요. 갑작스러운 뉴스·지수 급락에는 소용이 없고, 옆으로 기는 장에서는 골든·데드크로스가 자주 엇갈려요. 수급·거래량과 함께 보세요."],
];
const guideHTML = list => list.map(([t, b], i) => `<details ${i === 0 ? "open" : ""}><summary>${esc(t)}</summary><p>${esc(b)}</p></details>`).join("");

// ── 상단 ───────────────────────────────────────────────
function drawTop() {
  const day = state.briefs[state.date];
  const ix = [];
  for (const [k] of SLOT_ORDER) for (const x of (day?.slots?.[k]?.indices || [])) if (!ix.find(y => y.name === x.name)) ix.push(x);
  $("strip").innerHTML = ix.map(x => `<span class="ix">${esc(x.name)}<b>${x.value == null ? "—" : x.value.toLocaleString("ko-KR")}</b><span class="${cls(x.chg)}">${pct(x.chg)}</span></span>`).join("");
  const parts = [];
  if (state.latest) parts.push(`시세 ${state.latest.collected_at.replace("T", " ").slice(5, 16)}`);
  if (state.flows) parts.push(`수급 ${state.flows.collected_at.replace("T", " ").slice(5, 16)}`);
  $("updated").textContent = parts.join(" · ");
}

// ── 시간대별 뉴스 ──────────────────────────────────────
function drawDates() {
  const ds = (state.index?.briefs || []).slice().reverse();
  $("date-pick").innerHTML = ds.map(d => `<option ${d === state.date ? "selected" : ""}>${d}</option>`).join("");
  $("date-pick").onchange = async e => { state.date = e.target.value; await loadDay(state.date); state.slot = null; drawAll(); };
}
function drawBrief() {
  const day = state.briefs[state.date] || { slots: {} };
  const cl = state.claude[state.date]?.briefs || {};
  if (!state.slot) state.slot = [...SLOT_ORDER].reverse().find(([k]) => day.slots[k])?.[0] || "us";
  $("slot-tabs").innerHTML = SLOT_ORDER.map(([k, label]) => {
    const s = day.slots[k];
    return `<span class="tab ${k === state.slot ? "on" : ""}" data-k="${k}">${label}${s ? "" : "<small>아직</small>"}</span>`;
  }).join("");
  document.querySelectorAll("#slot-tabs .tab").forEach(t => t.onclick = () => { state.slot = t.dataset.k; state.allNews = false; drawBrief(); });

  const s = day.slots[state.slot];
  if (!s) { $("brief").innerHTML = `<div class="empty">이 시간대 자료가 아직 없어요. 정해진 시간이 지나면 자동으로 모아요 (몇 분~수십 분 늦을 수 있어요).</div>`; return; }
  let h = "";
  const c = cl[state.slot];
  if (c) {
    h += `<div class="summary"><div class="lead">${esc(c.headline)}</div><ul>${(c.points || []).map(p => `<li>${esc(p)}</li>`).join("")}</ul>
      <div class="by">Claude 요약 · ${esc((c.written_at || "").replace("T", " ").slice(5))} · 아래 뉴스 제목과 시세를 보고 정리</div></div>`;
  } else {
    h += `<div class="empty">Claude 요약 전이에요. 집 PC 클로드코드에 "브리핑 정리해줘"라고 하면 아래 자료로 요약을 채워요.</div>`;
  }
  if (s.indices?.length) h += `<div class="ixrow">${s.indices.map(x => `<div class="ixc">${esc(x.name)}<b>${x.value == null ? "—" : x.value.toLocaleString("ko-KR")} <span class="${cls(x.chg)}" style="font-size:13px">${pct(x.chg)}</span></b></div>`).join("")}</div>`;
  if (s.strong_sectors) {
    const sec = arr => arr.map(x => `<div class="mini"><div class="nm">${esc(x.name)} <span class="${cls(x.chg)}">${pct(x.chg)}</span></div><div class="meta">${esc(x.top.join(" · "))} · 거래대금 ${num(x.amt)}억</div></div>`).join("");
    const chipLink = (x, extra = "") => `<a class="chip" href="${tossURL(x.code)}" target="_blank" rel="noopener" ${extra}>${esc(x.name)} <span class="${cls(x.chg)}">${pct(x.chg, 1)}</span></a>`;
    h += `<div class="sec-title">주도 업종 <span class="hint">거래대금 가중 평균 등락률</span></div><div class="grid2">${sec(s.strong_sectors)}</div>`;
    h += `<div class="sec-title">약한 업종</div><div class="grid2">${sec(s.weak_sectors)}</div>`;
    h += `<div class="sec-title">주도 종목 <span class="hint">오른 종목 중 거래대금 순 · 누르면 토스</span></div><div class="chips">${s.leaders.map(x => chipLink(x)).join("")}</div>`;
    h += `<div class="sec-title">오늘의 핫종목 <span class="hint">${esc(s.hot_rule)}</span></div>` +
      (s.hot.length ? `<div class="chips">${s.hot.map(x => chipLink(x, 'style="background:var(--up-bg)"')).join("")}</div>` : `<div class="sub">조건에 맞는 종목이 없어요</div>`);
  }
  const heads = s.headlines || [];
  const shown = state.allNews ? heads : heads.slice(0, 5);
  h += `<div class="sec-title">뉴스 제목 <span class="hint">구글 뉴스 · 누르면 원문</span></div>`;
  h += shown.map(n => `<a class="news" href="${esc(n.link)}" target="_blank" rel="noopener"><div><div class="t">${esc(n.title)}</div><div class="m">${esc(n.source)} · ${timeAgo(n.time)}</div></div></a>`).join("") || `<div class="sub">최근 뉴스가 없어요</div>`;
  if (heads.length > 5) h += `<button class="more" id="more-news">${state.allNews ? "접기" : `뉴스 ${heads.length - 5}개 더 보기`}</button>`;
  if (s.notes?.length) h += `<div class="sub" style="margin-top:10px">${s.notes.map(esc).join(" · ")}</div>`;
  h += `<div class="sub" style="margin-top:10px">자료 모은 시각 ${esc(s.collected_at.replace("T", " ").slice(0, 16))}</div>`;
  $("brief").innerHTML = h;
  if ($("more-news")) $("more-news").onclick = () => { state.allNews = !state.allNews; drawBrief(); };
}
const tossURL = code => `https://tossinvest.com/stocks/A${encodeURIComponent(code)}`;

// ── 이평선 전광판 ─────────────────────────────────────
const maOf = s => s.stats?.ma;
const BOARD_KINDS = ["돌파", "골든크로스", "눌림목", "정배열", "이탈", "역배열"];
// 여러 신호가 같은 방향이면 점수를 더한다 (살 종목이 아니라 먼저 볼 순서)
function focusScore(s) {
  const m = maOf(s);
  const base = m && { 돌파: 3, 골든크로스: 2, 눌림목: 3, 정배열: 1 }[m.kind];
  if (base == null) return { score: -9, why: [] };
  let score = base; const why = [];
  const f = flowOf(s);
  if (f?.signals) {
    const up = f.signals.filter(x => x.dir === "up" && x.who !== "개인");
    const both = up.find(x => x.kind === "both"), one = up.find(x => x.kind === "streak" || x.kind === "spike");
    if (both) { score += 2; why.push("외국인·기관 함께 매수"); }
    else if (one) { score += 1; why.push(one.text); }
    if (f.signals.some(x => x.dir === "dn" && x.strong)) { score -= 1; why.push("매도 수급 주의"); }
  }
  if (m.kind !== "돌파" && (m.vol_ratio || 0) >= 1.5) { score += 1; why.push(`거래량 ${m.vol_ratio.toFixed(1)}배`); }
  if ((m.gap20 || 0) > 15) { score -= 2; why.push("20일선에서 많이 뜸"); }
  if (s.stats?.box?.state === "위로 돌파") { score += 1; why.push("박스 돌파"); }
  if ((s.stats?.chg ?? 0) <= -5) { score -= 2; why.push("오늘 급락"); }
  return { score, why };
}
function drawBoard() {
  const all = (state.latest?.stocks || []).filter(maOf);
  const wl = new Set(state.latest?.watchlist || []);
  const SPLIT = "미국 | 한국", scopes = [SPLIT, "전체", "관심", "국내", "해외"];
  if (!scopes.includes(state.board)) state.board = SPLIT;
  $("board-seg").innerHTML = scopes.map(k => `<span class="${k === state.board ? "on" : ""}">${k}</span>`).join("");
  document.querySelectorAll("#board-seg span").forEach(e => e.onclick = () => { state.board = e.textContent; localStorage.setItem("board", state.board); drawBoard(); });
  const split = state.board === SPLIT;
  const stocks = all.filter(s => split || state.board === "전체" || (state.board === "관심" ? wl.has(s.ticker) : (state.board === "국내") === (s.market === "KR")));
  const dates = stocks.map(s => s.stats.date).sort();
  $("board-sub").textContent = `${stocks.length}종목 · ${split ? "종목마다 각 나라 최근" : md(dates[dates.length - 1])} 종가 기준 · 단기 추세매매 관점 자동 분류 · 추천이 아니라 먼저 들여다볼 순서예요`;
  const byScore = (a, b) => b.score - a.score || (b.s.marcap || 0) - (a.s.marcap || 0);
  const chgB = s => `<b class="${cls(s.stats.chg)}">${pct(s.stats.chg, 1)}</b>`;
  // 흐르는 글자 (전광판 느낌). 집중 종목, 없으면 돌파·골든크로스
  const scoredAll = stocks.map(s => ({ s, ...focusScore(s) }));
  const focusAll = scoredAll.filter(x => x.score >= 3).sort(byScore).slice(0, 8);
  const mq = (focusAll.length ? focusAll : scoredAll.filter(x => ["돌파", "골든크로스"].includes(maOf(x.s).kind)).sort(byScore).slice(0, 8));
  const mqHTML = mq.map(x => `<span>${MA_INFO[maOf(x.s).kind].icon} ${esc(x.s.name)} ${chgB(x.s)} ${esc(maOf(x.s).kind)}</span>`).join("");
  $("board-marquee").innerHTML = mq.length ? `<div class="mq-in">${mqHTML}${mqHTML}</div>` : "";

  // 한 묶음(종목들)의 오늘 집중 + 분류 칸. tag = 펼치기 상태를 나라별로 따로 기억
  const boardHTML = (stocks, tag) => {
  const scored = stocks.map(s => ({ s, ...focusScore(s) }));
  const focus = scored.filter(x => x.score >= 3).sort(byScore).slice(0, 8);
  const fcard = x => {
    const m = maOf(x.s);
    return `<div class="fcard" data-t="${esc(x.s.ticker)}"><div class="fc-top"><span class="fc-nm">${esc(x.s.name)}</span>${chgB(x.s)}</div>
      <div class="fc-kind k-${MA_INFO[m.kind].tone}">${MA_INFO[m.kind].icon} ${esc(m.kind)}</div>
      <div class="fc-why">${esc(m.why)}</div>${x.why.length ? `<div class="fc-tags">${x.why.map(w => `<span>${esc(w)}</span>`).join("")}</div>` : ""}</div>`;
  };
  const views = ["섹터별", "점수순"];
  if (!views.includes(state.focusView)) state.focusView = "섹터별";
  let h = `<div class="fhead"><div class="ftitle">🔥 오늘 집중 <small>이평선 + 수급·거래량이 같은 방향</small></div>` +
    `<div class="seg fseg">${views.map(k => `<span class="${k === state.focusView ? "on" : ""}">${k}</span>`).join("")}</div></div>`;
  if (!focus.length) {
    h += `<div class="bempty">오늘은 여러 신호가 함께 맞는 종목이 없어요. 아래 분류를 보세요.</div>`;
  } else if (state.focusView === "점수순") {
    h += `<div class="focus">${focus.map(fcard).join("")}</div>`;
  } else {
    // 섹터별: 3점 이상 전부를 첫 번째 섹터로 묶는다 (한 종목은 한 번만). 종목 많은 섹터부터
    const secs = state.latest?.sectors || [];
    const secOf = t => secs.find(x => x.tickers.includes(t))?.name || "기타";
    const groups = new Map();
    scored.filter(x => x.score >= 3).sort(byScore).forEach(x => {
      const k = secOf(x.s.ticker);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(x);
    });
    const order = [...groups.entries()].sort((a, b) => b[1].length - a[1].length || b[1][0].score - a[1][0].score);
    // 한 섹터 = 한 줄. 줄 안에 종목이 옆으로 이어진다 (점수 높은 순)
    const item = x => {
      const m = maOf(x.s), tip = [m.why, ...x.why].join(" · ");
      return `<span class="fr-it" data-t="${esc(x.s.ticker)}" title="${esc(tip)}"><span class="fr-nm">${esc(x.s.name)}</span>${chgB(x.s)}<span class="fr-k k-${MA_INFO[m.kind].tone}">${MA_INFO[m.kind].icon}${esc(m.kind)}</span></span>`;
    };
    h += `<div class="frows">` + order.map(([k, l]) =>
      `<div class="frow"><div class="fr-sec">${esc(k)}<b>${l.length}</b></div><div class="fr-list">${l.map(item).join("")}</div></div>`).join("") + `</div>`;
  }

  h += `<div class="bgrid">` + BOARD_KINDS.map(k => {
    const list = scored.filter(x => maOf(x.s).kind === k).sort(byScore);
    const more = state.boardMore[tag + k], shown = more ? list : list.slice(0, 6);
    const info = MA_INFO[k];
    return `<div class="bpanel k-${info.tone}"><div class="bp-head"><span>${info.icon} ${k}</span><b>${list.length}</b></div><div class="bp-sub">${esc(info.short)}</div>` +
      (shown.map(x => {
        const g = maOf(x.s).gap20;
        return `<div class="brow" data-t="${esc(x.s.ticker)}" title="${esc(maOf(x.s).why)}"><span class="bn">${esc(x.s.name)}</span><span class="bg">${g == null ? "" : "20선 " + pct(g, 1)}</span>${chgB(x.s)}</div>`;
      }).join("") || `<div class="bp-none">없음</div>`) +
      (list.length > 6 ? `<button class="bmore" data-k="${tag + k}">${more ? "접기" : `+${list.length - 6}개 더`}</button>` : "") + `</div>`;
  }).join("") + `</div>`;
  const nMix = scored.filter(x => maOf(x.s).kind === "혼조").length;
  return { h, nMix };
  };
  let h, nMix;
  if (split) {
    const us = boardHTML(all.filter(s => s.market !== "KR"), "us"), kr = boardHTML(all.filter(s => s.market === "KR"), "kr");
    h = `<div class="bsplit"><div class="bcol"><div class="bcol-h">🇺🇸 미국</div>${us.h}</div><div class="bcol"><div class="bcol-h">🇰🇷 한국</div>${kr.h}</div></div>`;
    nMix = us.nMix + kr.nMix;
  } else ({ h, nMix } = boardHTML(stocks, ""));
  h += `<div class="bfoot">방향이 섞인 ${nMix}종목은 뺐어요 · 누르면 아래 종목 상세가 열려요 · 분류 뜻은 '읽는 법'</div>`;
  $("board").innerHTML = h;
  document.querySelectorAll("#board .fcard, #board .brow, #board .fr-it").forEach(e => e.onclick = () => openStock(e.dataset.t));
  document.querySelectorAll("#board .fseg span").forEach(e => e.onclick = () => { state.focusView = e.textContent; localStorage.setItem("focusView", state.focusView); drawBoard(); });
  document.querySelectorAll("#board .bmore").forEach(e => e.onclick = () => { state.boardMore[e.dataset.k] = !state.boardMore[e.dataset.k]; drawBoard(); });
}
// 전광판에서 누른 종목을 아래 목록에서 펼친다
function openStock(t) {
  const sec = (state.latest?.sectors || []).find(x => x.tickers.includes(t));
  state.tab = (state.latest?.watchlist || []).includes(t) || !sec ? "관심" : sec.name;
  state.filter = "전체"; state.mkt = "전체"; state.open = t;
  drawList();
  document.querySelector(`#list .row[data-t="${CSS.escape(t)}"]`)?.scrollIntoView({ behavior: "smooth", block: "start" });
}

// 종목 상세의 이평선 그림 (charts.json 은 처음 펼칠 때 한 번만 받는다)
function chartSVG(s) {
  const c = state.charts?.stocks?.[s.ticker];
  if (!c) return "";
  const W = 600, H = 170, P = 4;
  const series = [["c", "#191f28", 2], ["m60", "#ff8a00", 1.4], ["m20", "#f04452", 1.6], ["m5", "#00a661", 1.4]];
  const vals = series.flatMap(([k]) => c[k]).filter(v => v != null);
  const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1, n = c.c.length;
  const xy = (v, i) => `${(i / (n - 1) * W).toFixed(1)},${(P + (hi - v) / span * (H - 2 * P)).toFixed(1)}`;
  const line = ([k, col, w]) => `<polyline points="${c[k].map((v, i) => v == null ? null : xy(v, i)).filter(Boolean).join(" ")}" fill="none" stroke="${col}" stroke-width="${w}" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>`;
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${series.map(line).join("")}</svg>
    <div class="legend"><span>${esc(c.d[0])}</span><span>${esc(c.d[n - 1])}</span></div>`;
}
async function ensureCharts() {
  if (state.charts || state.chartsLoading) return;
  state.chartsLoading = true;
  state.charts = await getJSON("../data/charts.json") || { stocks: {} };
  if (state.open && $("mac")) {
    const s = state.latest.stocks.find(x => x.ticker === state.open);
    $("mac").innerHTML = (s && chartSVG(s)) || `<div class="sub" style="margin:0">그림 자료가 아직 없어요</div>`;
  }
}
function maHTML(s) {
  const m = maOf(s);
  if (!m) return "";
  const info = MA_INFO[m.kind];
  const cell = n => m["ma" + n] == null ? "" : `<div>${n}일선<b>${won(m["ma" + n], s.market)}</b>${m["gap" + n] == null ? "" : `<span class="${cls(m["gap" + n])}">지금 주가가 ${m["gap" + n] >= 0 ? "위" : "아래"} ${pct(m["gap" + n], 1)}</span>`}</div>`;
  return `<div class="box"><h3>이평선 <span class="tag k-${info.tone} ktag">${info.icon} ${esc(m.kind)}</span><span class="sub" style="margin:0;font-weight:400">${esc(m.align)}</span></h3>
    <div class="mawhy">${esc(m.why)}</div>
    <div class="mean">${esc(info.mean)}</div>
    <div class="machart" id="mac">${chartSVG(s) || `<div class="sub" style="margin:0">그림 불러오는 중…</div>`}</div>
    <div class="malegend"><span><i style="background:#191f28"></i>주가</span><span><i style="background:#00a661"></i>5일선</span><span><i style="background:#f04452"></i>20일선</span><span><i style="background:#ff8a00"></i>60일선</span><span>최근 60거래일</span></div>
    <div class="kv" style="margin-top:10px">${[5, 20, 60, 120].map(cell).join("")}</div></div>`;
}

// ── 관심종목 ──────────────────────────────────────────
function latestEval() {
  const ds = state.claudeDates.slice().reverse();
  for (const d of ds) if (state.claude[d]?.evals) return [d, state.claude[d]];
  return [null, null];
}
const flowOf = s => state.flows?.stocks?.[s.ticker];
const isWatch = s => !!flowOf(s)?.watch;
const hasBox = s => !!s.stats?.box;
function tagsHTML(s) {
  let h = "";
  const mk = maOf(s)?.kind;
  if (["돌파", "골든크로스", "눌림목", "이탈"].includes(mk)) h += `<span class="tag k-${MA_INFO[mk].tone} ktag">${mk === "골든크로스" ? "골든" : mk}</span>`;
  if (isWatch(s)) h += `<span class="tag t-watch">수급 확인</span>`;
  const b = s.stats?.box;
  if (b) h += b.state === "박스 안" ? `<span class="tag t-box">박스 ${b.days}일째</span>`
    : `<span class="tag ${b.state === "위로 돌파" ? "t-up" : "t-dn"}">박스 ${b.state === "위로 돌파" ? "돌파" : "이탈"}</span>`;
  return h;
}
function drawList() {
  $("mkt-seg").innerHTML = ["전체", "국내", "해외"].map(k => `<span class="${k === state.mkt ? "on" : ""}">${k}</span>`).join("");
  document.querySelectorAll("#mkt-seg span").forEach(e => e.onclick = () => { state.mkt = e.textContent; localStorage.setItem("mkt", state.mkt); drawList(); });
  const [evDate, ev] = latestEval();
  $("eval-meta").textContent = ev ? `평가 ${ev.written_at?.replace("T", " ").slice(5) || evDate} · 사서 2~3일 안에 정리하는 단기 추세 관점` : `아직 Claude 평가가 없어요 · 집 PC 클로드코드에 "오늘 평가 업데이트해줘"라고 하면 채워요`;

  // 섹터 탭: 관심 + 섹터들. 섹터 안은 시가총액 큰 순
  const byT = Object.fromEntries((state.latest?.stocks || []).map(s => [s.ticker, s]));
  const secs = state.latest?.sectors || [];
  const tabs = [["관심", state.latest?.watchlist || (state.latest?.stocks || []).map(s => s.ticker)], ...secs.map(x => [x.name, x.tickers])];
  if (!tabs.find(t => t[0] === state.tab)) state.tab = "관심";
  const avgChg = ts => {   // 섹터 평균 등락률 (시총 가중)
    let w = 0, v = 0;
    for (const t of ts) { const s = byT[t]; if (s?.stats?.chg != null && s.marcap) { w += s.marcap; v += s.marcap * s.stats.chg; } }
    return w ? v / w : null;
  };
  $("sector-tabs").innerHTML = tabs.map(([k, ts]) => {
    const a = k === "관심" ? null : avgChg(ts);
    return `<span class="stab ${k === state.tab ? "on" : ""}" data-k="${esc(k)}">${esc(k)}${a == null ? "" : ` <small class="${cls(a)}">${pct(a, 1)}</small>`}</span>`;
  }).join("");
  document.querySelectorAll("#sector-tabs .stab").forEach(e => e.onclick = () => {
    state.tab = e.dataset.k; state.open = null; state.filter = "전체"; localStorage.setItem("tab", state.tab); drawList();
    const top = $("sec-list").getBoundingClientRect().top;
    if (top < 0) $("sec-list").scrollIntoView({ block: "start" });   // 목록이 짧아져 화면이 아래로 밀려나지 않게
  });
  const onTab = document.querySelector("#sector-tabs .stab.on");   // 탭 줄만 옆으로 (화면 전체는 안 움직이게)
  if (onTab) {
    const box = $("sector-tabs");
    box.scrollLeft += onTab.getBoundingClientRect().left - box.getBoundingClientRect().left - box.clientWidth / 2 + onTab.clientWidth / 2;
  }
  const tabTickers = tabs.find(t => t[0] === state.tab)[1];
  let stocks = tabTickers.map(t => byT[t]).filter(Boolean);
  if (state.tab !== "관심") stocks.sort((a, b) => (b.marcap || 0) - (a.marcap || 0));
  stocks = stocks.filter(s => state.mkt === "전체" || (state.mkt === "국내") === (s.market === "KR"));
  const nWatch = stocks.filter(isWatch).length, nBox = stocks.filter(hasBox).length;
  const filters = [["전체", stocks.length], ["수급 확인", nWatch], ["박스권", nBox]];
  if (!filters.find(f => f[0] === state.filter)) state.filter = "전체";
  $("filters").innerHTML = filters.map(([k, n]) => `<span class="fchip ${k === state.filter ? "on" : ""} ${k === "수급 확인" && n ? "hl" : ""}" data-k="${k}">${k} <b>${n}</b></span>`).join("") +
    `<select id="sort" aria-label="정렬">${[state.tab === "관심" ? "기본" : "시총순", "많이 오른 순", "많이 내린 순", "평가순"].map(k => `<option ${k === state.sort ? "selected" : ""}>${k}</option>`).join("")}</select>`;
  document.querySelectorAll("#filters .fchip").forEach(e => e.onclick = () => { state.filter = e.dataset.k; drawList(); });
  $("sort").onchange = e => { state.sort = e.target.value; localStorage.setItem("sort", state.sort); drawList(); };

  if (state.filter === "수급 확인") stocks = stocks.filter(isWatch);
  if (state.filter === "박스권") stocks = stocks.filter(hasBox);
  const rank = { 추천: 0, 보류: 1, 비추천: 2 };
  const chg = s => s.stats?.chg ?? null;
  if (state.sort === "많이 오른 순") stocks = [...stocks].sort((a, b) => (chg(b) ?? -1e9) - (chg(a) ?? -1e9));
  if (state.sort === "많이 내린 순") stocks = [...stocks].sort((a, b) => (chg(a) ?? 1e9) - (chg(b) ?? 1e9));
  if (state.sort === "평가순") stocks = [...stocks].sort((a, b) => (rank[ev?.evals?.[a.ticker]?.rating] ?? 3) - (rank[ev?.evals?.[b.ticker]?.rating] ?? 3));

  $("list").innerHTML = stocks.map(s => {
    const e = ev?.evals?.[s.ticker];
    const st = s.stats;
    const one = e?.summary || (state.tab === "관심" ? s.news?.[0]?.title : "") || `시총 ${bigWon(s.marcap)} · ${firstSentence(s.about)}` || "";
    let h = `<div class="row ${state.open === s.ticker ? "open" : ""} ${isWatch(s) ? "watch" : ""}" data-t="${esc(s.ticker)}">
      ${logoHTML(s)}
      <div style="min-width:0"><div class="nm">${esc(s.name)} ${tagsHTML(s)}</div><div class="one">${esc(one)}</div></div>
      <div class="r hide-m">${spark(st?.spark)}</div>
      <div class="pb"><div class="price">${price(st, s.market)}</div><div class="chg ${cls(st?.chg)}">${pct(st?.chg)}</div></div>
      <div>${e ? `<div class="pill p-${esc(e.rating)}">${esc(e.rating)}${e.direction ? (e.direction === "오름" ? " ↑" : " ↓") : ""}</div>` : state.tab === "관심" ? `<div class="c p-none">평가 전</div>` : ""}</div></div>`;
    if (state.open === s.ticker) h += detailHTML(s, e, evDate);
    return h;
  }).join("") || `<div class="empty" style="margin-top:8px">조건에 맞는 종목이 없어요.</div>`;
  document.querySelectorAll("#list .row").forEach(r => r.onclick = () => {
    state.open = state.open === r.dataset.t ? null : r.dataset.t;
    drawList();
    if (state.open) document.querySelector(`#list .row[data-t="${CSS.escape(state.open)}"]`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  });
  if (state.open) ensureCharts();
}

function detailHTML(s, e, evDate) {
  const st = s.stats;
  let h = `<div class="detail">`;
  // 회사 소개 + 섹터 안 시총 순위
  const ranks = (state.latest?.sectors || []).filter(x => x.tickers.includes(s.ticker)).map(x => {
    const order = x.tickers.map(t => state.latest.stocks.find(y => y.ticker === t)).filter(Boolean).sort((a, b) => (b.marcap || 0) - (a.marcap || 0));
    return `${x.name} 시총 ${order.findIndex(y => y.ticker === s.ticker) + 1}위/${order.length}`;
  });
  h += `<div class="box about"><h3>${esc(s.name)} <span class="sub" style="margin:0;font-weight:400">${s.market === "US" ? "미국" : "한국"} · 시총 ${bigWon(s.marcap)}${s.market === "US" ? " (원화 환산)" : ""}</span></h3>
    ${s.about ? `<p>${esc(s.about)}</p>` : `<p class="sub" style="margin:0">설명이 아직 없어요.</p>`}
    ${ranks.length ? `<div class="chips" style="margin-top:8px">${ranks.map(r => `<span class="chip">${esc(r)}</span>`).join("")}</div>` : ""}
    ${s.market === "KR" ? `<a class="toss" href="${tossURL(s.ticker)}" target="_blank" rel="noopener">토스증권에서 차트 보기 ›</a>` : ""}</div>`;
  // Claude 평가
  if (e) {
    const stale = st?.date && e.ref_date && st.date > e.ref_date;
    h += `<div class="box"><h3>Claude 평가 <span class="pill p-${esc(e.rating)}" style="padding:3px 10px">${esc(e.rating)}</span>${e.direction ? `<span class="${e.direction === "오름" ? "up" : "dn"}" style="font-size:14px">${e.direction === "오름" ? "↑ 3일 뒤 오름 예상" : "↓ 3일 뒤 내림 예상"}</span>` : ""}<span class="sub" style="margin:0;font-weight:400">${esc(evDate)} · 기준 ${esc(e.ref_date || "")} 종가</span></h3>
      ${stale ? `<div class="warn">평가한 뒤 새 거래일(${esc(st.date)}) 시세가 나왔어요. 새로 평가받으려면 "오늘 평가 업데이트해줘"</div>` : ""}
      <ul>${(e.reasons || []).map(x => `<li>${esc(x)}</li>`).join("")}</ul>
      <div class="cond"><div><b>들어가려면 확인할 것</b>${esc(e.entry || "—")}</div><div><b>이렇게 되면 생각을 바꿈</b>${esc(e.invalid || "—")}</div></div>
      ${e.news_summary ? `<div class="sub" style="margin:10px 0 0">뉴스 요약: ${esc(e.news_summary)}</div>` : ""}</div>`;
  } else if ((state.latest?.watchlist || []).includes(s.ticker)) {
    h += `<div class="box"><h3>Claude 평가</h3><div class="sub" style="margin:0">아직 평가 전이에요.</div></div>`;
  }
  h += maHTML(s);
  h += flowHTML(s);
  h += boxHTML(s);
  // 차트 요약
  if (st) {
    const vsMa20 = st.ma20 ? (st.price / st.ma20 - 1) * 100 : null;
    const fromHigh = st.high20 ? (st.price / st.high20 - 1) * 100 : null;
    h += `<div class="box"><h3>차트 요약 <span class="sub" style="margin:0;font-weight:400">${esc(st.date)} 종가 기준</span></h3><div class="kv">
      <div>5일 수익률<b class="${cls(st.chg5)}">${pct(st.chg5, 1)}</b></div>
      <div>20일 수익률<b class="${cls(st.chg20)}">${pct(st.chg20, 1)}</b></div>
      <div>거래량<b>${st.vol_ratio == null ? "—" : "평소의 " + st.vol_ratio.toFixed(1) + "배"}</b></div>
      <div>20일선 대비<b class="${cls(vsMa20)}">${pct(vsMa20, 1)}</b></div>
      <div>20일 고점 대비<b class="${cls(fromHigh)}">${pct(fromHigh, 1)}</b></div>
      <div>RSI(14)<b>${st.rsi == null ? "—" : st.rsi.toFixed(0)}${st.rsi >= 70 ? " · 과열" : st.rsi <= 30 ? " · 침체" : ""}</b></div></div></div>`;
  }
  // 관련 뉴스
  h += `<div class="box"><h3>관련 뉴스</h3>` + ((s.news || []).map(n => `<a class="news" href="${esc(n.link)}" target="_blank" rel="noopener" style="border-top-color:#eceef1">${logoHTML(s, true)}<div><div class="t">${esc(n.title)}</div><div class="m">${esc(n.source)} · ${timeAgo(n.time)}</div></div></a>`).join("") || `<div class="sub" style="margin:0">최근 3일 뉴스가 없어요</div>`) + `</div>`;
  if (s.notes?.length) h += `<div class="sub" style="margin-top:8px">${s.notes.map(esc).join(" · ")}</div>`;
  return h + `</div>`;
}

function boxHTML(s) {
  const b = s.stats?.box;
  if (!b) return "";
  const head = b.state === "박스 안" ? `${b.days}거래일째 횡보 중` : `${b.days}거래일 박스를 오늘 ${b.state === "위로 돌파" ? "위로 돌파" : "아래로 이탈"}`;
  const pos = b.pos == null ? null : Math.max(0, Math.min(100, b.pos));
  return `<div class="box"><h3>박스권 <span class="tag ${b.state === "박스 안" ? "t-box" : b.state === "위로 돌파" ? "t-up" : "t-dn"}">${esc(head)}</span></h3>
    <div class="kv">
      <div>위 가격 (저항)<b>${won(b.top, s.market)}</b></div>
      <div>아래 가격 (지지)<b>${won(b.bottom, s.market)}</b></div>
      <div>박스 시작일<b>${esc(md(b.since))}</b>${esc(b.since)}</div>
      <div>박스 폭<b>${b.width}%</b></div></div>
    ${pos != null && b.state === "박스 안" ? `<div class="boxbar"><i style="left:${pos}%"></i></div><div class="legend"><span>아래 ${won(b.bottom, s.market)}</span><span>지금 박스의 ${pos}% 높이</span><span>위 ${won(b.top, s.market)}</span></div>` : ""}
    <div class="sub" style="margin:10px 0 0">토스 차트에 그리기: 사각형 도구로 <b>${esc(md(b.since))}</b>의 <b>${won(b.top, s.market)}</b>에서 오늘의 <b>${won(b.bottom, s.market)}</b>까지 끌어요. 자세한 방법은 아래 '박스권 읽는 법'. (${esc(b.rule)})</div></div>`;
}

function flowHTML(s) {
  const f = flowOf(s);
  if (s.market !== "KR") return `<div class="box"><h3>수급</h3><div class="sub" style="margin:0">해외 종목은 외국인·기관 매매 자료가 제공되지 않아요.</div></div>`;
  if (!f || !f.days) return `<div class="box"><h3>수급</h3><div class="sub" style="margin:0">아직 수급 자료가 없어요. 집 PC에서 클로드코드에 "수급 업데이트해줘"라고 하면 채워요.${f?.notes?.length ? " (" + f.notes.map(esc).join(" · ") + ")" : ""}</div></div>`;
  const when = `${f.date ? esc(md(f.date)) + " 거래 기준" : ""}`;
  const px = s.stats?.price;
  const money = sh => {   // 주 수 × 현재가 = 대략 금액
    if (sh == null || !px) return "—";
    const v = sh * px, a = Math.abs(v), sign = v > 0 ? "+" : v < 0 ? "−" : "";
    return sign + (a >= 1e8 ? bigWon(a) : `${Math.round(a / 1e4).toLocaleString("ko-KR")}만`) + "원";
  };
  const WHO = ["외국인", "기관", "개인"];
  const verb = v => v > 0 ? "샀어요" : v < 0 ? "팔았어요" : "거의 안 했어요";
  let h = `<div class="box ${f.watch ? "box-watch" : ""}"><h3>수급 · 누가 사고 팔았나 <span class="sub" style="margin:0;font-weight:400">${when}</span></h3>`;
  // 한 줄 요약 (최근 5일 합계)
  const parts = WHO.filter(w => f[w]).map(w => {
    const x = f[w], st = Math.abs(x.streak) >= 3 ? ` (${Math.abs(x.streak)}일 연속)` : "";
    return `<b>${w}</b>은 <b class="${cls(x.sum5)}">${money(Math.abs(x.sum5 || 0)).replace("+", "")}</b> ${verb(x.sum5)}${st}`;
  });
  h += `<div class="fsum">최근 5일 동안 ${parts.join(", ")}.</div>`;
  // 칸 그림: 한 칸 = 하루. 빨강 = 산 날, 파랑 = 판 날, 진할수록 많이
  if (f.days?.length) {
    const d = f.days.slice().reverse();     // 왼쪽이 오래된 날
    const cell = (v, mx) => {
      const a = v ? Math.max(.18, Math.min(1, Math.abs(v) / mx)) : 0;
      const bg = !v ? "#e5e8eb" : v > 0 ? `rgba(240,68,82,${a})` : `rgba(49,130,246,${a})`;
      return `<i style="background:${bg}"></i>`;
    };
    h += `<div class="fgrid"><span></span><div class="fdays"><span>${esc(md(d[0].date))}</span><span>→ ${esc(md(d[d.length - 1].date))} (최근)</span></div><span class="r">5일 합계</span>`;
    for (const w of WHO) {
      if (!f[w]) continue;
      const mx = Math.max(1, ...d.map(r => Math.abs(r[w] || 0)));
      h += `<span class="fwho">${w}</span><div class="fcells">${d.map(r => cell(r[w], mx)).join("")}</div><span class="r ${cls(f[w].sum5)}"><b>${money(f[w].sum5)}</b></span>`;
    }
    h += `</div><div class="flegend"><span><i style="background:rgba(240,68,82,.85)"></i>산 날</span><span><i style="background:rgba(49,130,246,.85)"></i>판 날</span><span>색이 진할수록 많이 · 한 칸 = 하루</span></div>`;
    h += `<details class="fnum"><summary>날짜별 숫자 보기</summary><table><tr><th>날짜</th>${WHO.map(w => `<th>${w}</th>`).join("")}</tr>` +
      f.days.map(r => `<tr><td>${esc(md(r.date))}</td>${WHO.map(w => `<td class="${cls(r[w])}">${money(r[w])}</td>`).join("")}</tr>`).join("") +
      `</table><div class="sub" style="margin:6px 0 0">금액은 산·판 주식 수 × 현재가로 계산한 대략 값이에요.</div></details>`;
  }
  // 평소와 다른 점 (뜻 풀이 포함)
  h += `<div class="sec-title" style="margin-top:14px">평소와 다른 점</div>`;
  h += f.signals.length ? f.signals.map(x => `<div class="sigrow"><span class="sig ${x.dir}"><span class="${x.dir}">${esc(x.text)}</span></span>${meaning(x) ? `<div class="mean">${esc(meaning(x))}</div>` : ""}</div>`).join("")
    : `<div class="sub" style="margin:0 0 8px">평소와 크게 다른 점은 없어요</div>`;
  if (f.보유율 || f.공매도) {
    h += `<div class="kv" style="margin-top:6px">`;
    if (f.보유율) h += `<div>외국인 보유율<b>${f.보유율.now.toFixed(2)}%</b><span class="${cls(f.보유율.chg20)}">20일 동안 ${f.보유율.chg20 > 0 ? "+" : ""}${f.보유율.chg20.toFixed(2)}%p</span></div>`;
    if (f.공매도) h += `<div>공매도 비중<b>${f.공매도.today == null ? "—" : f.공매도.today.toFixed(1) + "%"}</b>평소 ${f.공매도.avg == null ? "—" : f.공매도.avg.toFixed(1) + "%"}</div>`;
    h += `</div>`;
  }
  if (f.notes?.length) h += `<div class="sub" style="margin:8px 0 0">${f.notes.map(esc).join(" · ")}</div>`;
  return h + `</div>`;
}

// ── 읽는 법·성적·안내 ─────────────────────────────────
function drawGuide() {
  $("guide-ma").innerHTML = guideHTML(MA_GUIDE);
  $("guide-flow").innerHTML = guideHTML(GUIDE);
  $("guide-box").innerHTML = guideHTML(BOX_GUIDE);
}
// 매일 평가(score.json)와 맞추기 놀이(game.json)를 한 모양으로 합친다
function predictions() {
  const a = (state.score?.rows || []).filter(r => r.direction).map(r => ({ src: "관심", ticker: r.ticker, name: r.name, dir: r.direction,
    from: r.ref_date, ret: r.ret3, hit: r.status === "끝" ? r.dir_hit : null }));
  const b = (state.game?.picks || []).map(p => ({ src: p.group === "확신" ? "확신" : p.group === "미국섹터" ? "미국" : p.group ? "관심" : "놀이", ticker: p.ticker, name: p.name, dir: p.direction, prob: p.prob_up, from: p.ref_date,
    to: p.target_date || p.due, ref: p.ref_price, basis: p.basis, why: p.why, sec: p.sector, now: p.now, rv: p.review, h: p.h || (p.group === "미국섹터" ? null : 3), star: p.star, ret: p.ret, hit: p.hit }));
  return [...a, ...b];
}
// 기다리는 예측의 지금 가격 (기준일 뒤에 새로 받은 가격이 있을 때만)
function nowPrice(p) {
  const s = (state.latest?.stocks || []).find(x => x.ticker === p.ticker)?.stats;
  let v = p.now?.price ?? s?.price, d = p.now?.date ?? s?.date;
  if (v == null) for (const slot of Object.values(state.briefs[(state.index?.briefs || []).slice(-1)[0]]?.slots || {}))
    for (const x of slot.indices || []) if (x.name === p.name) { v = x.value; d = x.date; }
  if (v == null || !d || !(p.basis ? d >= p.from : d > p.from)) return null;
  return { v, ret: (v / p.ref - 1) * 100 };
}
// 틀린 이유 검토: 원인별 개수, 크게 빗나간 예측, 유형별 성적과 경고
function reviewHTML() {
  const v = state.game?.review; if (!v?.n) return "";
  const C = [["시장", "시장 전체가 반대로"], ["섹터", "섹터가 통째로 반대로"], ["종목", "그 종목만 따로"], ["작은 흔들림", "1% 안쪽 (이유 없음)"]];
  const big = state.game.picks.filter(p => p.review?.big).sort((a, b) => Math.abs(b.review.ret) - Math.abs(a.review.ret));
  const seen = new Set(), bigs = big.filter(p => !seen.has(p.ticker) && seen.add(p.ticker)).slice(0, 5);
  const st = k => k.alert ? `<b class="no">⚠ 방법 다시 보기</b>` : k.n < 20 || k.days < 5 ? `자료 쌓는 중 (${k.n}/20건)` : `<b class="ok">말한 확률만큼 맞는 중</b>`;
  return `<div class="sc-h">🔍 왜 틀렸나 <span class="sub">매일 아침·저녁 자동 검토 · 예측 ${v.n}개 중 반대로 간 것 ${v.wrong}개</span></div>
    <div class="rv-c">${C.map(([k, t]) => `<div>${t}<b>${v.causes[k] || 0}개</b></div>`).join("")}</div>
    ${bigs.length ? `<div class="rv-b"><b>크게 빗나간 예측 (7% 넘게)</b>${bigs.map(p => { const r = p.review; return `<p><b>${esc(p.name)}</b> ${md(p.ref_date)}에 ${p.direction} 예측 → ${pct(r.ret, 1)} = 시장 ${pct(r["시장"], 1)}, ${esc(r.sector_name || "섹터")} ${pct(r["섹터"], 1)}, 이 종목만 ${pct(r["종목"], 1)}${r.news?.length ? `<br><span>${esc(r.news[0])}</span>` : ""}</p>`; }).join("")}</div>` : ""}
    <div class="rv-k">${v.kinds.map(k => `<div><span>${esc(k.kind)}${k.kind === "급등 뒤 내림" ? `<small>틀리면 크게 틀리기 쉬운 유형</small>` : ""}</span><span>${k.n ? `${k.hit}/${k.n} 맞음` : "채점 전"}${k.waiting ? ` · 대기 ${k.waiting}` : ""}</span><span>${st(k)}</span></div>`).join("")}</div>`;
}
function drawScore() {
  const every = predictions(), all = every.filter(p => p.src !== "미국"), usa = every.filter(p => p.src === "미국");
  if (!all.length) { $("score").innerHTML = `<div class="sub" style="margin:10px 0 0">아직 채점할 예측이 없어요. 예측하고 3거래일이 지나면 자동으로 채점돼요.</div>`; return; }
  const done = all.filter(p => p.hit != null).sort((a, b) => b.from.localeCompare(a.from) || a.name.localeCompare(b.name));
  const wait = all.filter(p => p.hit == null);
  const hits = l => l.filter(p => p.hit).length, rate = l => l.length ? Math.round(hits(l) / l.length * 100) : null;
  const r = rate(done), arrow = d => `<b class="${d === "오름" ? "up" : "dn"}">${d === "오름" ? "↑ 오름" : "↓ 내림"}</b>`;
  const val = (v, t) => /^\d+$/.test(t) ? num(v) + "원" : v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const verdict = r == null ? "아직 채점이 끝난 예측이 없어요." :
    `동전 던지기(50%)${r > 50 ? "보다 잘 맞히고 있어요" : r < 50 ? "보다 못 맞히고 있어요" : "와 같아요"}.${done.length < 30 ? ` 다만 ${done.length}건뿐이라 실력을 말하기엔 아직 적어요.` : ""}`;
  const small = (label, l) => `<div>${label}<b>${rate(l) == null ? "—" : rate(l) + "%"}</b>${hits(l)}/${l.length}건</div>`;
  const brier = state.game?.summary?.brier;
  const when = `${f.date ? esc(md(f.date)) + " 거래 기준" : ""}`;
  const px = s.stats?.price;
  const money = sh => {   // 주 수 × 현재가 = 대략 금액
    if (sh == null || !px) return "—";
    const v = sh * px, a = Math.abs(v), sign = v > 0 ? "+" : v < 0 ? "−" : "";
    return sign + (a >= 1e8 ? bigWon(a) : `${Math.round(a / 1e4).toLocaleString("ko-KR")}만`) + "원";
  };
  const WHO = ["외국인", "기관", "개인"];
  const verb = v => v > 0 ? "샀어요" : v < 0 ? "팔았어요" : "거의 안 했어요";
  let h = `<div class="box ${f.watch ? "box-watch" : ""}"><h3>수급 · 누가 사고 팔았나 <span class="sub" style="margin:0;font-weight:400">${when}</span></h3>`;
  // 한 줄 요약 (최근 5일 합계)
  const parts = WHO.filter(w => f[w]).map(w => {
    const x = f[w], st = Math.abs(x.streak) >= 3 ? ` (${Math.abs(x.streak)}일 연속)` : "";
    return `<b>${w}</b>은 <b class="${cls(x.sum5)}">${money(Math.abs(x.sum5 || 0)).replace("+", "")}</b> ${verb(x.sum5)}${st}`;
  });
  h += `<div class="fsum">최근 5일 동안 ${parts.join(", ")}.</div>`;
  // 칸 그림: 한 칸 = 하루. 빨강 = 산 날, 파랑 = 판 날, 진할수록 많이
  if (f.days?.length) {
    const d = f.days.slice().reverse();     // 왼쪽이 오래된 날
    const cell = (v, mx) => {
      const a = v ? Math.max(.18, Math.min(1, Math.abs(v) / mx)) : 0;
      const bg = !v ? "#e5e8eb" : v > 0 ? `rgba(240,68,82,${a})` : `rgba(49,130,246,${a})`;
      return `<i style="background:${bg}"></i>`;
    };
    h += `<div class="fgrid"><span></span><div class="fdays"><span>${esc(md(d[0].date))}</span><span>→ ${esc(md(d[d.length - 1].date))} (최근)</span></div><span class="r">5일 합계</span>`;
    for (const w of WHO) {
      if (!f[w]) continue;
      const mx = Math.max(1, ...d.map(r => Math.abs(r[w] || 0)));
      h += `<span class="fwho">${w}</span><div class="fcells">${d.map(r => cell(r[w], mx)).join("")}</div><span class="r ${cls(f[w].sum5)}"><b>${money(f[w].sum5)}</b></span>`;
    }
    h += `</div><div class="flegend"><span><i style="background:rgba(240,68,82,.85)"></i>산 날</span><span><i style="background:rgba(49,130,246,.85)"></i>판 날</span><span>색이 진할수록 많이 · 한 칸 = 하루</span></div>`;
    h += `<details class="fnum"><summary>날짜별 숫자 보기</summary><table><tr><th>날짜</th>${WHO.map(w => `<th>${w}</th>`).join("")}</tr>` +
      f.days.map(r => `<tr><td>${esc(md(r.date))}</td>${WHO.map(w => `<td class="${cls(r[w])}">${money(r[w])}</td>`).join("")}</tr>`).join("") +
      `</table><div class="sub" style="margin:6px 0 0">금액은 산·판 주식 수 × 현재가로 계산한 대략 값이에요.</div></details>`;
  }
  // 평소와 다른 점 (뜻 풀이 포함)
  h += `<div class="sec-title" style="margin-top:14px">평소와 다른 점</div>`;
  h += f.signals.length ? f.signals.map(x => `<div class="sigrow"><span class="sig ${x.dir}"><span class="${x.dir}">${esc(x.text)}</span></span>${meaning(x) ? `<div class="mean">${esc(meaning(x))}</div>` : ""}</div>`).join("")
    : `<div class="sub" style="margin:0 0 8px">평소와 크게 다른 점은 없어요</div>`;
  if (f.보유율 || f.공매도) {
    h += `<div class="kv" style="margin-top:6px">`;
    if (f.보유율) h += `<div>외국인 보유율<b>${f.보유율.now.toFixed(2)}%</b><span class="${cls(f.보유율.chg20)}">20일 동안 ${f.보유율.chg20 > 0 ? "+" : ""}${f.보유율.chg20.toFixed(2)}%p</span></div>`;
    if (f.공매도) h += `<div>공매도 비중<b>${f.공매도.today == null ? "—" : f.공매도.today.toFixed(1) + "%"}</b>평소 ${f.공매도.avg == null ? "—" : f.공매도.avg.toFixed(1) + "%"}</div>`;
    h += `</div>`;
  }
  if (f.notes?.length) h += `<div class="sub" style="margin:8px 0 0">${f.notes.map(esc).join(" · ")}</div>`;
  return h + `</div>`;
}

// ── 읽는 법·성적·안내 ─────────────────────────────────
function drawGuide() {
  $("guide-ma").innerHTML = guideHTML(MA_GUIDE);
  $("guide-flow").innerHTML = guideHTML(GUIDE);
  $("guide-box").innerHTML = guideHTML(BOX_GUIDE);
}
// 매일 평가(score.json)와 맞추기 놀이(game.json)를 한 모양으로 합친다
function predictions() {
  const a = (state.score?.rows || []).filter(r => r.direction).map(r => ({ src: "관심", ticker: r.ticker, name: r.name, dir: r.direction,
    from: r.ref_date, ret: r.ret3, hit: r.status === "끝" ? r.dir_hit : null }));
  const b = (state.game?.picks || []).map(p => ({ src: p.group === "확신" ? "확신" : p.group === "미국섹터" ? "미국" : p.group ? "관심" : "놀이", ticker: p.ticker, name: p.name, dir: p.direction, prob: p.prob_up, from: p.ref_date,
    to: p.target_date || p.due, ref: p.ref_price, basis: p.basis, why: p.why, sec: p.sector, now: p.now, rv: p.review, h: p.h || (p.group === "미국섹터" ? null : 3), star: p.star, ret: p.ret, hit: p.hit }));
  return [...a, ...b];
}
// 기다리는 예측의 지금 가격 (기준일 뒤에 새로 받은 가격이 있을 때만)
function nowPrice(p) {
  const s = (state.latest?.stocks || []).find(x => x.ticker === p.ticker)?.stats;
  let v = p.now?.price ?? s?.price, d = p.now?.date ?? s?.date;
  if (v == null) for (const slot of Object.values(state.briefs[(state.index?.briefs || []).slice(-1)[0]]?.slots || {}))
    for (const x of slot.indices || []) if (x.name === p.name) { v = x.value; d = x.date; }
  if (v == null || !d || !(p.basis ? d >= p.from : d > p.from)) return null;
  return { v, ret: (v / p.ref - 1) * 100 };
}
// 틀린 이유 검토: 원인별 개수, 크게 빗나간 예측, 유형별 성적과 경고
function reviewHTML() {
  const v = state.game?.review; if (!v?.n) return "";
  const C = [["시장", "시장 전체가 반대로"], ["섹터", "섹터가 통째로 반대로"], ["종목", "그 종목만 따로"], ["작은 흔들림", "1% 안쪽 (이유 없음)"]];
  const big = state.game.picks.filter(p => p.review?.big).sort((a, b) => Math.abs(b.review.ret) - Math.abs(a.review.ret));
  const seen = new Set(), bigs = big.filter(p => !seen.has(p.ticker) && seen.add(p.ticker)).slice(0, 5);
  const st = k => k.alert ? `<b class="no">⚠ 방법 다시 보기</b>` : k.n < 20 || k.days < 5 ? `자료 쌓는 중 (${k.n}/20건)` : `<b class="ok">말한 확률만큼 맞는 중</b>`;
  return `<div class="sc-h">🔍 왜 틀렸나 <span class="sub">매일 아침·저녁 자동 검토 · 예측 ${v.n}개 중 반대로 간 것 ${v.wrong}개</span></div>
    <div class="rv-c">${C.map(([k, t]) => `<div>${t}<b>${v.causes[k] || 0}개</b></div>`).join("")}</div>
    ${bigs.length ? `<div class="rv-b"><b>크게 빗나간 예측 (7% 넘게)</b>${bigs.map(p => { const r = p.review; return `<p><b>${esc(p.name)}</b> ${md(p.ref_date)}에 ${p.direction} 예측 → ${pct(r.ret, 1)} = 시장 ${pct(r["시장"], 1)}, ${esc(r.sector_name || "섹터")} ${pct(r["섹터"], 1)}, 이 종목만 ${pct(r["종목"], 1)}${r.news?.length ? `<br><span>${esc(r.news[0])}</span>` : ""}</p>`; }).join("")}</div>` : ""}
    <div class="rv-k">${v.kinds.map(k => `<div><span>${esc(k.kind)}${k.kind === "급등 뒤 내림" ? `<small>틀리면 크게 틀리기 쉬운 유형</small>` : ""}</span><span>${k.n ? `${k.hit}/${k.n} 맞음` : "채점 전"}${k.waiting ? ` · 대기 ${k.waiting}` : ""}</span><span>${st(k)}</span></div>`).join("")}</div>`;
}
function drawScore() {
  const every = predictions(), all = every.filter(p => p.src !== "미국"), usa = every.filter(p => p.src === "미국");
  if (!all.length) { $("score").innerHTML = `<div class="sub" style="margin:10px 0 0">아직 채점할 예측이 없어요. 예측하고 3거래일이 지나면 자동으로 채점돼요.</div>`; return; }
  const done = all.filter(p => p.hit != null).sort((a, b) => b.from.localeCompare(a.from) || a.name.localeCompare(b.name));
  const wait = all.filter(p => p.hit == null);
  const hits = l => l.filter(p => p.hit).length, rate = l => l.length ? Math.round(hits(l) / l.length * 100) : null;
  const r = rate(done), arrow = d => `<b class="${d === "오름" ? "up" : "dn"}">${d === "오름" ? "↑ 오름" : "↓ 내림"}</b>`;
  const val = (v, t) => /^\d+$/.test(t) ? num(v) + "원" : v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const verdict = r == null ? "아직 채점이 끝난 예측이 없어요." :
    `동전 던지기(50%)${r > 50 ? "보다 잘 맞히고 있어요" : r < 50 ? "보다 못 맞히고 있어요" : "와 같아요"}.${done.length < 30 ? ` 다만 ${done.length}건뿐이라 실력을 말하기엔 아직 적어요.` : ""}`;
  const small = (label, l) => `<div>${label}<b>${rate(l) == null ? "—" : rate(l) + "%"}</b>${hits(l)}/${l.length}건</div>`;
  const brier = state.game?.summary?.brier;
  const card = p => { const n = nowPrice(p), good = n && (p.dir === "오름" ? n.ret > 0 : n.ret < 0);
    return `<div class="pk"><div class="pk-t"><span class="pk-n">${esc(p.name)}</span>${arrow(p.dir)}</div>
      <div class="pk-p"><i style="width:${p.prob}%"></i></div><div class="pk-m">오를 확률 <b>${p.prob}%</b></div>
      <div class="pk-m">예측일 <b>${md(p.from)}</b> → 채점일 <b>${md(p.to)}</b> 종가</div>
      <div class="pk-m">기준 ${val(p.ref, p.ticker)}${p.basis ? (p.basis.includes("장중") ? ` (${md(p.from)} 장중 가격)` : " (장 시작 전 가격)") : ` (${md(p.from)} 종가)`}</div>
      <div class="pk-m">${n ? `지금 ${val(n.v, p.ticker)} <b class="${cls(n.ret)}">${pct(n.ret, 1)}</b> · <span class="pk-g ${good ? "ok" : "no"}">${n.ret === 0 ? "그대로" : good ? "맞는 중" : "틀리는 중"}</span>` : "아직 새 가격이 없어요"}</div>
      ${p.why ? `<div class="pk-w">${esc(p.why)}</div>` : ""}</div>`; };
  const when = p => `<span class="d"><i>예측</i> ${md(p.from)}${p.to ? `<br><i>채점</i> <b>${md(p.to)}</b>` : ""}</span>`;
  // 예측과 반대로 간 이유 (review.py가 매일 아침·저녁에 나눠 적은 것)
  const why = p => { const v = p.rv; if (!v?.wrong || v.cause === "작은 흔들림") return "";
    const say = { "시장": `시장 전체 ${pct(v["시장"], 1)}`, "섹터": `${v.sector_name || "같은"} 섹터가 시장보다 ${pct(v["섹터"], 1)}`, "종목": `이 종목만 따로 ${pct(v["종목"], 1)}` }, up = p.dir === "내림" ? 1 : -1;
    const l = ["시장", "섹터", "종목"].filter(k => k === v.cause || v[k] * up >= 2).sort((a, b) => (v[b] - v[a]) * up).map(k => say[k]);
    return `<span class="y">${v.big ? "<b>크게 빗나감</b> · " : ""}왜? ${esc(l.join(" · "))}</span>`; };
  const row = p => `<div class="sc-row">${when(p)}<span class="n">${esc(p.name)}</span>
    <span class="rt ${p.dir === "오름" ? "up" : "dn"}">${p.dir === "오름" ? "↑오름" : "↓내림"}${p.prob != null ? ` · ${Math.round(p.dir === "오름" ? p.prob : 100 - p.prob)}%` : ""}</span><span class="${cls(p.ret)} v">${pct(p.ret, 1)}</span>
    <span class="h ${p.hit ? "ok" : "no"}">${p.hit ? "맞음" : "틀림"}</span>${why(p)}</div>`;
  // 같은 종목·같은 날 예측을 1일·2일·3일 뒤로 나란히 묶는다
  const group = l => { const m = new Map(); l.forEach(p => { const k = p.ticker + p.from; m.has(k) || m.set(k, []); m.get(k).push(p); }); return [...m.values()].map(v => v.sort((a, b) => a.h - b.h)); };
  const cell = p => { const n = p.hit != null ? { ret: p.ret } : nowPrice(p), ok = p.hit != null ? p.hit : !n || n.ret === 0 ? null : (n.ret > 0) === (p.dir === "오름");
    return `<div class="hz ${p.dir === "오름" ? "up" : "dn"}"><span>${p.h}일 뒤 · <b>${md(p.to)}</b></span><strong>${p.dir === "오름" ? "↑오름" : "↓내림"} ${Math.round(p.dir === "오름" ? p.prob : 100 - p.prob)}%${p.star ? " ⭐" : ""}</strong>
      <em class="${ok ? "ok" : "no"}">${n ? `<b class="${cls(n.ret)}">${pct(n.ret, 1)}</b> ` : ""}${ok == null ? "대기" : p.hit != null ? (ok ? "맞음" : "틀림") : ok ? "맞는 중" : "틀리는 중"}</em></div>`; };
  const hzCard = v => { const p = v[0], w = v.find(x => why(x)), refs = [...new Set(v.map(x => val(x.ref, x.ticker)))];
    return `<div class="pk"><div class="pk-t"><span class="pk-n">${esc(p.name)}${p.sec ? ` <small>${esc(p.sec)}</small>` : ""}</span><span class="pk-d">예측 <b>${md(p.from)}</b></span></div>
      <div class="pk-m">기준 ${refs.join(" / ")}${p.basis ? (p.basis.includes("장중") ? " (장중 가격)" : " (장 시작 전 가격)") : ` (${md(p.from)} 종가)`}</div>
      <div class="hzs">${v.map(cell).join("")}</div>${w ? `<div class="pk-w rvw">${why(w)}</div>` : ""}${v.filter(x => x.why).slice(0, 1).map(x => `<div class="pk-w">${esc(x.why)}</div>`).join("")}</div>`; };
  const pend = src => { const l = all.filter(p => p.src === src && p.h), keep = new Set(l.filter(p => p.hit == null).map(p => p.ticker + p.from));   // 1·2일이 먼저 채점돼도 3일이 끝날 때까지 같이 보여 준다
    return group(l.filter(p => keep.has(p.ticker + p.from))).sort((a, b) => b[0].from.localeCompare(a[0].from) || b.length - a.length || a[0].name.localeCompare(b[0].name)); };
  const byH = l => [1, 2, 3].map(h => { const d = l.filter(p => p.h === h && p.hit != null); return `${h}일 ${d.length ? `${hits(d)}/${d.length} 맞음` : "채점 전"}`; }).join(" · ");
  // 같은 날 같은 종목을 다른 기준 가격으로 두 번 예측한 것은 따로 보여 준다
  const pendLive = () => pend("놀이").flatMap(v => new Set(v.map(p => p.h)).size === v.length ? [v] : v.map(p => [p]));
  const live = wait.filter(p => p.src === "놀이").sort((a, b) => b.from.localeCompare(a.from) || a.name.localeCompare(b.name)), daily = wait.filter(p => p.src === "관심" && p.ref == null);
  const byConf = l => l.sort((a, b) => Math.abs(b.prob - 50) - Math.abs(a.prob - 50) || a.name.localeCompare(b.name));
  const many = byConf(wait.filter(p => p.src === "관심" && p.ref != null)).sort((a, b) => b.from.localeCompare(a.from)), sure = wait.filter(p => p.src === "확신").sort((a, b) => b.from.localeCompare(a.from));
  const usWait = byConf(usa.filter(p => p.hit == null)), usDone = usa.filter(p => p.hit != null);
  const side = p => { const n = nowPrice(p); return !n || n.ret === 0 ? null : (n.ret > 0) === (p.dir === "오름"); };
  const priced = many.filter(p => side(p) != null), mrow = p => { const n = nowPrice(p), g = side(p);
    return `<div class="sc-row">${when(p)}<span class="n">${esc(p.name)}${p.sec ? `<small>${esc(p.sec)}</small>` : ""}</span><span class="rt ${p.dir === "오름" ? "up" : "dn"}">${p.dir === "오름" ? "↑오름" : "↓내림"} · ${Math.round(p.dir === "오름" ? p.prob : 100 - p.prob)}%</span>
      <span class="${cls(n?.ret)} v">${n ? pct(n.ret, 1) : "—"}</span><span class="h ${g ? "ok" : "no"}">${g == null ? "대기" : g ? "맞는 중" : "틀리는 중"}</span>${g === false ? why(p) : ""}</div>`; };
  $("score").innerHTML = `<div class="sc-hero"><div class="sc-num"><b>${r == null ? "—" : r + "%"}</b><span>오를지 내릴지<br>${done.length}개 중 ${hits(done)}개 맞음</span></div>
      <div class="sc-bar"><i style="width:${r || 0}%"></i><u></u><em>동전 던지기 50%</em></div><p>${verdict}</p></div>
    <div class="score-big sc-3">${small("⭐ 확신 예측", done.filter(p => p.src === "확신"))}${small("맞추기 놀이", done.filter(p => p.src === "놀이"))}${small("관심종목", done.filter(p => p.src === "관심"))}
      <div>확률 오차<b>${brier == null ? "—" : brier.toFixed(3)}</b>0.25보다 낮아야 실력</div></div>
    <div class="sc-h">⭐ 확신 예측 <span class="sub">18개 섹터 170종목 중 확신이 큰 것만, 섹터마다 1개씩 · 과거 검증 적중 56~60%</span></div>
    <div class="sc-key">보는 법: 종목마다 <b>1일·2일·3일 뒤</b> 종가가 기준 가격보다 오를지 내릴지예요. 날짜는 채점일, %는 그 방향일 확률, ⭐는 특히 확신이 큰 날이에요.<br>채점일 전에는 “맞는 중/틀리는 중”, 채점일 종가가 나오면 “맞음/틀림”으로 확정돼요.<br>지금까지: ${byH(all.filter(p => p.src === "확신"))}</div>
    ${sure.length ? `<div class="pks">${pend("확신").slice(0, 12).map(hzCard).join("")}</div>` : `<div class="sub" style="margin:4px 0 0">지금은 기준을 넘은 종목이 없어요.</div>`}
    ${usa.length ? `<div class="sc-h">🇺🇸 미국 섹터 한 달 예측 <span class="sub">20거래일 뒤 오를 확률 · 과거에 오른 비율이라 위 성적에는 넣지 않아요${usDone.length ? ` · 지금까지 ${hits(usDone)}/${usDone.length} 맞음` : ""}</span></div>
      <div class="sc-many">${usWait.slice(0, 6).map(mrow).join("")}</div>${usWait.length > 6 ? `<details class="sc-more"><summary>나머지 ${usWait.length - 6}개 더 보기</summary><div class="sc-many">${usWait.slice(6).map(mrow).join("")}</div></details>` : ""}` : ""}
    ${live.length ? `<div class="sc-h">지금 걸어둔 예측 <span class="sub">${byH(all.filter(p => p.src === "놀이"))}</span></div><div class="pks">${pendLive().map(hzCard).join("")}</div>` : ""}
    ${many.length ? `<div class="sc-h">관심종목 예측 <span class="sub">${many.length}개${priced.length ? ` · 지금 ${priced.length}개 중 ${priced.filter(side).length}개 맞는 중` : ""}</span></div>
      <div class="sc-many">${many.slice(0, 8).map(mrow).join("")}</div>${many.length > 8 ? `<details class="sc-more"><summary>나머지 ${many.length - 8}개 더 보기</summary><div class="sc-many">${many.slice(8).map(mrow).join("")}</div></details>` : ""}` : ""}
    ${daily.length ? `<div class="sc-wait">채점 기다리는 매일 평가 ${daily.length}건: ${daily.map(p => `${esc(p.name)} ${p.dir === "오름" ? "↑" : "↓"}`).join(" · ")}</div>` : ""}
    ${reviewHTML()}
    ${done.length ? `<div class="sc-h">채점 끝난 예측 <span class="sub">최근 순 · 채점일까지 등락</span></div>${done.slice(0, 5).map(row).join("")}
      ${done.length > 5 ? `<details class="sc-more"><summary>나머지 ${done.length - 5}건 더 보기</summary>${done.slice(5).map(row).join("")}</details>` : ""}` : ""}
    <div class="mn-f" style="margin:10px 0 0">기준 가격 → 채점일 정규장 종가로 자동 채점해요 (국내 15:30). 배당은 더하지 않아요. '지금' 가격은 몇십 분 늦을 수 있어요.</div>`;
}
function drawNotes() {
  const ns = [...(state.latest?.notes || [])];
  ns.push("시세: FinanceDataReader · 뉴스: 구글 뉴스 · 수급: 토스증권 Open API(조회 전용)");
  ns.push("시세·뉴스는 GitHub가 자동으로 모아요: 07:00(월~토), 장중 09~15시 20분마다·18:00(월~금). PC를 켜 둘 필요 없어요. GitHub 사정으로 몇 분~수십 분 늦을 수 있어요.");
  ns.push("토스 수급과 Claude 요약·평가는 집 PC에서 클로드코드에 말하면 채워요 (API 요금 없음).");
  $("notes").innerHTML = ns.map(n => `<p>${esc(n)}</p>`).join("");
}

async function loadDay(d) {
  if (d && !state.briefs[d]) state.briefs[d] = await getJSON(`../data/briefs/${d}.json`);
  if (d && !(d in state.claude)) state.claude[d] = await getJSON(`../data/claude/${d}.json`);
}
// 최근 며칠의 한국 날짜 (Claude 평가 파일은 집 PC가 올려서 목록 대신 날짜로 직접 찾는다)
function recentDays(n) {
  const out = [], t = Date.now() + 9 * 3600e3;
  for (let i = n - 1; i >= 0; i--) out.push(new Date(t - i * 86400e3).toISOString().slice(0, 10));
  return out;
}

// ── 섹터 흐름: 돈이 들어오는/빠지는 섹터, 대장주가 먼저 움직이는지 ─────────────
// 추천이 아니라 '어느 섹터가 요즘 강한지'를 한눈에 보는 표. 숫자는 모두 자료에서 계산.
const FLOW_RULE = {   // 기간별 기준 (%·%p). 오늘은 작게, 20일은 크게
  "오늘": { big: 2, gap: 2, rel: 1 }, "5일": { big: 3, gap: 3, rel: 2 }, "20일": { big: 6, gap: 6, rel: 4 },
  breadthIn: 0.6, breadthOut: 0.4,   // 20일선 위 종목 비율
};
// 대장주는 같은 시장 안에서 정한다 (국내끼리, 미국끼리). 미국·한국은 장 시간이 달라 섞어 비교하면 틀린다
function leadState(L, F, R) {
  if (F == null) return null;
  if (L >= R.big && L - F >= R.gap) return "대장주 먼저 출발";
  if (L >= R.big && F >= R.big) return "함께 오르는 중";
  if (F >= R.big && L - F <= -R.gap) return "작은 종목이 먼저";
  if (L <= -R.big && L - F <= -R.gap) return "대장주 먼저 하락";
  if (L <= -R.big && F <= -R.big) return "함께 내리는 중";
  return "잠잠";
}
const LEAD_ORDER = ["대장주 먼저 출발", "대장주 먼저 하락", "작은 종목이 먼저", "함께 오르는 중", "함께 내리는 중", "잠잠"];
function sectorFlows(span) {
  const key = span === "오늘" ? "chg" : span === "20일" ? "chg20" : "chg5";
  const R = FLOW_RULE[span] || FLOW_RULE["5일"];
  const byT = Object.fromEntries((state.latest?.stocks || []).map(s => [s.ticker, s]));
  const avg = a => { const v = a.filter(x => x != null && isFinite(x)); return v.length ? v.reduce((p, q) => p + q, 0) / v.length : null; };
  const allRet = avg((state.latest?.stocks || []).filter(s => s.stats).map(s => s.stats[key]));
  return { allRet, key, R, rows: (state.latest?.sectors || []).map(sec => {
    const ss = sec.tickers.map(t => byT[t]).filter(s => s?.stats && s.stats[key] != null);
    if (!ss.length) return null;
    const groups = ["KR", "US"].map(mk => {
      const g = ss.filter(s => s.market === mk).sort((a, b) => (b.marcap || 0) - (a.marcap || 0));
      if (!g.length) return null;
      const leader = g[0], rest = g.slice(1);
      const L = leader.stats[key], F = rest.length ? avg(rest.map(s => s.stats[key])) : null;
      return { mk, leader, rest, L, F, state: leadState(L, F, R) };
    }).filter(Boolean);
    const states = groups.map(g => g.state).filter(Boolean);
    const lead = LEAD_ORDER.find(x => states.includes(x)) || "비교 불가";
    const leadMk = groups.find(g => g.state === lead)?.mk;
    const ret = avg(ss.map(s => s.stats[key]));
    const above = ss.filter(s => (s.stats.ma?.gap20 ?? 0) > 0).length;
    // 국내 종목 외국인+기관 5일 순매수 (주식 수 × 오늘 가격 ≈ 금액, 억원)
    let money = null, nMoney = 0;
    for (const s of ss) {
      const f = flowOf(s);
      if (s.market !== "KR" || !f?.["외국인"] || !f?.["기관"]) continue;
      money = (money || 0) + ((f["외국인"].sum5 || 0) + (f["기관"].sum5 || 0)) * s.stats.price / 1e8; nMoney++;
    }
    const rel = allRet == null ? null : ret - allRet, breadth = above / ss.length;
    const hasFlow = nMoney >= 1;
    let money_state = "중립";
    if (rel != null && rel >= R.rel && breadth >= FLOW_RULE.breadthIn) money_state = !hasFlow || money >= 0 ? "돈 들어오는 중" : "강세 · 외인·기관은 매도";
    else if (rel != null && rel <= -R.rel && breadth <= FLOW_RULE.breadthOut) money_state = !hasFlow || money <= 0 ? "돈 빠지는 중" : "약세 · 외인·기관은 매수";
    return { name: sec.name, n: ss.length, ret, rel, above, breadth, groups, lead, leadMk, money, nMoney, money_state };
  }).filter(Boolean) };
}

// ── 섹터 지도 (트리맵): 네모 크기 = 시가총액(또는 같은 크기), 색 = 등락률 ─────────
function squarify(items, x, y, w, h) {   // items: [{v}] 큰 순. 화면 비율이 정사각형에 가깝게 나눈다
  const out = [], total = items.reduce((a, b) => a + b.v, 0);
  if (!total || w <= 0 || h <= 0) return out;
  let rest = items.map(it => ({ ...it, a: it.v / total * w * h }));
  const worst = (row, side) => {
    const s = row.reduce((a, b) => a + b.a, 0), mx = Math.max(...row.map(r => r.a)), mn = Math.min(...row.map(r => r.a));
    return Math.max(side * side * mx / (s * s), (s * s) / (side * side * mn));
  };
  while (rest.length) {
    const side = Math.min(w, h);
    let n = 1;
    while (n < rest.length && worst(rest.slice(0, n + 1), side) <= worst(rest.slice(0, n), side)) n++;
    const row = rest.slice(0, n), s = row.reduce((a, b) => a + b.a, 0);
    if (w >= h) { const cw = s / h; let yy = y; for (const r of row) { const rh = r.a / cw; out.push({ ...r, x, y: yy, w: cw, h: rh }); yy += rh; } x += cw; w -= cw; }
    else { const rh = s / w; let xx = x; for (const r of row) { const rw = r.a / rh; out.push({ ...r, x: xx, y, w: rw, h: rh }); xx += rw; } y += rh; h -= rh; }
    rest = rest.slice(n);
  }
  return out;
}
function heatColor(v, lim) {   // 0 = 회색, +lim 이상 = 진한 빨강, -lim 이하 = 진한 파랑
  if (v == null) return "#5b616b";
  const t = Math.max(-1, Math.min(1, v / lim)), k = Math.abs(t);
  const base = [70, 76, 86], up = [226, 41, 56], dn = [33, 104, 224];
  const c = (t >= 0 ? up : dn).map((x, i) => Math.round(base[i] + (x - base[i]) * Math.pow(k, 0.8)));
  return `rgb(${c.join(",")})`;
}
function drawMap(key) {
  const lim = { chg: 3, chg5: 8, chg20: 15 }[key];
  const byT = Object.fromEntries((state.latest?.stocks || []).map(s => [s.ticker, s]));
  const mk = state.mapMkt, inMk = s => mk === "전체" || (mk === "국내") === (s.market === "KR");
  const caps = (state.latest?.stocks || []).map(s => s.marcap).filter(Boolean).sort((a, b) => a - b);
  const midCap = caps[Math.floor(caps.length / 2)] || 1;
  const size = s => state.mapSize === "같은 크기" ? 1 : (s.marcap || midCap);
  const secs = (state.latest?.sectors || []).map(sec => {
    const ss = sec.tickers.map(t => byT[t]).filter(s => s?.stats && inMk(s));
    const v = ss.reduce((a, s) => a + size(s), 0);
    const wsum = ss.reduce((a, s) => a + size(s) * (s.stats[key] ?? 0), 0);
    return { name: sec.name, ss, v, ret: v ? wsum / v : null };
  }).filter(x => x.ss.length).sort((a, b) => b.v - a.v);
  const box = $("flow"), W = Math.max(280, box.clientWidth || 600), H = Math.round(W < 600 ? W * 1.45 : W * 0.62);
  const HEAD = 15;
  let h = `<div class="tm" style="height:${H}px">`;
  for (const sr of squarify(secs, 0, 0, W, H)) {
    const g = 1;   // 섹터 사이 틈
    const sx = sr.x + g, sy = sr.y + g, sw = sr.w - 2 * g, sh = sr.h - 2 * g;
    const head = sw > 46 && sh > 34 ? HEAD : 0;
    h += `<div class="tm-sec" style="left:${sx}px;top:${sy}px;width:${sw}px;height:${sh}px">` +
      (head ? `<div class="tm-sh" data-sec="${esc(sr.name)}">${esc(sr.name)} <b>${pct(sr.ret, 1)}</b></div>` : "");
    const tiles = squarify(sr.ss.map(s => ({ s, v: size(s) })).sort((a, b) => b.v - a.v), 0, head, sw, sh - head);
    for (const t of tiles) {
      const s = t.s, v = s.stats[key], big = t.w > 64 && t.h > 40, mid = t.w > 38 && t.h > 24;
      const fs = Math.max(10, Math.min(22, Math.sqrt(t.w * t.h) / 5.2));
      h += `<div class="tm-t" data-t="${esc(s.ticker)}" title="${esc(sr.name)} · ${esc(s.name)} ${pct(v, 1)}" style="left:${t.x}px;top:${t.y}px;width:${t.w}px;height:${t.h}px;background:${heatColor(v, lim)}">` +
        (mid ? `<span class="tm-n" style="font-size:${big ? fs : 10}px">${esc(s.name)}</span><span class="tm-v" style="font-size:${big ? Math.max(10, fs * 0.72) : 9.5}px">${pct(v, 1)}</span>` : "") + `</div>`;
    }
    h += `</div>`;
  }
  h += `</div>`;
  const legend = [-lim, -lim / 2, 0, lim / 2, lim].map(x => `<span style="background:${heatColor(x, lim)}">${x > 0 ? "+" : ""}${x}%</span>`).join("");
  h += `<div class="tm-leg">${legend}</div>`;
  h += `<div class="bfoot">네모 크기 = ${state.mapSize === "시총" ? "시가총액" : "모두 같은 크기"} · 색 = ${state.flowSpan === "오늘" ? "오늘" : "최근 " + state.flowSpan} 등락률 (빨강 상승 · 파랑 하락) · 섹터 이름 옆 숫자는 섹터 평균${state.mapSize === "시총" ? "(시총 가중)" : ""} · 종목을 누르면 아래 상세가 열려요${mk === "전체" ? " · 전체에서는 미국 대형주가 크게 보여요" : ""}</div>`;
  box.innerHTML = h;
  box.querySelectorAll(".tm-t").forEach(e => e.onclick = () => openStock(e.dataset.t));
  box.querySelectorAll(".tm-sh").forEach(e => e.onclick = () => {
    state.tab = e.dataset.sec; state.open = null; state.filter = "전체"; localStorage.setItem("tab", state.tab); drawList();
    $("sec-list").scrollIntoView({ block: "start", behavior: "smooth" });
  });
}

// ── 돈의 양: 거래대금(얼마나 거래됐나) + 외인·기관 순매수 금액(들어왔나 빠졌나) — 국내만 ──
const won2 = v => { if (v == null || !isFinite(v)) return "—"; const a = Math.abs(v), sg = v < 0 ? "-" : "";
  return a >= 1e12 ? sg + (a / 1e12).toFixed(a >= 1e13 ? 0 : 1) + "조" : sg + Math.round(a / 1e8).toLocaleString() + "억"; };
const sgnWon = v => (v > 0 ? "+" : "") + won2(v);
function moneyOf(s, span) {   // 한 종목의 기간 거래대금·평소·외인기관 순매수(원)
  const n = span === "오늘" ? 1 : span === "20일" ? 20 : 5, fdays = span === "오늘" ? 1 : span === "20일" ? 10 : 5;
  const a = s.stats?.amt, amt = a?.["d" + n];
  const base = a?.["b" + n] != null ? a["b" + n] * (n - 1 + (a.frac ?? 1)) : null;   // 장중이면 오늘은 지난 만큼만
  const days = (flowOf(s)?.days || []).slice(0, fdays);
  const ok = days.length && days.some(d => d["외국인"] != null || d["기관"] != null);
  const net = ok ? days.reduce((t, d) => t + ((d["외국인"] || 0) + (d["기관"] || 0)) * s.stats.price, 0) : null;
  return { amt, base, net, fdays: days.length };
}
function sectorMoney(span) {
  const byT = Object.fromEntries((state.latest?.stocks || []).map(s => [s.ticker, s]));
  const key = span === "오늘" ? "chg" : span === "20일" ? "chg20" : "chg5";
  const kr = (state.latest?.stocks || []).filter(s => s.market === "KR" && s.stats);
  const allRet = kr.length ? kr.reduce((t, s) => t + (s.stats[key] ?? 0), 0) / kr.length : 0;
  let total = 0;
  const rows = (state.latest?.sectors || []).map(sec => {
    const ss = sec.tickers.map(t => byT[t]).filter(s => s?.market === "KR" && s.stats);
    if (!ss.length) return null;
    const ms = ss.map(s => ({ s, ...moneyOf(s, span) }));
    const amt = ms.reduce((t, m) => t + (m.amt || 0), 0), base = ms.reduce((t, m) => t + (m.base || 0), 0);
    const nets = ms.filter(m => m.net != null), net = nets.length ? nets.reduce((t, m) => t + m.net, 0) : null;
    const ret = ss.reduce((t, s) => t + (s.stats[key] ?? 0), 0) / ss.length;
    total += amt;
    return { name: sec.name, ms, amt, base, ratio: base ? amt / base : null, net, ret, rel: ret - allRet };
  }).filter(r => r && r.amt);
  rows.forEach(r => { r.share = total ? r.amt / total : 0; });
  return { rows, total };
}
function moneyTag(r, small = 0.01) {
  if (r.net == null) return ["", ""];
  if (Math.abs(r.net) < r.amt * small) return ["", "거의 그대로"];   // 거래대금의 1% 미만이면 의미 없는 크기
  const hot = r.ratio != null && r.ratio >= 1.2, cold = r.ratio != null && r.ratio < 0.85;
  if (r.net > 0 && hot) return ["in", "돈 몰리는 중"];
  if (r.net > 0 && r.rel <= 0) return ["nx", "값은 아직, 돈이 먼저"];
  if (r.net > 0) return ["in2", "들어오는 중"];
  if (r.net < 0 && r.rel > 0) return ["mix", "값은 강세, 큰손은 파는 중"];
  if (r.net < 0 && hot) return ["out", "거래 늘며 빠지는 중"];
  if (r.net < 0 && cold) return ["out2", "관심 식는 중"];
  return ["out2", "빠지는 중"];
}
function drawMoney(span) {
  const { rows, total } = sectorMoney(span);
  const fdate = Object.values(state.flows?.stocks || {}).map(x => x.date).filter(Boolean).sort().pop();
  const fd = `${fdate ? md(fdate) + "까지 " : ""}${span === "오늘" ? "하루" : span === "20일" ? "10일" : "5일"}`;
  const stale = fdate && fdate < (state.latest?.stocks || []).filter(s => s.market === "KR" && s.stats).map(s => s.stats.date).sort().pop();
  const sorted = [...rows].sort((a, b) => (b.net ?? -Infinity) - (a.net ?? -Infinity));
  const mx = Math.max(1, ...rows.map(r => Math.abs(r.net || 0)));
  let h = stale ? `<div class="mn-warn">외인·기관 수급은 ${md(fdate)}까지 자료예요 (집 PC에서 run_flows.bat를 돌리면 최신으로 바뀌어요). 거래대금은 최신이에요.</div><div class="mn">` : `<div class="mn">`;
  for (const r of sorted) {
    const [cls, tag] = moneyTag(r), w = r.net == null ? 0 : Math.sqrt(Math.abs(r.net) / mx) * 50;   // 제곱근: 작은 섹터도 보이게
    h += `<div class="mn-r" data-sec="${esc(r.name)}"><span class="mn-n">${esc(r.name)}</span>` +
      `<span class="mn-bar"><i class="${r.net >= 0 ? "p" : "m"}" style="width:${w}%;${r.net >= 0 ? "left:50%" : `right:50%`}"></i></span>` +
      `<span class="mn-v ${r.net > 0 ? "up" : r.net < 0 ? "dn" : ""}">${r.net == null ? "수급 없음" : sgnWon(r.net)}</span>` +
      `<span class="mn-a">${won2(r.amt)} · ${r.ratio == null ? "" : `평소 ×${r.ratio.toFixed(1)}`}</span>` +
      `<span class="mn-t ${cls}">${tag}</span></div>`;
  }
  h += `</div><div class="mn-f">· <b>±억</b> = ${fd} 외국인+기관이 산 금액 − 판 금액 (주식 수 × 지금 가격으로 어림). +면 큰손 돈이 들어온 것, −면 빠진 것 (막대는 작은 섹터도 보이게 줄여 그렸어요, 정확한 크기는 숫자로)<br>` +
    `· 오른쪽 = 그 섹터에서 거래된 돈(거래대금)과 평소(그 전 기간 하루 평균) 대비 몇 배인지. ×1.2 이상이면 평소보다 돈이 몰려 북적이는 것<br>` +
    `· 시장 전체로 보면 누가 사면 누가 판 것(외인·기관 순매수 ≈ 개인 순매도)이라, '돈이 몰린다' = 거래가 몰리고 큰손이 사는 쪽이라는 뜻이에요 · 이름을 누르면 아래 목록에서 그 섹터가 열려요</div>`;
  const box = $("flow");
  box.innerHTML = h;
  box.querySelectorAll(".mn-r").forEach(e => e.onclick = () => {
    state.tab = e.dataset.sec; state.open = null; state.filter = "전체"; localStorage.setItem("tab", state.tab); drawList();
    $("sec-list").scrollIntoView({ block: "start", behavior: "smooth" });
  });
}

// 미국: 섹터 ETF 거래대금 + 추정 순유입 (실제 매수 주체 자료가 아니라 가격·거래량으로 어림)
const usd = v => { if (v == null || !isFinite(v)) return "—"; const a = Math.abs(v), sg = v < 0 ? "-" : "";
  return a >= 1e8 ? `${sg}$${(a / 1e8).toFixed(a >= 1e10 ? 0 : 1)}억` : `${sg}$${Math.round(a / 1e6)}백만`; };
function drawMoneyUS(span) {
  const n = span === "오늘" ? 1 : span === "20일" ? 20 : 5, key = span === "오늘" ? "chg" : span === "20일" ? "chg20" : "chg5";
  const src = state.latest?.us_sectors || [];
  const box = $("flow");
  if (!src.length) { box.innerHTML = `<div class="bempty">미국 섹터 자료가 아직 없어요. 다음 자동 수집 뒤에 보여요.</div>`; return; }
  const avg = src.reduce((t, x) => t + (x[key] ?? 0), 0) / src.length;
  const rows = src.map(x => {
    const amt = x.amt?.["d" + n], base = x.amt?.["b" + n] != null ? x.amt["b" + n] * n : null;
    return { name: x.name, etf: x.etf, amt, ratio: base ? amt / base : null, net: x.flow?.["d" + n] ?? null, ret: x[key], rel: (x[key] ?? 0) - avg, date: x.date };
  }).filter(r => r.amt).sort((a, b) => (b.net ?? -Infinity) - (a.net ?? -Infinity));
  const mx = Math.max(1, ...rows.map(r => Math.abs(r.net || 0)));
  let h = `<div class="mn">`;
  for (const r of rows) {
    const [tc, tag] = moneyTag(r, 0.1), w = r.net == null ? 0 : Math.sqrt(Math.abs(r.net) / mx) * 50;
    h += `<div class="mn-r us"><span class="mn-n">${esc(r.name)} <small>${esc(r.etf)}</small></span>` +
      `<span class="mn-bar"><i class="${r.net >= 0 ? "p" : "m"}" style="width:${w}%;${r.net >= 0 ? "left:50%" : "right:50%"}"></i></span>` +
      `<span class="mn-v ${r.net > 0 ? "up" : r.net < 0 ? "dn" : ""}">${r.net == null ? "—" : (r.net > 0 ? "+" : "") + usd(r.net)}</span>` +
      `<span class="mn-a">${usd(r.amt)} · ${r.ratio == null ? "" : `평소 ×${r.ratio.toFixed(1)} · `}<span class="${cls(r.ret)}">${pct(r.ret, 1)}</span></span>` +
      `<span class="mn-t ${tc}">${tag}</span></div>`;
  }
  const d = rows.map(r => r.date).sort().pop();
  h += `</div><div class="mn-f">· 미국은 외국인·기관이 얼마나 샀는지 공개되지 않아서, 섹터마다 대표 ETF(이름 옆 기호)의 거래로 어림해요 · ${md(d)} 종가 기준<br>` +
    `· <b>±$</b> = 추정 순유입: 날마다 종가가 그날 고가 쪽에서 끝났으면 +, 저가 쪽이면 −로 보고 거래대금을 곱해 ${span === "오늘" ? "그날" : "최근 " + span} 더한 값이에요. 실제로 누가 샀는지가 아니라 '사려는 힘이 셌는지'를 본 추정치예요 (막대는 작은 섹터도 보이게 줄여 그렸어요)<br>` +
    `· 오른쪽 = ETF 거래대금 · 평소 대비 몇 배 · 기간 등락률 · 반도체(SMH)는 기술(XLK)과 종목이 일부 겹쳐요</div>`;
  box.innerHTML = h;
}

function drawFlow() {
  if (!$("flow")) return;
  const spans = ["오늘", "5일", "20일"];
  if (!spans.includes(state.flowSpan)) state.flowSpan = "5일";
  $("flow-seg").innerHTML = spans.map(k => `<span class="${k === state.flowSpan ? "on" : ""}">${k}</span>`).join("");
  document.querySelectorAll("#flow-seg span").forEach(e => e.onclick = () => { state.flowSpan = e.textContent; localStorage.setItem("flowSpan", state.flowSpan); drawFlow(); });
  const segs = (id, opts, cur, set) => {
    $(id).innerHTML = opts.map(k => `<span class="${k === cur ? "on" : ""}">${k}</span>`).join("");
    document.querySelectorAll(`#${id} span`).forEach(e => e.onclick = () => { set(e.textContent); drawFlow(); });
  };
  const VIEWS = ["돈의 양", "등락률 지도", "대장주 흐름"];
  if (!VIEWS.includes(state.flowView)) state.flowView = "돈의 양";
  segs("flowview-seg", VIEWS, state.flowView, v => { state.flowView = v; localStorage.setItem("flowView", v); });
  const isMap = state.flowView === "등락률 지도";
  $("mapmkt-seg").style.display = $("mapsize-seg").style.display = isMap ? "" : "none";
  if (state.flowView === "돈의 양") {
    $("mapmkt-seg").style.display = "";
    segs("mapmkt-seg", ["국내", "미국"], state.moneyMkt, v => { state.moneyMkt = v; localStorage.setItem("moneyMkt", v); });
    if (state.moneyMkt === "미국") {
      $("flow-sub").textContent = `미국 섹터별로 돈이 얼마나 오갔고(거래대금), 사려는 힘이 셌는지(+) 팔려는 힘이 셌는지(−) · 섹터 ETF로 어림`;
      drawMoneyUS(state.flowSpan); return;
    }
    $("flow-sub").textContent = `섹터별로 돈이 얼마나 오갔고(거래대금), 외국인·기관 돈이 들어왔는지(+) 빠졌는지(−) · 국내 종목`;
    drawMoney(state.flowSpan); return;
  }
  segs("mapmkt-seg", ["국내", "해외", "전체"], state.mapMkt, v => { state.mapMkt = v; localStorage.setItem("mapMkt", v); });
  segs("mapsize-seg", ["시총", "같은 크기"], state.mapSize, v => { state.mapSize = v; localStorage.setItem("mapSize", v); });
  const { allRet, rows, key, R } = sectorFlows(state.flowSpan);
  if (isMap) {
    $("flow-sub").textContent = `한눈에 보는 섹터 지도 · ${state.flowSpan === "오늘" ? "오늘" : "최근 " + state.flowSpan} 등락률 · '대장주 흐름'에서 대장주가 먼저 움직이는지 봐요`;
    drawMap(key);
    // 지금 돈이 있는 곳 / 다음 후보 (예측이 아니라 '먼저 움직이는 신호'만 모음)
    const mkOk = r => state.mapMkt === "전체" || r.groups.some(g => g.mk === (state.mapMkt === "국내" ? "KR" : "US"));
    const now = rows.filter(r => mkOk(r) && r.money_state === "돈 들어오는 중").sort((a, b) => b.rel - a.rel);
    const nowSet = new Set(now.map(r => r.name));
    const today = Object.fromEntries(sectorFlows("오늘").rows.map(r => [r.name, r]));
    const m20 = Object.fromEntries(sectorFlows("20일").rows.map(r => [r.name, r]));
    const next = [];
    for (const r of rows) {
      if (nowSet.has(r.name) || !mkOk(r)) continue;
      const why = [];
      if (r.lead === "대장주 먼저 출발") why.push("대장주가 먼저 출발");
      if (r.money_state === "약세 · 외인·기관은 매수") why.push("값은 약한데 외인·기관이 사는 중");
      else if (r.nMoney && r.money > 0 && (r.rel ?? 0) < 0) why.push("덜 올랐는데 외인·기관 5일 순매수");
      const t = today[r.name], m = m20[r.name];
      if (t && m && (t.rel ?? 0) >= 1 && (m.rel ?? 0) < 0) why.push("한 달 쉬다가 오늘 반등");
      if (why.length) next.push({ r, why });
    }
    next.sort((a, b) => b.why.length - a.why.length);
    const chip = (n, w) => `<span class="nx-c" data-sec="${esc(n)}"><b>${esc(n)}</b>${w ? ` <i>${esc(w)}</i>` : ""}</span>`;
    const box = document.createElement("div"); box.className = "nx";
    box.innerHTML = `<div class="nx-r"><span class="nx-h in">지금 돈이 있는 곳</span>${now.length ? now.slice(0, 5).map(r => chip(r.name, pct(r.rel, 1) + " (평균보다)")).join("") : `<span class="nx-e">뚜렷이 몰린 섹터 없음</span>`}</div>
      <div class="nx-r"><span class="nx-h nx2">다음 후보</span>${next.length ? next.slice(0, 6).map(x => chip(x.r.name, x.why.join(" · "))).join("") : `<span class="nx-e">먼저 움직이는 신호가 보이는 섹터 없음</span>`}</div>
      <div class="nx-f">'다음 후보'는 예측이 아니라 먼저 움직이는 신호(대장주 선행 · 외인·기관 매수 · 쉬던 섹터 반등)가 보이는 곳이에요. 신호가 많은 순. 이름을 누르면 아래 목록에서 그 섹터가 열려요.</div>`;
    $("flow").prepend(box);
    box.querySelectorAll(".nx-c").forEach(e => e.onclick = () => {
      state.tab = e.dataset.sec; state.open = null; state.filter = "전체"; localStorage.setItem("tab", state.tab); drawList();
      $("sec-list").scrollIntoView({ block: "start", behavior: "smooth" });
    });
    return;
  }
  if (!rows.length) { $("flow").innerHTML = `<div class="bempty">섹터 자료가 없어요.</div>`; return; }
  rows.sort((a, b) => (b.rel ?? -99) - (a.rel ?? -99));
  const span = state.flowSpan === "오늘" ? "오늘" : `최근 ${state.flowSpan}`;
  const fd = state.flows?.collected_at ? ` · 수급 ${state.flows.collected_at.replace("T", " ").slice(5, 16)}` : " · 수급 자료 없음";
  $("flow-sub").textContent = `${span} 섹터 평균 수익률을 전체 ${(state.latest?.stocks || []).length}종목 평균(${pct(allRet, 1)})과 비교 · 위일수록 강한 섹터${fd} · 추천이 아니라 흐름 요약이에요`;
  const ins = rows.filter(r => r.money_state === "돈 들어오는 중"), outs = rows.filter(r => r.money_state === "돈 빠지는 중");
  const leadFirst = rows.filter(r => r.lead === "대장주 먼저 출발");
  const mkName = m => m === "KR" ? "국내" : "미국";
  const maxAbs = Math.max(...rows.map(r => Math.abs(r.rel ?? 0)), 1);
  const nm = list => list.length ? list.map(r => `<b>${esc(r.name)}</b>`).join(" · ") : `<span class="sub" style="margin:0">없음</span>`;
  let h = `<div class="fl-sum">
    <div><span class="fl-dot in"></span>돈 들어오는 중 ${nm(ins)}</div>
    <div><span class="fl-dot out"></span>돈 빠지는 중 ${nm(outs)}</div>
    <div><span class="fl-dot lead"></span>대장주 먼저 출발 ${nm(leadFirst)}</div></div>`;
  const leadCls = { "대장주 먼저 출발": "lead", "함께 오르는 중": "in", "작은 종목이 먼저": "mid", "대장주 먼저 하락": "out", "함께 내리는 중": "out", "잠잠": "calm", "비교 불가": "calm" };
  const moneyCls = { "돈 들어오는 중": "in", "돈 빠지는 중": "out", "강세 · 외인·기관은 매도": "mix", "약세 · 외인·기관은 매수": "mix", "중립": "calm" };
  const stock = s => `<span class="fl-st" data-t="${esc(s.ticker)}">${esc(s.name)} <b class="${cls(s.stats[key])}">${pct(s.stats[key], 1)}</b></span>`;
  h += `<div class="fl-rows">` + rows.map(r => {
    const w = Math.min(50, Math.abs(r.rel ?? 0) / maxAbs * 50);
    const bar = `<div class="fl-bar"><span class="fl-mid"></span><span class="fl-fill ${(r.rel ?? 0) >= 0 ? "pos" : "neg"}" style="${(r.rel ?? 0) >= 0 ? "left:50%" : `left:${50 - w}%`};width:${w}%"></span></div>`;
    const money = r.money == null ? "" : ` · 외인+기관 5일 <b class="${cls(r.money)}">${r.money >= 0 ? "+" : ""}${Math.round(r.money).toLocaleString()}억</b>`;
    return `<div class="fl-row" data-sec="${esc(r.name)}">
      <div class="fl-top"><span class="fl-name">${esc(r.name)}</span><span class="fl-tag ${moneyCls[r.money_state]}">${esc(r.money_state)}</span>${r.lead === "잠잠" || r.lead === "비교 불가" ? "" : `<span class="fl-tag ${leadCls[r.lead]}">${r.leadMk && r.groups.length > 1 ? mkName(r.leadMk) + " " : ""}${esc(r.lead)}</span>`}<span class="fl-ret ${cls(r.ret)}">${pct(r.ret, 1)}</span></div>
      ${bar}
      <div class="fl-meta">전체보다 <b class="${cls(r.rel)}">${r.rel >= 0 ? "+" : ""}${(r.rel ?? 0).toFixed(1)}%p</b> · 20일선 위 ${r.above}/${r.n}${money}</div>
      ${r.groups.map(g => `<div class="fl-lead"><span class="fl-lab">${r.groups.length > 1 ? mkName(g.mk) + " " : ""}대장</span>${stock(g.leader)}${g.rest.length ? `<span class="fl-lab">나머지 ${g.rest.length}개 평균</span><b class="${cls(g.F)}">${pct(g.F, 1)}</b>` : ""}</div>`).join("")}
    </div>`;
  }).join("") + `</div>`;
  h += `<div class="bfoot">대장 = 같은 시장(국내끼리·미국끼리) 안 시가총액 1위 · '대장주 먼저 출발' = ${state.flowSpan} 동안 대장이 ${R.big}% 이상 오르고 나머지 평균보다 ${R.gap}%p 이상 앞섬 · '돈 들어오는 중' = 섹터 평균이 전체보다 ${R.rel}%p 이상 강하고 20일선 위 종목이 ${FLOW_RULE.breadthIn * 100}% 이상이며, 국내 종목의 외인+기관 5일 순매수가 마이너스가 아님 · 외인+기관 금액은 순매수 주식 수 × 오늘 가격으로 낸 대략값 · 미국 종목은 날짜가 하루 늦어요 · 섹터를 누르면 아래 종목 목록이 열려요</div>`;
  $("flow").innerHTML = h;
  document.querySelectorAll("#flow .fl-st").forEach(e => e.onclick = ev => { ev.stopPropagation(); openStock(e.dataset.t); });
  document.querySelectorAll("#flow .fl-row").forEach(e => e.onclick = () => {
    state.tab = e.dataset.sec; state.open = null; state.filter = "전체"; localStorage.setItem("tab", state.tab); drawList();
    $("sec-list").scrollIntoView({ block: "start", behavior: "smooth" });
  });
}

let _rz; window.addEventListener("resize", () => { clearTimeout(_rz); _rz = setTimeout(() => { if (state.flowView === "등락률 지도") drawFlow(); }, 200); });
function drawAll() { drawTop(); drawBoard(); drawFlow(); drawDates(); drawBrief(); drawList(); drawGuide(); drawScore(); drawNotes(); }
(async function init() {
  [state.latest, state.index, state.score, state.flows, state.game] = await Promise.all([getJSON("../data/latest.json"), getJSON("../data/index.json"), getJSON("../data/score.json"), getJSON("../data/flows.json"), getJSON("../data/game.json")]);
  if (!state.latest) { document.querySelector(".wrap").innerHTML = `<section class="card"><h2>자료가 아직 없어요</h2><p class="sub">GitHub 자동 수집이 한 번 돌면 채워져요.</p></section>`; return; }
  state.date = (state.index?.briefs || []).slice(-1)[0] || null;
  const days = recentDays(7);
  await Promise.all([loadDay(state.date), ...days.map(async d => { if (!(d in state.claude)) state.claude[d] = await getJSON(`../data/claude/${d}.json`); })]);
  state.claudeDates = days.filter(d => state.claude[d]);
  drawAll();
})();
