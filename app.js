/* 내 코인 상황판: 하이퍼리퀴드 공개 API만 씀 (키 필요 없음, 조회 전용) */
{
const API = "https://api.hyperliquid.xyz/info";
const WS_URL = "wss://api.hyperliquid.xyz/ws";
const COINS = ["BTC", "ETH", "SOL", "HYPE"];
const BOT_COINS = ["BTC", "ETH", "SOL"];
const TFS = [["5m", 300], ["15m", 900], ["1h", 3600], ["4h", 14400], ["1d", 86400]];
const WHALE_BASE = { BTC: 50000, ETH: 25000, SOL: 10000, HYPE: 10000 };
const WHALE_USD = c => WHALE_BASE[c] * (S.wx || 1);
// 서버 봇 config.py 와 같은 값
const CFG = { days: [35, 40, 45], mult: 1.5, volTarget: 0.35 * 1.5, maxLev: 2.0 * 1.5, volDays: 20, hiQ: 0.8, fundHot: 0.2, maxGross: 2.0 * 1.5 };
const TZ = -new Date().getTimezoneOffset() * 60;   // 차트 시간을 내 시간대로

const S = { showMine: true, showAuto: true, showChan: true, showFib: false, coin: "BTC", tf: "15m", candles: [], ctx: {}, daily: {}, fund7: {}, bot: null, whales: [], wsum: { B: 0, A: 0 }, book: null, sub: "rsi", showWhale: true, showWall: true, acct: null };
try { Object.assign(S, JSON.parse(localStorage.getItem("hlpage") || "{}")); } catch (e) {}
S.whales = []; S.wsum = { B: 0, A: 0 }; S.book = null;
const save = () => { try { localStorage.setItem("hlpage", JSON.stringify({ coin: S.coin, tf: S.tf, sub: S.sub, showWhale: S.showWhale, showWall: S.showWall, showMine: S.showMine, showAuto: S.showAuto, showChan: S.showChan, showFib: S.showFib, addr: S.addr, wx: S.wx })); } catch (e) {} };

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (x, d = 2) => Number(x).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const pxd = p => p >= 1000 ? 1 : p >= 10 ? 2 : p >= 1 ? 3 : 5;
const usd = x => { const a = Math.abs(x); const s = x < 0 ? "-" : ""; return a >= 1e9 ? s + "$" + fmt(a / 1e9, 2) + "B" : a >= 1e6 ? s + "$" + fmt(a / 1e6, 1) + "M" : a >= 1e3 ? s + "$" + fmt(a / 1e3, 0) + "K" : s + "$" + fmt(a, 0); };
const pct = (x, d = 2) => (x >= 0 ? "+" : "") + fmt(x * 100, d) + "%";
const cls = x => x > 0 ? "up" : x < 0 ? "dn" : "mute";
const sign = x => x > 0 ? 1 : x < 0 ? -1 : 0;
const hhmm = ms => new Date(ms).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });

async function info(body) {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (r.ok) return await r.json();
    } catch (e) {}
    await new Promise(r => setTimeout(r, 800 * (i + 1)));
  }
  throw new Error("하이퍼리퀴드 연결 실패");
}

