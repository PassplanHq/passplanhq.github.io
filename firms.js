// Prop-firm evaluation rules, 50K accounts. Each rule set records where it came from and when it was checked.
// "dllHard": true = breaching the daily limit fails the account; false = the day just ends.
// Where a firm doesn't say, the stricter reading is used and noted. RE-VERIFY before every release.
(function (root) {
  const F = (o) => ({ size: 50000, dllHard: false, lockAt: null, consistency: null, minDays: 1, ...o });
  root.FIRMS = [
    F({ id: "lucid-pro", name: "Lucid Pro 50K", target: 3000, maxLoss: 2000, dd: "eod", dll: null, minDays: 1,
        source: "https://lucidtrading.com/", checked: "2026-11-28",
        note: "Optional $1,200 daily limit (off by default). Lock point not published; modeled as never locking." }),
    F({ id: "lucid-flex", name: "Lucid Flex 50K", target: 3000, maxLoss: 2000, dd: "eod", dll: 1200, consistency: 0.5,
        source: "https://lucidtrading.com/", checked: "2026-11-28", note: "Daily limit behavior not stated; modeled as ending the day." }),
    F({ id: "topstep", name: "Topstep 50K Combine", target: 3000, maxLoss: 2000, dd: "eod", lockAt: 50000, dll: 1000,
        consistency: 0.55, minDays: 2, source: "https://help.topstep.com/en/articles/8284197-trading-combine-parameters",
        checked: "2026-11-28", note: "Daily limit is optional, chosen at purchase. Consistency: best day under 55% of the target." }),
    F({ id: "alpha-std", name: "Alpha Futures Standard 50K", target: 3000, maxLoss: 2000, dd: "eod", lockAt: 50000,
        consistency: 0.5, minDays: 2, source: "https://alpha-futures.com/", checked: "2026-11-28" }),
    F({ id: "alpha-zero", name: "Alpha Futures Zero 50K", target: 3000, maxLoss: 2000, dd: "eod", lockAt: 50000, dll: 1000,
        source: "https://alpha-futures.com/", checked: "2026-11-28" }),
    F({ id: "mffu-pro", name: "MyFundedFutures Pro 50K", target: 3000, maxLoss: 2000, dd: "eod", minDays: 2,
        source: "https://myfundedfutures.com/", checked: "2026-11-28" }),
    F({ id: "mffu-rapid", name: "MyFundedFutures Rapid 50K", target: 3000, maxLoss: 2000, dd: "intraday", minDays: 2,
        source: "https://myfundedfutures.com/", checked: "2026-11-28" }),
    F({ id: "tradeday-eod", name: "TradeDay EOD 50K", target: 3000, maxLoss: 2000, dd: "eod", consistency: 0.3, minDays: 5,
        source: "https://tradeday.com/", checked: "2026-11-28" }),
    F({ id: "bulenox", name: "Bulenox 50K (EOD)", target: 3000, maxLoss: 2500, dd: "eod",
        source: "https://bulenox.com/accounts-pricing?risk=eod", checked: "2026-11-28" }),
    F({ id: "fundednext-flex", name: "FundedNext Flex 50K", target: 2500, maxLoss: 1500, dd: "eod", consistency: 0.4,
        source: "https://fundednext.com/futures", checked: "2026-11-28" }),
    // Vest first (priority). Live product today = Instant accounts: no eval, no daily limit, static drawdown = the fee, 95% split.
    // "Pass" here means: reach the profit goal before touching the drawdown floor.
    F({ id: "vest-instant-be", kind: "perps", name: "Vest Instant 10K: earn the $400 fee back", size: 10000, fee: 400,
        target: 422, maxLoss: 400, dd: "static", source: "https://next.vestmarkets.com/vest-capital", checked: "2026-11-29",
        note: "No evaluation: you're funded at once. Goal = $422 profit, which pays back the $400 fee at the 95% split. Drawdown $400 static (docs). No daily limit, no consistency rule, no minimum days." }),
    F({ id: "vest-instant-1k", kind: "perps", name: "Vest Instant 10K: make $1,000 before losing $400", size: 10000, fee: 400,
        target: 1000, maxLoss: 400, dd: "static", source: "https://docs.vestmarkets.com/vest-capital/overview.md", checked: "2026-11-29",
        note: "Same account, bigger goal: $1,000 profit (about $950 to you) before the $400 floor." }),
    F({ id: "vest-1step-10", kind: "perps", name: "Vest 1-Step 10K (10% target, 6% DD, 80% split)", size: 10000, fee: 180, target: 1000, maxLoss: 600, dd: "static",
        source: "https://next.vestmarkets.com/vest-capital", checked: "2026-11-29",
        note: "Read from Vest's custom builder: $180 list. Other builds: 5% target $270, 20% target $120, 8% DD $290, 95% split $230." }),
    // ---- Crypto perps (10K, 1-step). Day resets 00:00 UTC; daily limit is % of start-of-day balance and breaching it fails.
    // These firms measure equity including open P&L; exports only show closed P&L, so real odds are somewhat LOWER than shown.
    ...[["Classic", 110, 1000, 600], ["Pro", 85, 1200, 500], ["Turbo", 50, 900, 300]].map(([n, fee, tgt, ml]) =>
      F({ id: "propr-" + n.toLowerCase(), kind: "perps", reset: "utc", name: `Propr ${n} 1-Step 10K (perps)`, size: 10000, fee,
          target: tgt, maxLoss: ml, dd: "static", dllPct: 0.03, dllHard: true,
          source: "https://www.propr.xyz/rules", checked: "2026-11-29",
          note: "Built on Hyperliquid. Leverage 10x BTC/ETH/SOL, 2x other crypto (rulebook; homepage says 5x). US access not stated." })),
    ...[["Classic", 109, 1000, 600], ["Pro", 79, 1200, 500], ["Turbo", 49, 900, 300]].map(([n, fee, tgt, ml]) =>
      F({ id: "cft-" + n.toLowerCase(), kind: "perps", reset: "utc", name: `Crypto Fund Trader 1-Phase ${n} 10K`, size: 10000, fee,
          target: tgt, maxLoss: ml, dd: "static", dllPct: 0.03, dllHard: true, minDays: 5,
          source: "https://cryptofundtrader.com/faq", checked: "2026-11-29",
          note: "FAQ says a daily-limit breach 'may' deactivate the account; modeled as a fail. US allowed on CFT Terminal only." })),
  ];
  if (typeof module !== "undefined") module.exports = root.FIRMS;
})(typeof window !== "undefined" ? window : globalThis);
