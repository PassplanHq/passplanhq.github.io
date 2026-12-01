// Pass Plan engine: parse a trade export, group trades into days, and simulate prop-firm evaluations.
// Runs entirely in the browser (or Node for tests). No network calls anywhere in this file.
(function (root) {
  "use strict";

  // ---------- CSV ----------
  function parseCSV(text) {
    const rows = []; let row = [], cell = "", q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
        else if (c === '"') q = false;
        else cell += c;
      } else if (c === '"') q = true;
      else if (c === ",") { row.push(cell); cell = ""; }
      else if (c === "\n" || c === "\r") {
        if (c === "\r" && text[i + 1] === "\n") i++;
        row.push(cell); cell = "";
        if (row.some(x => x.trim() !== "")) rows.push(row);
        row = [];
      } else cell += c;
    }
    row.push(cell);
    if (row.some(x => x.trim() !== "")) rows.push(row);
    const headers = (rows.shift() || []).map(h => h.trim());
    return { headers, rows: rows.map(r => Object.fromEntries(headers.map((h, i) => [h, (r[i] || "").trim()]))) };
  }

  function money(s) {
    if (s == null) return NaN;
    s = String(s).trim();
    const neg = /^\(.*\)$/.test(s.replace(/[$\s]/g, "")) || s.includes("(") || /^-/.test(s.replace(/\$/g, ""));
    const n = parseFloat(s.replace(/[^0-9.]/g, ""));
    return isNaN(n) ? NaN : (neg ? -n : n);
  }

  function parseTime(s) {
    if (!s) return null;
    let t = s.trim().replace(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/, (m, a, b, y) => `${y}-${a.padStart(2, "0")}-${b.padStart(2, "0")}`);
    t = t.replace(" - ", " ").replace(" ", "T");
    const d = new Date(t);
    return isNaN(d) ? null : d;
  }

  // Contract point values for fill-pairing exports (TradingView order history etc.).
  const POINT_VALUE = { MNQ: 2, NQ: 20, MES: 5, ES: 50, MYM: 0.5, YM: 5, M2K: 5, RTY: 50, MGC: 10, GC: 100, MCL: 100, CL: 1000 };
  function pointValue(symbol) {
    const s = (symbol || "").toUpperCase().replace(/^[A-Z_]+:/, "").replace(/\d!$/, ""); // NQ1! -> NQ
    const root = (s.match(/^[A-Z0-9]+?(?=[FGHJKMNQUVXZ]?\d|1!|$)/) || [s])[0];
    for (const k of Object.keys(POINT_VALUE).sort((a, b) => b.length - a.length)) if (root.startsWith(k)) return POINT_VALUE[k];
    return null;
  }

  const has = (h, names) => names.find(n => h.some(x => x.toLowerCase() === n.toLowerCase()));
  const col = (h, n) => h.find(x => x.toLowerCase() === n.toLowerCase());

  function detectFormat(headers) {
    if (has(headers, ["closedPnl"]) && has(headers, ["coin"])) return "hyperliquid";
    if (has(headers, ["pnl"]) && has(headers, ["soldTimestamp", "boughtTimestamp"])) return "tradovate";
    if (has(headers, ["Profit"]) && has(headers, ["Exit time"])) return "ninjatrader";
    if (has(headers, ["Fill price"]) && has(headers, ["Side"]) && has(headers, ["Status"])) return "fills";
    if (has(headers, ["Avg Fill Price"]) && has(headers, ["B/S"]) && has(headers, ["Status"])) return "fills"; // Tradovate Orders export
    if (has(headers, ["Avg Fill Price"]) && has(headers, ["Buy/Sell"])) return "fills"; // Rithmic R|Trader order history (layout from public guides; unverified)
    if (has(headers, ["PnL"]) && has(headers, ["ExitedAt"])) return "topstepx"; // TopstepX Trades export (layout from public guides; unverified)
    return "generic";
  }

  // Returns {trades:[{time:Date, pnl:Number, symbol}], format, notes:[]}
  function toTrades(parsed, mapping) {
    const h = parsed.headers, fmt = mapping ? "generic" : detectFormat(h), notes = [];
    let trades = [];
    if (fmt === "tradovate") {
      const pnl = col(h, "pnl"), sold = col(h, "soldTimestamp"), bought = col(h, "boughtTimestamp");
      for (const r of parsed.rows) {
        const a = parseTime(r[sold]), b = parseTime(r[bought]);
        const t = a && b ? (a > b ? a : b) : (a || b);
        trades.push({ time: t, pnl: money(r[pnl]), symbol: r[col(h, "symbol")] || "" });
      }
    } else if (fmt === "ninjatrader") {
      const p = col(h, "Profit"), x = col(h, "Exit time"), c = col(h, "Commission");
      for (const r of parsed.rows) trades.push({ time: parseTime(r[x]), pnl: money(r[p]) - (c ? Math.abs(money(r[c]) || 0) : 0), symbol: r[col(h, "Instrument")] || "" });
      if (c) notes.push("NinjaTrader: commission subtracted from each trade's profit.");
    } else if (fmt === "hyperliquid") {
      // Hyperliquid trade history: one row per fill; closedPnl is set on closing fills and excludes the fee.
      const t = col(h, "time"), p = col(h, "closedPnl"), f = col(h, "fee"), c = col(h, "coin"), dir = col(h, "dir");
      const pending = {}; // opening fees per coin, charged to that coin's next closing fill
      const rows = parsed.rows.map(r => ({ r, tm: parseTime(r[t]) })).sort((x, y) => x.tm - y.tm);
      for (const { r, tm } of rows) {
        const fee = f ? Math.abs(money(r[f]) || 0) : 0, cp = money(r[p]) || 0, coin = r[c] || "";
        const closing = cp !== 0 || (dir && /close|liquidat/i.test(r[dir] || ""));
        if (closing) { trades.push({ time: tm, pnl: cp - fee - (pending[coin] || 0), symbol: coin }); pending[coin] = 0; }
        else pending[coin] = (pending[coin] || 0) + fee;
      }
      notes.push("Hyperliquid: closing fills are the trades; opening and closing fees subtracted. Funding payments are not in this export and are not included.");
    } else if (fmt === "topstepx") {
      const p = col(h, "PnL"), x = col(h, "ExitedAt"), f = col(h, "Fees"), c = col(h, "Commissions"), sym = col(h, "ContractName");
      for (const r of parsed.rows) trades.push({ time: parseTime(r[x]), pnl: money(r[p]) - (f ? Math.abs(money(r[f]) || 0) : 0) - (c ? Math.abs(money(r[c]) || 0) : 0), symbol: sym ? r[sym] : "" });
      notes.push("TopstepX trades: fees subtracted from each trade's P&L.");
    } else if (fmt === "fills") {
      trades = pairFills(parsed, notes);
    } else {
      let tcol = mapping && mapping.time, pcol = mapping && mapping.pnl;
      if (!mapping) { // try to guess: exactly one obvious P&L column and a close/exit time column
        const pn = h.filter(x => /^(net\s*)?(realized\s*)?(p&?l|pnl|profit|closed\s*pnl)(\s*\(.*\))?$/i.test(x.trim()));
        const tm = h.find(x => /(exit|close|closed|closing)[\s_]*(time|date|at)?/i.test(x)) || h.find(x => /time|date/i.test(x));
        if (pn.length === 1 && tm) { pcol = pn[0]; tcol = tm; notes.push(`Columns guessed: time = "${tm}", P&L = "${pn[0]}". If that's wrong, the numbers will look off.`); }
      }
      if (!tcol || !pcol) return { trades: [], format: "generic", needsMapping: true, headers: h, notes };
      for (const r of parsed.rows) trades.push({ time: parseTime(r[tcol]), pnl: money(r[pcol]), symbol: "" });
    }
    const bad = trades.filter(t => !t.time || isNaN(t.pnl)).length;
    if (bad) notes.push(`${bad} row(s) skipped: missing time or P&L.`);
    trades = trades.filter(t => t.time && !isNaN(t.pnl)).sort((a, b) => a.time - b.time);
    return { trades, format: fmt, notes };
  }

  // FIFO-pair filled orders into round trips (for exports that list fills, not trades).
  function pairFills(parsed, notes) {
    const h = parsed.headers;
    const S = col(h, "Symbol") || col(h, "Contract"), side = col(h, "Side") || col(h, "B/S") || col(h, "Buy/Sell"),
      qty = col(h, "Filled Qty") || col(h, "Qty Filled") || col(h, "Quantity") || col(h, "Qty"),
      px = col(h, "Fill price") || col(h, "Avg Fill Price"), st = col(h, "Status"),
      tm = col(h, "Closing time") || col(h, "Fill Time") || col(h, "Timestamp") || col(h, "Time") || h.find(x => /^update time/i.test(x)),
      com = col(h, "Commission");
    const fills = parsed.rows.filter(r => !st || /fill|complete/i.test(r[st] || ""))
      .map(r => ({ sym: r[S], buy: /buy|^\s*b\s*$/i.test(r[side] || ""), q: parseFloat(r[qty]) || 0, p: parseFloat(r[px]), t: parseTime(r[tm]), c: Math.abs(money(r[com]) || 0) }))
      .filter(f => f.q > 0 && !isNaN(f.p) && f.t).sort((a, b) => a.t - b.t);
    const open = {}, out = [], unknown = new Set();
    for (const f of fills) {
      const pv = pointValue(f.sym);
      if (pv == null) { unknown.add(f.sym); continue; }
      const book = open[f.sym] || (open[f.sym] = []);
      let q = f.q, fee = f.c;
      while (q > 0 && book.length && book[0].buy !== f.buy) {
        const o = book[0], m = Math.min(q, o.q);
        const pts = f.buy ? (o.p - f.p) : (f.p - o.p);
        out.push({ time: f.t, pnl: pts * pv * m - fee * (m / f.q) - o.c * (m / o.q0), symbol: f.sym });
        o.q -= m; q -= m;
        if (o.q === 0) book.shift();
      }
      if (q > 0) book.push({ buy: f.buy, q, q0: q, p: f.p, c: fee * (q / f.q) });
    }
    notes.push("Fill export: buys and sells paired first-in-first-out into round-trip trades.");
    if (unknown.size) notes.push(`Skipped unknown contract(s): ${[...unknown].join(", ")}.`);
    return out;
  }

  // Futures trading day: anything after 6pm local counts toward the next day's session.
  // Crypto perps firms reset at 00:00 UTC instead.
  function dayKey(d, reset) {
    if (reset === "utc") return d.toISOString().slice(0, 10);
    const x = new Date(d.getTime());
    if (x.getHours() >= 18) x.setDate(x.getDate() + 1);
    return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
  }

  function toDays(trades, reset) {
    const m = new Map();
    for (const t of trades) { const k = dayKey(t.time, reset); if (!m.has(k)) m.set(k, []); m.get(k).push(t.pnl); }
    return [...m.entries()].map(([date, pnls]) => ({ date, pnls, total: pnls.reduce((a, b) => a + b, 0) }));
  }

  function summary(trades, days) {
    const wins = trades.filter(t => t.pnl > 0).length;
    const tot = days.map(d => d.total);
    return {
      trades: trades.length, days: days.length,
      winRate: trades.length ? wins / trades.length : 0,
      net: tot.reduce((a, b) => a + b, 0),
      avgDay: tot.length ? tot.reduce((a, b) => a + b, 0) / tot.length : 0,
      worstDay: tot.length ? Math.min(...tot) : 0, bestDay: tot.length ? Math.max(...tot) : 0,
      greenDays: tot.filter(x => x > 0).length,
      sample: days.length < 20 ? "too small" : days.length < 40 ? "thin" : "ok",
    };
  }

  // ---------- simulation ----------
  function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

  // One day, applying a personal daily stop, the firm's daily loss limit and drawdown checks after every trade.
  function playDay(pnls, st, firm, scale, stop) {
    let cum = 0;
    // Percent daily limits (crypto firms) are measured off the start-of-day balance.
    const dll = firm.dllPct ? firm.dllPct * st.bal : firm.dll;
    for (const raw of pnls) {
      // Exports only give each trade's final P&L, not how far it went against you mid-trade,
      // so a stop can't be assumed to cut a trade at exactly the limit. Conservative rule: the trade that
      // crosses the stop (or a soft firm limit) counts in full, then the day ends.
      const x = raw * scale;
      cum += x; st.bal += x;
      if (firm.dd === "intraday") { st.peak = Math.max(st.peak, st.bal); st.floor = Math.max(st.floor, Math.min(st.peak - firm.maxLoss, firm.lockAt ?? Infinity)); }
      if (st.bal <= st.floor) return { cum, fail: true };
      if (dll && firm.dllHard && cum <= -dll) return { cum, fail: true };
      if ((stop != null && cum <= -stop) || (dll && !firm.dllHard && cum <= -dll)) break;
    }
    return { cum, fail: false };
  }

  function oneEval(days, firm, scale, stop, R, maxDays) {
    const st = { bal: firm.size, peak: firm.size, floor: firm.size - firm.maxLoss };
    const daily = []; let traded = 0;
    for (let k = 0; k < maxDays; k++) {
      const d = days[Math.floor(R() * days.length)];
      const { cum, fail } = playDay(d.pnls, st, firm, scale, stop);
      daily.push(cum); traded++;
      if (fail) return { r: "fail", n: k + 1 };
      if (firm.dd === "eod") { st.peak = Math.max(st.peak, st.bal); st.floor = Math.max(st.floor, Math.min(st.peak - firm.maxLoss, firm.lockAt ?? Infinity)); }
      const profit = st.bal - firm.size;
      if (profit >= firm.target && traded >= (firm.minDays || 0)) {
        const best = Math.max(...daily);
        if (!firm.consistency || best <= firm.consistency * profit) return { r: "pass", n: k + 1 };
      }
    }
    return { r: "unfinished", n: maxDays };
  }

  function simulate(days, firm, opts = {}) {
    const { scale = 1, stop = null, runs = 2000, maxDays = 60, seed = 7 } = opts;
    const R = rng(seed); let pass = 0, fail = 0; const passDays = [];
    for (let i = 0; i < runs; i++) {
      const o = oneEval(days, firm, scale, stop, R, maxDays);
      if (o.r === "pass") { pass++; passDays.push(o.n); } else if (o.r === "fail") fail++;
    }
    passDays.sort((a, b) => a - b);
    return { pass: pass / runs, fail: fail / runs, unfinished: (runs - pass - fail) / runs,
             medianDays: passDays.length ? passDays[Math.floor(passDays.length / 2)] : null };
  }

  // Honest range: re-draw the trader's own set of days (bootstrap), simulate each, report the 10th-90th percentile.
  function passRange(days, firm, opts = {}) {
    const K = opts.k || 25, R = rng(99), out = [];
    for (let k = 0; k < K; k++) {
      const re = days.map(() => days[Math.floor(R() * days.length)]);
      out.push(simulate(re, firm, { ...opts, runs: opts.innerRuns || 400, seed: 1000 + k }).pass);
    }
    out.sort((a, b) => a - b);
    return { low: out[Math.floor(K * 0.1)], high: out[Math.min(K - 1, Math.floor(K * 0.9))] };
  }

  function bestStop(days, firm, opts = {}) {
    const losses = days.map(d => -d.total).filter(x => x > 0).sort((a, b) => a - b);
    if (!losses.length) return null;
    const cands = new Set();
    for (const f of [0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5]) cands.add(Math.round(firm.maxLoss * f / 25) * 25);
    for (const q of [0.5, 0.75, 0.9]) cands.add(Math.round(losses[Math.floor(q * (losses.length - 1))] / 25) * 25);
    const rows = [{ stop: null, ...simulate(days, firm, { ...opts, stop: null }) }];
    for (const s of [...cands].filter(x => x > 0).sort((a, b) => a - b)) rows.push({ stop: s, ...simulate(days, firm, { ...opts, stop: s }) });
    const best = rows.reduce((a, b) => (b.pass - b.fail * 0.25 > a.pass - a.fail * 0.25 ? b : a));
    return { best, rows };
  }

  function bestScale(days, firm, opts = {}) {
    const rows = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2].map(s => ({ scale: s, ...simulate(days, firm, { ...opts, scale: s }) }));
    return { best: rows.reduce((a, b) => (b.pass > a.pass ? b : a)), rows };
  }

  // Days that would break the firm's daily limit, or eat 30%+ of the max loss, and what a stop would have kept.
  function badDays(days, firm, stop) {
    return days.filter(d => d.total <= -(firm.dll || (firm.dllPct ? firm.dllPct * firm.size : Infinity)) || d.total <= -0.3 * firm.maxLoss)
      .map(d => {
        let cum = 0, worst = 0, cut = null;
        d.pnls.forEach((p, i) => { cum += p; worst = Math.min(worst, cum); if (cut == null && stop != null && cum <= -stop) cut = i + 1; });
        return { date: d.date, total: d.total, trades: d.pnls.length, worstPoint: worst,
                 withStop: stop != null && cut != null ? d.pnls.slice(0, cut).reduce((a, b) => a + b, 0) : (stop != null ? d.total : null),
                 stoppedAfterTrade: cut };
      }).sort((a, b) => a.total - b.total);
  }


  // ---------- Execution cost: slippage + fees ----------
  // Slippage is only measurable where the export records the price you asked for (stop or limit) next to the price you got.
  // Stop orders: adverse gap between stop price and fill. Limit orders: can't fill worse, so 0. Market orders: no reference price, not measured.
  function execution(parsed, format) {
    const h = parsed.headers, out = { measured: 0, slip: 0, worst: 0, fees: 0, unmeasured: 0, rows: [], supported: true };
    const isFills = format === "fills", isTvOrders = has(h, ["Avg Fill Price"]) && has(h, ["Stop Price"]);
    if (format === "hyperliquid") {
      const f = col(h, "fee");
      for (const r of parsed.rows) out.fees += Math.abs(money(r[f]) || 0);
      out.supported = false; out.why = "Hyperliquid's trade export has fills but not the price you ordered at, so slippage can't be measured. Fees are counted.";
      return out;
    }
    if (!isFills && !isTvOrders) { out.supported = false; out.why = "This export has no order prices. For slippage, export your order history (TradingView: order history; Tradovate: Orders tab)."; return out; }
    const S = col(h, "Symbol") || col(h, "Contract"), side = col(h, "Side") || col(h, "B/S") || col(h, "Buy/Sell"), type = col(h, "Type") || col(h, "Order Type"),
      stopC = col(h, "Stop price") || col(h, "Stop Price"), fillC = col(h, "Fill price") || col(h, "Avg Fill Price"),
      qtyC = col(h, "Filled Qty") || col(h, "Qty Filled") || col(h, "Quantity"), st = col(h, "Status"), com = col(h, "Commission"),
      tm = col(h, "Closing time") || col(h, "Fill Time") || col(h, "Timestamp");
    for (const r of parsed.rows) {
      if (st && !/fill|complete/i.test(r[st] || "")) continue;
      const pv = pointValue(r[S]); if (com) out.fees += Math.abs(money(r[com]) || 0);
      const ty = (r[type] || "").toLowerCase(), q = parseFloat(r[qtyC]) || 0, fill = parseFloat(r[fillC]), stop = parseFloat(r[stopC]);
      if (/stop/.test(ty) && !isNaN(stop) && !isNaN(fill) && pv != null && q > 0) {
        const buy = /buy|^\s*b\s*$/i.test(r[side] || "");
        const pts = buy ? fill - stop : stop - fill;            // positive = you got a worse price than your stop
        const usd = Math.max(0, pts) * pv * q;
        out.measured++; out.slip += usd; out.worst = Math.max(out.worst, usd);
        if (usd > 0) out.rows.push({ time: r[tm], symbol: r[S], pts, usd });
      } else if (/market/.test(ty)) out.unmeasured++;
    }
    out.rows.sort((a, b) => b.usd - a.usd);
    return out;
  }

  root.PassPlan = { parseCSV, toTrades, toDays, summary, simulate, passRange, bestStop, bestScale, badDays, execution, detectFormat, money, pointValue };
  if (typeof module !== "undefined") module.exports = root.PassPlan;
})(typeof window !== "undefined" ? window : globalThis);