/* ---------- 지표 계산 ---------- */
const sma = (a, n) => a.map((_, i) => { if (i < n - 1) return null; let s = 0; for (let j = i - n + 1; j <= i; j++) s += a[j]; return s / n; });
const ema = (a, n) => { const k = 2 / (n + 1); const o = []; a.forEach((x, i) => o.push(i ? o[i - 1] + k * (x - o[i - 1]) : x)); return o; };
function rsi(c, n = 14) {
  const o = Array(c.length).fill(null); let g = 0, l = 0;
  for (let i = 1; i < c.length; i++) {
    const d = c[i] - c[i - 1], up = Math.max(d, 0), dn = Math.max(-d, 0);
    if (i <= n) { g += up; l += dn; if (i === n) { g /= n; l /= n; o[i] = l ? 100 - 100 / (1 + g / l) : 100; } }
    else { g = (g * (n - 1) + up) / n; l = (l * (n - 1) + dn) / n; o[i] = l ? 100 - 100 / (1 + g / l) : 100; }
  }
  return o;
}
function macd(c) { const a = ema(c, 12), b = ema(c, 26); return a.map((x, i) => x - b[i]); }
const std = a => { const m = a.reduce((s, x) => s + x, 0) / a.length; return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
function quantile(a, q) { const s = [...a].sort((x, y) => x - y); const p = q * (s.length - 1), lo = Math.floor(p); return s[lo] + (s[Math.min(lo + 1, s.length - 1)] - s[lo]) * (p - lo); }

/* ---------- 봇 신호 (strategy.py 와 같은 계산) ---------- */
function direction(c) {
  const s = [], L = c.length - 1, e2 = ema(c, 2), s2 = sma(c, 2);
  for (const n of CFG.days) {
    const sn = sma(c, n)[L], en = ema(c, n)[L];
    s.push(sign(c[L] - sn), sign(e2[L] - en), sign(s2[L] - sn));
  }
  return { d: s.reduce((a, b) => a + b, 0) / s.length, votes: s };
}
function trendWeight(df, btcDir, apr, isBtc) {
  const c = df.map(r => r.c), { d, votes } = direction(c);
  const r = c.map((x, i) => i ? x / c[i - 1] - 1 : null);
  const v = c.map((_, i) => i >= 20 ? std(r.slice(i - 19, i + 1)) : null);
  const hl = df.slice(-CFG.volDays).map(x => Math.log(x.h / x.l) ** 2 / (4 * Math.log(2)));
  let ve = Math.sqrt(hl.reduce((a, b) => a + b, 0) / hl.length);
  if (!isFinite(ve) || ve <= 0) ve = v[v.length - 1];
  const lev = Math.min(CFG.volTarget / (ve * Math.sqrt(365)), CFG.maxLev);
  let m = 1; const why = [];
  const vv = v.slice(-365);
  if (vv.length === 365 && vv.every(x => x != null) && v[v.length - 1] > quantile(vv, CFG.hiQ)) { m *= 0.5; why.push("고변동성"); }
  if (!isBtc && sign(d) !== sign(btcDir)) { m *= 0.5; why.push("BTC와 반대"); }
  if ((d > 0 && apr > CFG.fundHot) || (d < 0 && apr < -CFG.fundHot)) { m *= 0.5; why.push("펀딩 과열"); }
  const L = c.length - 1;
  const mas = CFG.days.map(n => sma(c, n)[L]);
  return { w: d * lev * m, d, votes, lev, why, vol: ve * Math.sqrt(365), close: c[L], mas };
}
async function loadBot() {
  const now = Date.now();
  await Promise.all(BOT_COINS.map(async c => {
    const [rows, f] = await Promise.all([
      info({ type: "candleSnapshot", req: { coin: c, interval: "1d", startTime: now - 450 * 864e5, endTime: now } }),
      info({ type: "fundingHistory", coin: c, startTime: now - 8 * 864e5 })
    ]);
    S.daily[c] = rows.map(k => ({ t: k.t, o: +k.o, h: +k.h, l: +k.l, c: +k.c })).slice(0, -1);   // 진행 중인 오늘 봉 제외
    const fr = f.map(x => +x.fundingRate).slice(-168);
    S.fund7[c] = fr.length ? fr.reduce((a, b) => a + b, 0) / fr.length * 24 * 365 : 0;
  }));
  const btcDir = direction(S.daily.BTC.map(r => r.c)).d;
  const res = {};
  for (const c of BOT_COINS) res[c] = trendWeight(S.daily[c], btcDir, S.fund7[c], c === "BTC");
  const gross = BOT_COINS.reduce((s, c) => s + Math.abs(res[c].w) / 3, 0);
  const scale = gross > CFG.maxGross ? CFG.maxGross / gross : 1;
  for (const c of BOT_COINS) res[c].share = res[c].w / 3 * scale;   // 계좌 대비 비중
  S.bot = res;
  renderBot(); renderAcct(); renderBrief(); renderMarket();
}
function renderBot() {
  if (!S.bot) return;
  $("sig").innerHTML = BOT_COINS.map(c => {
    const b = S.bot[c], side = b.d > 0 ? "long" : b.d < 0 ? "short" : "flat";
    const lab = { long: "롱", short: "숏", flat: "관망" }[side];
    const eqTxt = S.acct ? ` · 약 ${usd(b.share * S.acct.eq)}` : "";
    return `<div class="card">
      <div class="row" style="justify-content:space-between"><b class="num">${c}</b><span class="pill ${side}">${lab}</span></div>
      <div class="v num ${cls(b.share)}">${b.share >= 0 ? "+" : ""}${fmt(b.share, 2)}배</div>
      <div class="s">계좌 대비 목표 노출${esc(eqTxt)}</div>
      <div class="dots" title="이평 신호 9개 (초록 = 위, 빨강 = 아래)">${b.votes.map(x => `<i class="${x > 0 ? "p" : x < 0 ? "n" : ""}"></i>`).join("")}</div>
      <div class="s">방향 ${b.d >= 0 ? "+" : ""}${fmt(b.d, 2)} · 변동성 연 ${fmt(b.vol * 100, 0)}% · 펀딩 연 ${pct(S.fund7[c], 1)}</div>
      <div class="s">이평 35/40/45일: ${b.mas.map(m => fmt(m, pxd(m))).join(" / ")}</div>
      <div class="s">절반 축소: ${b.why.length ? esc(b.why.join(", ")) : "없음"}</div>
    </div>`;
  }).join("");
}

/* ---------- 차트 ---------- */
const LW = window.LightweightCharts;
const base = { layout: { background: { color: "#0a0d18" }, textColor: "#8d95b5", fontFamily: "Space Grotesk, Noto Sans KR, sans-serif" }, grid: { vertLines: { color: "#141a2e" }, horzLines: { color: "#141a2e" } }, rightPriceScale: { borderColor: "#232b48" }, timeScale: { borderColor: "#232b48", timeVisible: true, secondsVisible: false }, crosshair: { mode: 0 } };
const chart = LW.createChart($("chart"), { ...base, autoSize: true });
const sub = LW.createChart($("sub"), { ...base, autoSize: true, timeScale: { ...base.timeScale, visible: true } });
const candle = chart.addCandlestickSeries({ upColor: "#1fc98b", downColor: "#f0475c", borderVisible: false, wickUpColor: "#1fc98b", wickDownColor: "#f0475c" });
const vol = chart.addHistogramSeries({ priceScaleId: "", priceFormat: { type: "volume" }, lastValueVisible: false, priceLineVisible: false });
vol.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
const MA_COL = ["#f3b544", "#4d78ff", "#c77dff"];
const maLines = MA_COL.map(color => chart.addLineSeries({ color, lineWidth: 1.5, lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false }));
const subA = sub.addLineSeries({ color: "#c77dff", lineWidth: 1.5, priceLineVisible: false });
const subB = sub.addLineSeries({ color: "#f3b544", lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
const subH = sub.addHistogramSeries({ priceLineVisible: false, lastValueVisible: false });
let guides = [], walls = [];
// 두 차트 시간축 맞추기
let syncing = false;
const sync = (a, b) => a.timeScale().subscribeVisibleLogicalRangeChange(r => { if (syncing || !r) return; syncing = true; b.timeScale().setVisibleLogicalRange(r); syncing = false; });
sync(chart, sub); sync(sub, chart);

const maDef = () => S.tf === "1d" ? CFG.days.map(n => ["SMA", n]) : [["EMA", 20], ["EMA", 50], ["EMA", 200]];
function drawAll(fit) {
  const k = S.candles; if (!k.length) return;
  const t = k.map(x => x.t / 1000 + TZ), c = k.map(x => x.c);
  candle.setData(k.map((x, i) => ({ time: t[i], open: x.o, high: x.h, low: x.l, close: x.c })));
  vol.setData(k.map((x, i) => ({ time: t[i], value: x.v * x.c, color: x.c >= x.o ? "rgba(31,201,139,.35)" : "rgba(240,71,92,.35)" })));
  const defs = maDef();
  const leg = [];
  defs.forEach(([kind, n], j) => {
    const a = kind === "SMA" ? sma(c, n) : ema(c, n);
    maLines[j].setData(a.map((v, i) => v == null || (kind === "EMA" && i < n - 1) ? { time: t[i] } : { time: t[i], value: v }));
    const last = a[a.length - 1];
    leg.push(`<span><b style="color:${MA_COL[j]}">${kind}${n}</b> ${last == null ? "—" : fmt(last, pxd(last))}</span>`);
  });
  if (S.tf === "1d") leg.push(`<span>일봉 이평선 = 봇이 보는 선</span>`);
  $("legend").innerHTML = leg.join("");
  guides.forEach(g => subA.removePriceLine(g)); guides = [];
  if (S.sub === "rsi") {
    const r = rsi(c);
    subA.setData(r.map((v, i) => v == null ? { time: t[i] } : { time: t[i], value: v }));
    subB.setData([]); subH.setData([]);
    guides = [70, 30].map(p => subA.createPriceLine({ price: p, color: "#4a5278", lineWidth: 1, lineStyle: 2, axisLabelVisible: false }));
  } else {
    const m = macd(c), s = ema(m, 9);
    subA.setData(m.map((v, i) => ({ time: t[i], value: v })));
    subB.setData(s.map((v, i) => ({ time: t[i], value: v })));
    subH.setData(m.map((v, i) => ({ time: t[i], value: v - s[i], color: v - s[i] >= 0 ? "rgba(31,201,139,.5)" : "rgba(240,71,92,.5)" })));
  }
  drawMarkers(); drawWalls(); drawAuto(); if (typeof drawMine === "function") drawMine();
  if (fit) { const n = k.length; chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, n - 120), to: n + 3 }); }
}
function drawMarkers() {
  if (!S.candles.length) { candle.setMarkers([]); return; }
  const sec = TFS.find(x => x[0] === S.tf)[1];
  const first = S.candles[0].t;
  const notes = typeof loadNotes === "function" ? loadNotes() : {};
  const mine = (S.showMine && S.trades ? S.trades : []).filter(t => t.coin === S.coin && t.time >= first).map(t => ({
    time: Math.floor(t.time / 1000 / sec) * sec + TZ, position: t.side === "B" ? "belowBar" : "aboveBar", shape: t.side === "B" ? "arrowUp" : "arrowDown",
    color: t.bot ? "#8d95b5" : "#4d9bff", size: 1.4, text: (t.bot ? "봇 " : "") + (DIR_KO[t.dir] || t.dir) + (notes[t.oid]?.text ? " · 메모" : "")
  }));
  const m = (S.showWhale ? S.whales : []).filter(w => w.coin === S.coin && w.time >= first && w.usd >= WHALE_USD(w.coin)).slice(0, 60).map(w => ({
    time: Math.floor(w.time / 1000 / sec) * sec + TZ, position: w.side === "B" ? "belowBar" : "aboveBar",
    color: w.side === "B" ? "#1fc98b" : "#f0475c", shape: "circle", size: Math.min(2.5, 0.6 + w.usd / WHALE_USD(w.coin) / 4)
  })).concat(mine).sort((a, b) => a.time - b.time);
  candle.setMarkers(m);
}
function drawWalls() {
  walls.forEach(w => candle.removePriceLine(w)); walls = [];
  if (!S.showWall || !S.book || S.book.coin !== S.coin) return;
  const [bids, asks] = S.book.levels;
  const top = (lv, n) => [...lv].sort((a, b) => b.sz * b.px - a.sz * a.px).slice(0, n);
  for (const b of top(bids, 1)) walls.push(candle.createPriceLine({ price: b.px, color: "rgba(31,201,139,.7)", lineWidth: 1, lineStyle: 1, title: "매수벽 " + usd(b.px * b.sz) }));
  for (const a of top(asks, 1)) walls.push(candle.createPriceLine({ price: a.px, color: "rgba(240,71,92,.7)", lineWidth: 1, lineStyle: 1, title: "매도벽 " + usd(a.px * a.sz) }));
}

/* ---------- 자동 지지·저항, 추세선 ---------- */
let autoLevels = [], autoLines = [];
function atr(k, n = 14) { const tr = k.map((x, i) => i ? Math.max(x.h - x.l, Math.abs(x.h - k[i - 1].c), Math.abs(x.l - k[i - 1].c)) : x.h - x.l); const a = tr.slice(-n); return a.reduce((s, x) => s + x, 0) / a.length; }
function pivots(k, w = 5) {
  const hi = [], lo = [];
  for (let i = w; i < k.length - w; i++) {
    let isH = true, isL = true;
    for (let j = i - w; j <= i + w; j++) { if (k[j].h > k[i].h) isH = false; if (k[j].l < k[i].l) isL = false; }
    if (isH) hi.push({ i, p: k[i].h }); if (isL) lo.push({ i, p: k[i].l });
  }
  return { hi, lo };
}
function analyze(k) {
  if (k.length < 60) return null;
  const A = atr(k), last = k[k.length - 1].c, { hi, lo } = pivots(k);
  // 지지·저항: 꼭지점 가격을 ATR 0.5배 안에서 묶고, 2번 이상 닿은 가격대만
  const pts = [...hi.map(x => ({ ...x, h: 1 })), ...lo.map(x => ({ ...x, h: 0 }))].sort((a, b) => a.p - b.p);
  const cl = [];
  for (const x of pts) { const c = cl[cl.length - 1]; if (c && x.p - c.ps[0] <= A * 0.6) c.ps.push(x.p), c.idx.push(x.i); else cl.push({ ps: [x.p], idx: [x.i] }); }
  const lv = cl.filter(c => c.ps.length >= 2).map(c => ({ p: c.ps.reduce((s, x) => s + x, 0) / c.ps.length, n: c.ps.length, lastI: Math.max(...c.idx) }));
  const score = l => l.n * 2 + l.lastI / k.length;
  const above = lv.filter(l => l.p > last).sort((a, b) => a.p - b.p).slice(0, 4).sort((a, b) => score(b) - score(a)).slice(0, 2);
  const below = lv.filter(l => l.p <= last).sort((a, b) => b.p - a.p).slice(0, 4).sort((a, b) => score(b) - score(a)).slice(0, 2);
  // 추세선: 최근 꼭지점 두 개를 잇고, 그 사이·이후에 종가가 선을 크게 뚫지 않은 것 중 가장 최근 것
  const line = (P, up) => {
    for (let b = P.length - 1; b >= 1; b--) for (let a = b - 1; a >= Math.max(0, b - 4); a--) {
      const p1 = P[a], p2 = P[b]; if (p2.i - p1.i < 8 || k.length - p1.i > 150) continue;
      if (up ? p2.p <= p1.p : p2.p >= p1.p) continue;
      const m = (p2.p - p1.p) / (p2.i - p1.i), at = i => p1.p + m * (i - p1.i);
      let ok = true;
      for (let i = p1.i; i <= p2.i && ok; i++) if (up ? k[i].c < at(i) - A * 0.3 : k[i].c > at(i) + A * 0.3) ok = false;
      if (!ok) continue;
      const end = k.length - 1;
      if (!(at(end) > 0) || Math.abs(at(end) / last - 1) > 0.4) continue;   // 너무 멀리 뻗은 선은 버림
      const broke = up ? k[end].c < at(end) - A * 0.2 : k[end].c > at(end) + A * 0.2;
      let off = 0;   // 평행 채널: 두 점 이후 반대쪽 끝까지의 거리
      for (let i = p1.i; i <= end; i++) off = up ? Math.max(off, k[i].h - at(i)) : Math.min(off, k[i].l - at(i));
      let bi = end;   // 이탈·돌파했으면 처음 뚫은 봉까지만 그림
      if (broke) for (let i = p2.i; i <= end; i++) if (up ? k[i].c < at(i) - A * 0.2 : k[i].c > at(i) + A * 0.2) { bi = i; break; }
      return { i1: p1.i, p1: p1.p, i2: end, p2: at(end), up, broke, dist: last / at(end) - 1, off, bi, pb: at(bi) };
    }
    return null;
  };
  const sup = line(lo, true), res = line(hi, false);
  // 최근 3봉 안에 지지·저항 가격대를 종가로 넘었는지
  const prev = k[k.length - 4]?.c ?? last, cross = [];
  for (const l of lv) { if (prev < l.p && last > l.p + A * 0.2) cross.push({ up: true, ...l }); if (prev > l.p && last < l.p - A * 0.2) cross.push({ up: false, ...l }); }
  // 피보나치: 최근 120봉의 가장 큰 흔들림(고점↔저점)
  const w = k.slice(-120), off0 = k.length - w.length;
  let hiI = 0, loI = 0; w.forEach((x, i) => { if (x.h > w[hiI].h) hiI = i; if (x.l < w[loI].l) loI = i; });
  const H = w[hiI].h, Lw = w[loI].l, downSwing = hiI < loI;   // 고점 뒤 저점 = 하락 뒤 반등 구간
  const fib = [0.236, 0.382, 0.5, 0.618, 0.786].map(r => ({ r, p: downSwing ? Lw + (H - Lw) * r : H - (H - Lw) * r }));
  const fibInfo = { H, L: Lw, downSwing, hiI: hiI + off0, loI: loI + off0 };
  // 삼각수렴: 오르는 지지선과 내리는 저항선이 둘 다 살아 있고 점점 좁아질 때
  const tri = sup && res && !sup.broke && !res.broke && res.p2 > sup.p2 && (res.p2 - sup.p2) < (Math.max(...k.slice(Math.max(sup.i1, res.i1)).map(x => x.h)) - Math.min(...k.slice(Math.max(sup.i1, res.i1)).map(x => x.l))) * 0.6;
  return { A, above, below, sup, res, cross, fib, fibInfo, tri };
}
function drawAuto() {
  autoLevels.forEach(l => candle.removePriceLine(l)); autoLevels = [];
  autoLines.forEach(s => chart.removeSeries(s)); autoLines = [];
  S.auto = S.showAuto ? analyze(S.candles) : null;
  const R = S.auto; if (!R) return;
  const t = i => S.candles[i].t / 1000 + TZ;
  for (const l of R.above) autoLevels.push(candle.createPriceLine({ price: l.p, color: "rgba(240,71,92,.55)", lineWidth: 2, lineStyle: 0, title: `저항 ${l.n}회` }));
  for (const l of R.below) autoLevels.push(candle.createPriceLine({ price: l.p, color: "rgba(31,201,139,.55)", lineWidth: 2, lineStyle: 0, title: `지지 ${l.n}회` }));
  const seg = (a, b, opt) => { const s = chart.addLineSeries({ priceLineVisible: false, crosshairMarkerVisible: false, ...opt }); s.setData([{ time: t(a.i), value: a.p }, { time: t(b.i), value: b.p }]); autoLines.push(s); };
  for (const L of [R.sup, R.res]) {
    if (!L) continue;
    const col = L.up ? "#2ee6a8" : "#ff7a8c";
    seg({ i: L.i1, p: L.p1 }, L.broke ? { i: L.bi, p: L.pb } : { i: L.i2, p: L.p2 }, { color: col, lineWidth: 3, lineStyle: L.broke ? 2 : 0, lastValueVisible: true, title: L.up ? (L.broke ? "상승 추세선 이탈" : "상승 추세선") : (L.broke ? "하락 추세선 돌파" : "하락 추세선") });
    if (S.showChan && !L.broke && L.off) seg({ i: L.i1, p: L.p1 + L.off }, { i: L.i2, p: L.p2 + L.off }, { color: col, lineWidth: 1, lineStyle: 1, lastValueVisible: true, title: "채널" });
  }
  if (S.showFib) {
    const F = R.fibInfo;
    seg({ i: F.downSwing ? F.hiI : F.loI, p: F.downSwing ? F.H : F.L }, { i: F.downSwing ? F.loI : F.hiI, p: F.downSwing ? F.L : F.H }, { color: "rgba(243,181,68,.6)", lineWidth: 1, lineStyle: 2, lastValueVisible: false });
    for (const f of R.fib) autoLevels.push(candle.createPriceLine({ price: f.p, color: f.r === 0.618 || f.r === 0.5 ? "rgba(243,181,68,.85)" : "rgba(243,181,68,.4)", lineWidth: 1, lineStyle: 1, title: "피보 " + f.r }));
  }
}

async function loadCandles() {
  const sec = TFS.find(x => x[0] === S.tf)[1], now = Date.now();
  const rows = await info({ type: "candleSnapshot", req: { coin: S.coin, interval: S.tf, startTime: now - sec * 1000 * 600, endTime: now } });
  S.candles = rows.map(k => ({ t: k.t, o: +k.o, h: +k.h, l: +k.l, c: +k.c, v: +k.v }));
  const d = pxd(S.candles.at(-1)?.c || 1);
  candle.applyOptions({ priceFormat: { type: "price", precision: d, minMove: 10 ** -d } });
  drawAll(true); renderTop(); renderBrief();
}
function onCandle(k) {
  if (k.s !== S.coin || k.i !== S.tf) return;
  const x = { t: k.t, o: +k.o, h: +k.h, l: +k.l, c: +k.c, v: +k.v }, a = S.candles;
  if (a.length && a[a.length - 1].t === x.t) a[a.length - 1] = x; else if (!a.length || x.t > a[a.length - 1].t) a.push(x); else return;
  const t = x.t / 1000 + TZ;
  candle.update({ time: t, open: x.o, high: x.h, low: x.l, close: x.c });
  vol.update({ time: t, value: x.v * x.c, color: x.c >= x.o ? "rgba(31,201,139,.35)" : "rgba(240,71,92,.35)" });
  clearTimeout(onCandle.tm); onCandle.tm = setTimeout(() => drawAll(false), 1500);   // 이평·RSI는 가끔 다시 그림
  renderTop(x.c);
}

/* ---------- 시장 데이터 ---------- */
async function loadCtx() {
  const [meta, ctx] = await info({ type: "metaAndAssetCtxs" });
  meta.universe.forEach((u, i) => { if (COINS.includes(u.name)) S.ctx[u.name] = ctx[i]; });
  renderTop(); renderMarket(); renderBrief();
}
function renderTop(live) {
  const x = S.ctx[S.coin]; if (!x) return;
  const p = live || +x.midPx || +x.markPx, prev = +x.prevDayPx, ch = p / prev - 1;
  $("px").textContent = fmt(p, pxd(p));
  $("chg").textContent = pct(ch); $("chg").className = "chg num " + cls(ch);
  document.title = `${S.coin} ${fmt(p, pxd(p))} · 내 코인 상황판`;
}
function renderMarket() {
  const x = S.ctx[S.coin]; if (!x) return;
  const p = +x.markPx, fApr = +x.funding * 24 * 365, oi = +x.openInterest * p, prem = +x.premium;
  const cards = [
    ["24시간 변화", pct(p / +x.prevDayPx - 1), `전일 ${fmt(+x.prevDayPx, pxd(p))}`, cls(p / +x.prevDayPx - 1)],
    ["펀딩 (연환산)", pct(fApr, 1), `1시간 ${pct(+x.funding, 4)} · 7일 평균 ${S.fund7[S.coin] != null ? pct(S.fund7[S.coin], 1) : "—"}`, Math.abs(fApr) > CFG.fundHot ? "warn" : ""],
    ["미결제약정", usd(oi), `${fmt(+x.openInterest, 0)} ${S.coin}`, ""],
    ["24시간 거래대금", usd(+x.dayNtlVlm), "하이퍼리퀴드 기준", ""],
    ["프리미엄", pct(prem, 3), "선물가 − 현물 지수", cls(prem)]
  ];
  $("mkt").innerHTML = cards.map(([k, v, s, c]) => `<div class="card"><div class="k">${k}</div><div class="v num ${c}">${esc(v)}</div><div class="s">${esc(s)}</div></div>`).join("");
  $("mktTable").innerHTML = `<tr><th>코인</th><th>가격</th><th>24시간</th><th>펀딩(연)</th><th>미결제약정</th></tr>` + COINS.filter(c => S.ctx[c]).map(c => {
    const y = S.ctx[c], q = +y.markPx, ch = q / +y.prevDayPx - 1;
    return `<tr><td><b>${c}</b></td><td class="num">${fmt(q, pxd(q))}</td><td class="num ${cls(ch)}">${pct(ch)}</td><td class="num">${pct(+y.funding * 24 * 365, 1)}</td><td class="num">${usd(+y.openInterest * q)}</td></tr>`;
  }).join("");
}

/* ---------- 고래 체결 ---------- */
const pend = {};
function onTrades(list) {
  for (const t of list) {
    const taker = t.side === "B" ? t.users?.[0] : t.users?.[1];
    const key = t.coin + t.time + t.side + (taker || t.hash);
    const g = pend[key] || (pend[key] = { coin: t.coin, side: t.side, time: t.time, usd: 0, sz: 0, px: 0 });
    g.usd += +t.px * +t.sz; g.sz += +t.sz; g.px = g.usd / g.sz;
    clearTimeout(g.tm); g.tm = setTimeout(() => flush(key), 400);
  }
}
function flush(key) {
  const g = pend[key]; delete pend[key];
  if (g.usd < WHALE_BASE[g.coin] * 0.5) return;
  S.whales.unshift(g); S.whales.length = Math.min(S.whales.length, 1000);
  if (g.coin === S.coin) { renderWhales(); drawMarkers(); }
}
function renderWhales() {
  $("wth").textContent = usd(WHALE_USD(S.coin));
  const mine = S.whales.filter(w => w.coin === S.coin && w.usd >= WHALE_USD(w.coin));
  S.wsum = { B: 0, A: 0 }; mine.forEach(w => S.wsum[w.side] += w.usd);
  const b = S.wsum.B, a = S.wsum.A, tot = b + a;
  $("wbuy").textContent = usd(b); $("wsell").textContent = usd(a);
  $("wmeter").style.width = (tot ? b / tot * 100 : 50) + "%";
  const L = mine.slice(0, 80);
  if (!L.length) { $("wlist").innerHTML = `<li class="mute" style="display:block">아직 없어요. 큰 체결이 들어오면 여기 쌓여요.</li>`; return; }
  $("wlist").innerHTML = L.map(w => `<li><span class="mute num">${hhmm(w.time)}</span><span class="${w.side === "B" ? "up" : "dn"}">${w.side === "B" ? "매수" : "매도"}</span><span class="num">${fmt(w.px, pxd(w.px))}</span><b class="num ${w.side === "B" ? "up" : "dn"}">${usd(w.usd)}</b></li>`).join("");
}

/* ---------- 계좌 ---------- */
async function loadAcct() {
  if (!/^0x[0-9a-fA-F]{40}$/.test(S.addr || "")) { S.acct = null; renderAcct(); return; }
  try {
    const r = await info({ type: "clearinghouseState", user: S.addr });
    S.acct = { eq: +r.marginSummary.accountValue, ntl: +r.marginSummary.totalNtlPos, pos: r.assetPositions.map(a => a.position) };
  } catch (e) { S.acct = { err: true }; }
  renderAcct(); renderBot();
}
function renderAcct() {
  const o = $("acctOut"), A = S.acct;
  if (!A) { o.innerHTML = `<span class="mute">주소를 넣으면 평가금, 포지션, 봇 목표와의 차이를 보여줘요.</span>`; return; }
  if (A.err) { o.innerHTML = `<span class="dn">계좌를 불러오지 못했어요. 주소를 확인해주세요.</span>`; return; }
  const rows = A.pos.map(p => {
    const sz = +p.szi, val = +p.positionValue * Math.sign(sz), tgt = S.bot?.[p.coin] ? S.bot[p.coin].share * A.eq : null;
    return `<tr><td><b>${esc(p.coin)}</b> <span class="${sz > 0 ? "up" : "dn"}">${sz > 0 ? "롱" : "숏"}</span></td><td class="num">${usd(val)}</td><td class="num">${fmt(+p.entryPx, pxd(+p.entryPx))}</td><td class="num ${cls(+p.unrealizedPnl)}">${usd(+p.unrealizedPnl)}</td><td class="num">${p.liquidationPx ? fmt(+p.liquidationPx, pxd(+p.liquidationPx)) : "—"}</td><td class="num">${tgt == null ? "—" : usd(tgt)}</td></tr>`;
  });
  const held = new Set(A.pos.map(p => p.coin));
  if (S.bot) for (const c of BOT_COINS) if (!held.has(c)) rows.push(`<tr><td><b>${c}</b> <span class="mute">없음</span></td><td class="num">$0</td><td>—</td><td>—</td><td>—</td><td class="num">${usd(S.bot[c].share * A.eq)}</td></tr>`);
  const lev = A.eq ? A.ntl / A.eq : 0;
  o.innerHTML = `<div class="grid"><div class="card"><div class="k">평가금</div><div class="v num">$${fmt(A.eq, 2)}</div><div class="s">≈ ${fmt(A.eq * 1400, 0)}원</div></div>
    <div class="card"><div class="k">총 노출</div><div class="v num">${fmt(lev, 2)}배</div><div class="s">${usd(A.ntl)}</div></div></div>
    <div class="scroll" style="margin-top:10px"><table><tr><th>포지션</th><th>금액</th><th>진입가</th><th>평가손익</th><th>청산가</th><th>봇 목표</th></tr>${rows.join("") || `<tr><td colspan="6" class="mute">보유 포지션 없음</td></tr>`}</table></div>`;
}

/* ---------- 오늘의 흐름 (규칙 기반 요약) ---------- */
function renderBrief() {
  const x = S.ctx[S.coin], k = S.candles; if (!x || k.length < 210) return;
  const c = k.map(r => r.c), L = c.length - 1, p = c[L], out = [];
  const ch = p / +x.prevDayPx - 1;
  out.push(`<b>${S.coin}</b>는 지금 <b class="num">${fmt(p, pxd(p))}</b>, 24시간 동안 <b class="${cls(ch)}">${pct(ch)}</b> 움직였어요.`);
  if (S.tf !== "1d") {
    const e = [20, 50, 200].map(n => ema(c, n)[L]);
    const arr = e[0] > e[1] && e[1] > e[2] ? "정배열(위로 가는 흐름)" : e[0] < e[1] && e[1] < e[2] ? "역배열(아래로 가는 흐름)" : "엇갈린 상태(방향이 뚜렷하지 않음)";
    out.push(`${S.tf}봉 EMA 20·50·200은 ${arr}이고, 가격은 EMA200 ${p >= e[2] ? "위" : "아래"} (${pct(p / e[2] - 1)})에 있어요.`);
  }
  const r = rsi(c)[L];
  out.push(`${S.tf}봉 RSI는 <b class="num">${fmt(r, 1)}</b>로 ${r >= 70 ? "과열 구간" : r <= 30 ? "침체 구간" : r >= 55 ? "매수 쪽이 조금 강한 편" : r <= 45 ? "매도 쪽이 조금 강한 편" : "중립"}이에요.`);
  const R = S.auto;
  if (R) {
    const f = l => fmt(l.p, pxd(l.p));
    const a = R.above[0] && [...R.above].sort((x, y) => x.p - y.p)[0], b = R.below[0] && [...R.below].sort((x, y) => y.p - x.p)[0];
    out.push(`${S.tf}봉 자동 지지·저항: 위 저항 ${a ? `<b class="dn num">${f(a)}</b> (${pct(a.p / p - 1)}, ${a.n}번 닿음)` : "없음"}, 아래 지지 ${b ? `<b class="up num">${f(b)}</b> (${pct(b.p / p - 1)}, ${b.n}번 닿음)` : "없음"}.`);
    const tl = [];
    if (R.sup) tl.push(R.sup.broke ? `상승 추세선(${fmt(R.sup.p2, pxd(p))})을 <b class="dn">아래로 이탈</b>했어요` : `상승 추세선은 ${fmt(R.sup.p2, pxd(p))}(${pct(-R.sup.dist)} 아래)에서 받치고 있어요`);
    if (R.res) tl.push(R.res.broke ? `하락 추세선(${fmt(R.res.p2, pxd(p))})을 <b class="up">위로 돌파</b>했어요` : `하락 추세선은 ${fmt(R.res.p2, pxd(p))}(${pct(-R.res.dist)} 위)에서 누르고 있어요`);
    if (tl.length) out.push(tl.join(", ") + ".");
    if (R.tri) out.push(`상승 지지선과 하락 저항선이 좁아지는 <b class="warn">삼각수렴</b> 모양이에요. 어느 쪽으로든 크게 움직이기 전일 때가 많아요.`);
    if (S.showFib) { const F = R.fibInfo, near = R.fib.reduce((a, b) => Math.abs(b.p - p) < Math.abs(a.p - p) ? b : a); out.push(`최근 ${F.downSwing ? "하락" : "상승"} 폭(${fmt(F.downSwing ? F.H : F.L, pxd(p))} → ${fmt(F.downSwing ? F.L : F.H, pxd(p))})의 피보나치 ${near.r} 자리(${fmt(near.p, pxd(p))})가 지금 가격과 가장 가까워요.`); }
    for (const c of R.cross.slice(0, 2)) out.push(`최근 3봉 안에 ${fmt(c.p, pxd(c.p))} 가격대를 ${c.up ? '<b class="up">위로 돌파</b>' : '<b class="dn">아래로 이탈</b>'}했어요.`);
  }
  const f = +x.funding * 24 * 365;
  out.push(`펀딩은 연 ${pct(f, 1)}로 ${Math.abs(f) > CFG.fundHot ? (f > 0 ? "롱이 몰려 과열된" : "숏이 몰려 과열된") : f > 0.05 ? "롱이 조금 더 많은" : f < -0.02 ? "숏이 조금 더 많은" : "평범한"} 상태예요.`);
  const tot = S.wsum.B + S.wsum.A;
  if (tot) out.push(`페이지를 연 뒤 큰 체결은 매수 ${usd(S.wsum.B)}, 매도 ${usd(S.wsum.A)}로 ${S.wsum.B > S.wsum.A * 1.2 ? "매수가 많아요" : S.wsum.A > S.wsum.B * 1.2 ? "매도가 많아요" : "비슷해요"}.`);
  const b = S.bot?.[S.coin];
  if (b) out.push(`봇 기준(일봉 35~45일 이평)으로는 <b class="${cls(b.d)}">${b.d > 0 ? "롱" : b.d < 0 ? "숏" : "관망"}</b>, 목표 노출은 계좌의 ${fmt(Math.abs(b.share), 2)}배예요.${b.why.length ? " (" + esc(b.why.join(", ")) + " 때문에 절반 축소)" : ""}`);
  else if (!BOT_COINS.includes(S.coin)) out.push(`${S.coin}는 봇이 거래하지 않는 코인이에요.`);
  $("brief").innerHTML = out.map(s => `<p>${s}</p>`).join("");
}

/* ---------- 리플레이 맞히기 ---------- */
const rpChart = LW.createChart($("rp"), { ...base, autoSize: true, timeScale: { ...base.timeScale, timeVisible: false } });
const rpS = rpChart.addCandlestickSeries({ upColor: "#1fc98b", downColor: "#f0475c", borderVisible: false, wickUpColor: "#1fc98b", wickDownColor: "#f0475c" });
const RP = { score: 0, n: 0 };
try { Object.assign(RP, JSON.parse(localStorage.getItem("hlreplay") || "{}")); } catch (e) {}
function rpNew() {
  const coins = BOT_COINS.filter(c => S.daily[c]?.length > 120); if (!coins.length) return;
  const c = coins[Math.floor(Math.random() * coins.length)], d = S.daily[c];
  const i = 60 + Math.floor(Math.random() * (d.length - 60 - 8));
  RP.cur = { c, i, done: false };
  rpS.setData(d.slice(i - 60, i).map(x => ({ time: x.t / 1000, open: x.o, high: x.h, low: x.l, close: x.c })));
  rpChart.timeScale().fitContent();
  $("rpMsg").textContent = `${c} · 날짜는 숨김 · 맞힘 ${RP.score}/${RP.n}`;
}
function rpGuess(up) {
  const R = RP.cur; if (!R || R.done) return; R.done = true;
  const d = S.daily[R.c], a = d[R.i - 1].c, b = d[R.i + 6].c, ok = (b > a) === up;
  RP.n++; if (ok) RP.score++;
  try { localStorage.setItem("hlreplay", JSON.stringify({ score: RP.score, n: RP.n })); } catch (e) {}
  rpS.setData(d.slice(R.i - 60, R.i + 7).map((x, j) => ({ time: x.t / 1000, open: x.o, high: x.h, low: x.l, close: x.c, ...(j >= 60 ? { color: "#8d95b5", wickColor: "#8d95b5" } : {}) })));
  rpChart.timeScale().fitContent();
  const dt = new Date(d[R.i - 1].t).toLocaleDateString("ko-KR");
  $("rpMsg").innerHTML = `<b class="${ok ? "up" : "dn"}">${ok ? "맞혔어요" : "틀렸어요"}</b> 7일 뒤 ${pct(b / a - 1)} (${esc(R.c)}, ${esc(dt)}) · 맞힘 ${RP.score}/${RP.n}`;
}

/* ---------- 지표 사전 ---------- */
const DICT = [
  ["이평선 (SMA)", "최근 N개 봉 종가의 평균이에요. 가격이 이평선 위면 그 기간 평균보다 비싼 상태예요. 우리 봇은 일봉 35·40·45일 이평선을 써요."],
  ["EMA", "최근 가격에 더 무게를 둔 이평선이에요. 20·50·200이 위에서부터 차례로 놓이면 '정배열', 반대면 '역배열'이라고 해요."],
  ["RSI", "최근 14개 봉에서 오른 폭과 내린 폭의 비율이에요. 70 이상은 과열, 30 이하는 침체라고 부르지만, 추세장에서는 오래 머물 수 있어요."],
  ["MACD", "EMA12와 EMA26의 차이(보라)와 그 9개 평균(노랑)이에요. 막대는 둘의 차이로, 0 위면 단기 힘이 위쪽이에요."],
  ["펀딩", "선물 가격을 현물에 붙여두려고 롱과 숏이 1시간마다 주고받는 돈이에요. 양수면 롱이 숏에게 내요. 연환산 ±20%를 넘으면 봇은 같은 방향 포지션을 절반으로 줄여요."],
  ["미결제약정 (OI)", "아직 청산되지 않은 선물 계약의 총액이에요. 가격과 함께 늘면 새 돈이 들어오는 중이라는 뜻이에요."],
  ["고래 체결", "한 번에 큰 금액이 체결된 주문이에요(기본 BTC 5만 달러, ETH 2.5만 달러, SOL·HYPE 1만 달러 이상, 고래 칸에서 바꿀 수 있어요). 차트에는 초록 점(매수)과 빨강 점(매도)으로 찍혀요. 하이퍼리퀴드 체결만 보여서 바이낸스 같은 다른 거래소와 숫자가 달라요."],
  ["자동 지지·저항", "차트에서 좌우 5개 봉보다 높거나 낮았던 꼭지점을 찾고, 비슷한 가격(ATR의 절반 이내)에 두 번 이상 닿은 곳을 굵은 선으로 그려요. 빨강은 위 저항, 초록은 아래 지지이고 \"n회\"는 닿은 횟수예요."],
  ["자동 추세선", "최근 저점 두 개(오르는 중) 또는 고점 두 개(내리는 중)를 이은 선이에요. 그 사이에 종가가 선을 뚫지 않은 것만 골라요. 점선으로 바뀌면 지금 가격이 그 선을 이탈·돌파한 상태예요. 봇 매매에는 쓰지 않고, 이 선만으로 수익이 나는지는 아직 검증하지 않았어요."],
  ["추세 채널", "추세선과 나란히, 그 기간 가격이 가장 멀리 간 곳에 그은 가는 점선이에요. 가격이 대체로 두 선 사이에서 움직인다고 보는 작도예요."],
  ["피보나치", "최근 120봉에서 가장 큰 고점과 저점 사이를 0.236·0.382·0.5·0.618·0.786 비율로 나눈 가격이에요. 되돌림이 멈출 만한 자리로 많이들 봐요. 0.5와 0.618을 진하게 그려요."],
  ["삼각수렴", "오르는 지지선과 내리는 저항선 사이가 좁아지는 모양이에요. 방향은 알려주지 않고, 곧 크게 움직일 수 있다는 정도의 뜻이에요."],
  ["직접 긋기", "\"직접 긋기\" 버튼을 누르고 차트에서 두 점을 누르면 파란 선이 그어지고 오늘 봉까지 이어져요. 같은 봉을 두 번 누르면 수평선이에요. 코인·봉 단위별로 이 기기에 저장돼요."],
  ["매매 일지", "내 지갑의 체결을 주문 단위로 묶어 보여줘요. 한국시간 09:00~09:45에 BTC·ETH·SOL을 거래한 건 \"봇 시간대\"로 따로 표시해요(그 시간에 직접 거래했다면 봇으로 잘못 나올 수 있어요). 메모는 이 기기 브라우저에만 저장돼요."],
  ["호가 벽", "주문장에서 가장 큰 매수·매도 대기 주문이 몰린 가격이에요. 언제든 취소될 수 있어서 참고만 하세요."],
  ["봇 목표 노출", "계좌 평가금 대비 포지션 크기예요. +1.00배면 평가금만큼 롱, −0.50배면 평가금 절반만큼 숏이에요."]
];
$("dictList").innerHTML = DICT.map(([k, v]) => `<details><summary>${k}</summary><p>${v}</p></details>`).join("");

/* ---------- 웹소켓 ---------- */
let ws, subs = [];
function wsSend(m) { if (ws?.readyState === 1) ws.send(JSON.stringify(m)); }
function resub() {
  subs.forEach(s => wsSend({ method: "unsubscribe", subscription: s }));
  subs = [{ type: "candle", coin: S.coin, interval: S.tf }, { type: "l2Book", coin: S.coin, nSigFigs: 3 }, ...COINS.map(c => ({ type: "trades", coin: c }))];
  subs.forEach(s => wsSend({ method: "subscribe", subscription: s }));
}
function connect() {
  ws = new WebSocket(WS_URL);
  ws.onopen = () => { $("status").textContent = "실시간"; $("status").className = "up"; subs = []; resub(); };
  ws.onclose = () => { $("status").textContent = "다시 연결 중…"; $("status").className = "warn"; setTimeout(connect, 3000); };
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.channel === "candle") onCandle(m.data);
    else if (m.channel === "trades") { S.nTrades = (S.nTrades || 0) + m.data.length; onTrades(m.data); }
    else if (m.channel === "l2Book") {
      const b = m.data; if (b.coin !== S.coin) return;
      const fresh = !S.book || Date.now() - (S.book.at || 0) > 5000;
      S.book = { coin: b.coin, at: S.book?.at || 0, levels: b.levels.map(side => side.map(l => ({ px: +l.px, sz: +l.sz }))) };
      if (fresh) { S.book.at = Date.now(); drawWalls(); }
    }
  };
  setInterval(() => wsSend({ method: "ping" }), 30000);
}

/* ---------- 매매 일지 (내 체결 + 메모) ---------- */
const NOTES_KEY = "hlnotes";
const loadNotes = () => { try { return JSON.parse(localStorage.getItem(NOTES_KEY) || "{}"); } catch (e) { return {}; } };
const saveNotes = n => { try { localStorage.setItem(NOTES_KEY, JSON.stringify(n)); return true; } catch (e) { return false; } };
const DIR_KO = { "Open Long": "롱 진입", "Close Long": "롱 정리", "Open Short": "숏 진입", "Close Short": "숏 정리", "Buy": "현물 매수", "Sell": "현물 매도", "Long > Short": "롱→숏 전환", "Short > Long": "숏→롱 전환" };
S.trades = []; S.jFilter = "all";
function isBotTime(t, coin) { const d = new Date(t + 9 * 3600e3); const m = d.getUTCHours() * 60 + d.getUTCMinutes(); return BOT_COINS.includes(coin) && m >= 9 * 60 && m <= 9 * 60 + 45; }
async function loadFills() {
  if (!/^0x[0-9a-fA-F]{40}$/.test(S.addr || "")) { S.trades = []; renderJournal(); return; }
  try {
    const f = await info({ type: "userFillsByTime", user: S.addr, startTime: Date.now() - 180 * 864e5, aggregateByTime: true });
    const by = {};
    for (const x of f) {
      const g = by[x.oid] || (by[x.oid] = { oid: String(x.oid), coin: x.coin, dir: x.dir, side: x.side, time: x.time, usd: 0, sz: 0, pnl: 0, fee: 0 });
      g.usd += +x.px * +x.sz; g.sz += +x.sz; g.pnl += +x.closedPnl; g.fee += +x.fee; g.time = Math.min(g.time, x.time);
    }
    S.trades = Object.values(by).map(g => ({ ...g, px: g.usd / g.sz, bot: isBotTime(g.time, g.coin) })).sort((a, b) => b.time - a.time);
  } catch (e) { S.trades = null; }
  renderJournal(); drawMarkers();
}
function renderJournal() {
  const o = $("jList"); if (!o) return;
  if (!S.addr) { o.innerHTML = `<p class="mute">위 "내 계좌"에 지갑 주소를 넣으면 체결 내역이 여기 나와요.</p>`; $("jSum").textContent = ""; return; }
  if (S.trades === null) { o.innerHTML = `<p class="dn">체결 내역을 불러오지 못했어요.</p>`; return; }
  const notes = loadNotes();
  const L = S.trades.filter(t => S.jFilter === "all" || (S.jFilter === "manual" ? !t.bot : t.bot));
  const man = S.trades.filter(t => !t.bot), bot = S.trades.filter(t => t.bot);
  const sum = a => a.reduce((s, t) => s + t.pnl - t.fee, 0);
  $("jSum").innerHTML = `최근 180일 실현손익(수수료 뺀 값): 수동 <b class="num ${cls(sum(man))}">${usd(sum(man))}</b> (${man.length}건) · 봇 <b class="num ${cls(sum(bot))}">${usd(sum(bot))}</b> (${bot.length}건) · 메모 ${Object.values(notes).filter(n => n.text).length}개`;
  if (!L.length) { o.innerHTML = `<p class="mute">해당하는 체결이 없어요.</p>`; return; }
  o.innerHTML = L.slice(0, 150).map(t => {
    const d = new Date(t.time), when = d.toLocaleString("ko-KR", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
    const coin = t.coin.startsWith("@") ? "현물 " + t.coin : t.coin, dir = DIR_KO[t.dir] || t.dir;
    const n = notes[t.oid]?.text || "";
    const pnl = Math.abs(t.pnl) > 0.005 ? `<span class="num ${cls(t.pnl)}">${t.pnl >= 0 ? "+" : ""}$${fmt(t.pnl, 2)}</span>` : "";
    return `<div class="card jt">
      <div class="row" style="justify-content:space-between">
        <span><b class="num">${esc(coin)}</b> <span class="${/롱 진입|매수|숏 정리|→롱/.test(dir) ? "up" : "dn"}">${esc(dir)}</span> <span class="pill ${t.bot ? "flat" : "long"}" style="font-weight:500">${t.bot ? "봇 시간대" : "수동"}</span></span>
        <span class="mute num" style="font-size:13px">${esc(when)}</span>
      </div>
      <div class="s">${fmt(t.px, pxd(t.px))}에 $${fmt(t.usd, 0)} ${pnl ? "· 실현 " + pnl : ""} · 수수료 $${fmt(t.fee, 2)}</div>
      <textarea data-oid="${esc(t.oid)}" rows="${n ? 3 : 1}" placeholder="메모 남기기">${esc(n)}</textarea>
      <div class="s jsaved" data-for="${esc(t.oid)}">${n && notes[t.oid].at ? "저장됨 " + esc(new Date(notes[t.oid].at).toLocaleString("ko-KR", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false })) : ""}</div>
    </div>`;
  }).join("");
}
let noteTm = {};
$("jList").addEventListener("input", e => {
  const ta = e.target.closest("textarea[data-oid]"); if (!ta) return;
  ta.rows = Math.max(3, ta.rows);
  const oid = ta.dataset.oid; clearTimeout(noteTm[oid]);
  noteTm[oid] = setTimeout(() => {
    const n = loadNotes(); const v = ta.value.trim();
    if (v) n[oid] = { text: v, at: Date.now() }; else delete n[oid];
    const ok = saveNotes(n);
    const lab = document.querySelector(`.jsaved[data-for="${CSS.escape(oid)}"]`);
    if (lab) lab.textContent = ok ? (v ? "저장됨" : "지웠어요") : "저장 실패 (브라우저 저장 공간을 못 써요)";
    $("jSum").innerHTML && renderJournalSumOnly(); drawMarkers();
  }, 500);
});
function renderJournalSumOnly() { const el = $("jSum"); const cnt = Object.values(loadNotes()).filter(n => n.text).length; el.innerHTML = el.innerHTML.replace(/메모 \d+개/, `메모 ${cnt}개`); }
$("jFilter").addEventListener("click", e => { const f = e.target.closest("button")?.dataset.f; if (!f) return; S.jFilter = f; document.querySelectorAll("#jFilter button").forEach(b => b.setAttribute("aria-pressed", b.dataset.f === f)); renderJournal(); });
$("jCopy").onclick = async () => { try { await navigator.clipboard.writeText(JSON.stringify(loadNotes())); $("jMsg").textContent = "메모를 복사했어요. 다른 기기의 붙여넣기 칸에 넣으면 돼요."; } catch (e) { $("jImport").value = JSON.stringify(loadNotes()); $("jMsg").textContent = "복사가 막혀서 아래 칸에 넣어뒀어요. 길게 눌러 복사하세요."; } };
$("jLoad").onclick = () => { try { const inc = JSON.parse($("jImport").value); const n = loadNotes(); let c = 0; for (const [k, v] of Object.entries(inc)) if (v && v.text && (!n[k] || (v.at || 0) > (n[k].at || 0))) { n[k] = v; c++; } saveNotes(n); $("jMsg").textContent = `메모 ${c}개를 합쳤어요.`; renderJournal(); drawMarkers(); } catch (e) { $("jMsg").textContent = "붙여넣은 내용을 읽지 못했어요."; } };

/* ---------- 직접 긋기 ---------- */
let myLines = [], anchor = null, drawMode = false;
const dkey = () => S.coin + "_" + S.tf;
function loadDraw() { try { return JSON.parse(localStorage.getItem("hldraw") || "{}"); } catch (e) { return {}; } }
function drawMine() {
  myLines.forEach(s => chart.removeSeries(s)); myLines = [];
  const L = loadDraw()[dkey()] || [], k = S.candles; if (!k.length) return;
  const lastT = k[k.length - 1].t;
  for (const d of L) {
    const m = (d.p2 - d.p1) / (d.t2 - d.t1 || 1), endT = Math.max(d.t2, lastT);
    const s = chart.addLineSeries({ color: "#4d9bff", lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
    const pts = [{ time: d.t1 / 1000 + TZ, value: d.p1 }];
    if (d.t2 !== d.t1) pts.push({ time: endT / 1000 + TZ, value: d.p1 + m * (endT - d.t1) });
    else pts.push({ time: lastT / 1000 + TZ, value: d.p1 });   // 같은 봉을 두 번 누르면 수평선
    if (pts[1].time > pts[0].time) { s.setData(pts); myLines.push(s); } else chart.removeSeries(s);
  }
}
chart.subscribeClick(e => {
  if (!drawMode || !e.point || e.time == null) return;
  const p = candle.coordinateToPrice(e.point.y); if (p == null) return;
  const tms = (e.time - TZ) * 1000;
  if (!anchor) { anchor = { t: tms, p }; $("drawMsg").textContent = "두 번째 점을 누르세요 (같은 봉이면 수평선)"; return; }
  const a = anchor.t <= tms ? anchor : { t: tms, p }, b = anchor.t <= tms ? { t: tms, p } : anchor;
  const all = loadDraw(); (all[dkey()] = all[dkey()] || []).push({ t1: a.t, p1: a.p, t2: b.t, p2: b.p });
  try { localStorage.setItem("hldraw", JSON.stringify(all)); } catch (err) {}
  anchor = null; $("drawMsg").textContent = "선을 그었어요. 계속 그리려면 다시 두 점을 누르세요"; drawMine();
});
$("drawBtn").onclick = () => { drawMode = !drawMode; anchor = null; $("drawBtn").setAttribute("aria-pressed", drawMode); $("drawMsg").textContent = drawMode ? "첫 번째 점을 누르세요" : ""; };
$("drawUndo").onclick = () => { const all = loadDraw(); (all[dkey()] || []).pop(); try { localStorage.setItem("hldraw", JSON.stringify(all)); } catch (e) {} drawMine(); };
$("drawClear").onclick = () => { const all = loadDraw(); delete all[dkey()]; try { localStorage.setItem("hldraw", JSON.stringify(all)); } catch (e) {} drawMine(); $("drawMsg").textContent = "이 코인·봉의 내 선을 지웠어요"; };

/* ---------- 컨트롤 ---------- */
function controls() {
  $("coins").innerHTML = COINS.map(c => `<button data-c="${c}" aria-pressed="${c === S.coin}">${c}</button>`).join("");
  $("tfs").innerHTML = TFS.map(([t]) => `<button data-t="${t}" aria-pressed="${t === S.tf}">${t === "1d" ? "1일 (봇)" : t}</button>`).join("");
  $("subRsi").setAttribute("aria-pressed", S.sub === "rsi"); $("subMacd").setAttribute("aria-pressed", S.sub === "macd");
  $("showWhale").setAttribute("aria-pressed", S.showWhale); $("showWall").setAttribute("aria-pressed", S.showWall); $("showAuto").setAttribute("aria-pressed", S.showAuto); $("showMine").setAttribute("aria-pressed", S.showMine); $("showChan").setAttribute("aria-pressed", S.showChan); $("showFib").setAttribute("aria-pressed", S.showFib);
}
$("coins").addEventListener("click", e => { const c = e.target.closest("button")?.dataset.c; if (!c || c === S.coin) return; S.coin = c; S.book = null; save(); controls(); resub(); loadCandles(); renderMarket(); renderWhales(); });
$("wx").addEventListener("change", e => { S.wx = +e.target.value; save(); renderWhales(); drawMarkers(); renderBrief(); });
$("tfs").addEventListener("click", e => { const t = e.target.closest("button")?.dataset.t; if (!t || t === S.tf) return; S.tf = t; save(); controls(); resub(); loadCandles(); });
$("subRsi").onclick = () => { S.sub = "rsi"; save(); controls(); drawAll(false); };
$("subMacd").onclick = () => { S.sub = "macd"; save(); controls(); drawAll(false); };
$("showWhale").onclick = () => { S.showWhale = !S.showWhale; save(); controls(); drawMarkers(); };
$("showChan").onclick = () => { S.showChan = !S.showChan; save(); controls(); drawAuto(); };
$("showFib").onclick = () => { S.showFib = !S.showFib; save(); controls(); drawAuto(); renderBrief(); };
$("showMine").onclick = () => { S.showMine = !S.showMine; save(); controls(); drawMarkers(); };
$("showAuto").onclick = () => { S.showAuto = !S.showAuto; save(); controls(); drawAuto(); renderBrief(); };
$("showWall").onclick = () => { S.showWall = !S.showWall; save(); controls(); drawWalls(); };
$("acctForm").addEventListener("submit", e => { e.preventDefault(); S.addr = $("addr").value.trim(); save(); loadAcct(); loadFills(); });
$("rpUp").onclick = () => rpGuess(true); $("rpDn").onclick = () => rpGuess(false); $("rpNext").onclick = rpNew;
$("addr").value = S.addr || "";
$("wx").value = String(S.wx || 1);

controls(); renderWhales(); renderAcct();
loadCtx().catch(() => { $("status").textContent = "데이터를 못 불러왔어요"; $("status").className = "dn"; });
loadCandles().catch(() => {});
loadBot().then(rpNew).catch(() => { $("sig").innerHTML = `<span class="dn">봇 신호를 계산하지 못했어요.</span>`; });
loadAcct(); loadFills();
connect();
setInterval(() => loadCtx().catch(() => {}), 30000);
setInterval(() => { loadAcct(); if (!document.activeElement?.matches?.("textarea[data-oid]")) loadFills(); }, 60000);
setInterval(() => loadBot().catch(() => {}), 3600000);
}
