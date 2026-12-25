import { BOLL_SQUEEZE_CONFIG, STRATEGY_META } from './strategyEngine';

// 台股實際交易成本：買進手續費 (0.1425%×6折) + 賣出手續費 (0.1425%×6折) + 證交稅 (0.3%)
const BUY_FEE_RATE = BOLL_SQUEEZE_CONFIG.FEE_RATE * BOLL_SQUEEZE_CONFIG.FEE_DISCOUNT;
const SELL_FEE_RATE =
  BOLL_SQUEEZE_CONFIG.FEE_RATE * BOLL_SQUEEZE_CONFIG.FEE_DISCOUNT +
  BOLL_SQUEEZE_CONFIG.SELL_TAX_RATE;
const SLIPPAGE_RATE = BOLL_SQUEEZE_CONFIG.SLIPPAGE_PCT;

function calcNetPct(entryPrice, exitPrice) {
  if (!entryPrice || !exitPrice || entryPrice <= 0 || exitPrice <= 0) return 0;
  const netBuy = entryPrice * (1 + BUY_FEE_RATE);
  const netSell = exitPrice * (1 - SELL_FEE_RATE);
  return Number((((netSell - netBuy) / netBuy) * 100).toFixed(2));
}

/**
 * 建構加權指數（TAIEX）每日多空濾網表（Close >= MA20）
 */
function buildTaiexRegimeMap(taiex) {
  const map = new Map();
  const kl = Array.isArray(taiex?.kline) ? taiex.kline : [];
  if (kl.length === 0) return map;
  let sum20 = 0;
  for (let i = 0; i < kl.length; i++) {
    const c = Number(kl[i]?.close || 0);
    sum20 += c;
    if (i >= 20) sum20 -= Number(kl[i - 20]?.close || 0);
    const ma20 = Number(kl[i]?.ma20) || sum20 / Math.min(20, i + 1);
    const d = String(kl[i]?.date || '').replace(/-/g, '/');
    if (d) {
      map.set(d, c >= ma20);
    }
  }
  return map;
}

/**
 * O(N) 預先計算整條 K 線序列的技術指標（零未來函數）
 */
function precomputeSeries(kline) {
  const n = kline.length;
  const close = new Float64Array(n);
  const open = new Float64Array(n);
  const high = new Float64Array(n);
  const low = new Float64Array(n);
  const vol = new Float64Array(n);
  const ma5 = new Float64Array(n);
  const ma20 = new Float64Array(n);
  const ma60 = new Float64Array(n);
  const vma5 = new Float64Array(n);
  const vma20 = new Float64Array(n);
  const bollUpper = new Float64Array(n);
  const bw = new Float64Array(n);
  const hi20 = new Float64Array(n);
  const hi60 = new Float64Array(n);

  let sumC5 = 0;
  let sumC20 = 0;
  let sumC20Sq = 0;
  let sumC60 = 0;
  let sumV5 = 0;
  let sumV20 = 0;

  for (let i = 0; i < n; i++) {
    const b = kline[i] || {};
    const c = Number(b.close || 0);
    const o = Number(b.open || c);
    const h = Number(b.high || c);
    const l = Number(b.low || c);
    const v = Number(b.volume || 0);

    close[i] = c;
    open[i] = o;
    high[i] = h;
    low[i] = l;
    vol[i] = v;

    sumC5 += c;
    sumC20 += c;
    sumC20Sq += c * c;
    sumC60 += c;
    sumV5 += v;
    sumV20 += v;

    if (i >= 5) {
      sumC5 -= close[i - 5];
      sumV5 -= vol[i - 5];
    }
    if (i >= 20) {
      const oldC = close[i - 20];
      sumC20 -= oldC;
      sumC20Sq -= oldC * oldC;
      sumV20 -= vol[i - 20];
    }
    if (i >= 60) sumC60 -= close[i - 60];

    const c5Len = Math.min(5, i + 1);
    const c20Len = Math.min(20, i + 1);
    const c60Len = Math.min(60, i + 1);

    ma5[i] = Number(b.ma5) > 0 ? Number(b.ma5) : sumC5 / c5Len;
    ma20[i] = Number(b.ma20) > 0 ? Number(b.ma20) : sumC20 / c20Len;
    ma60[i] = Number(b.ma60) > 0 ? Number(b.ma60) : sumC60 / c60Len;
    vma5[i] = sumV5 / c5Len;
    vma20[i] = sumV20 / c20Len;

    let bu = Number(b.bollUpper);
    let bl = Number(b.bollLower);
    if (!(bu > 0 && bl > 0)) {
      const mean = sumC20 / c20Len;
      const variance = Math.max(0, sumC20Sq / c20Len - mean * mean);
      const std = Math.sqrt(variance);
      bu = mean + 2 * std;
      bl = Math.max(0.01, mean - 2 * std);
    }
    bollUpper[i] = bu;
    bw[i] = ma20[i] > 0 ? (bu - bl) / ma20[i] : 0;

    // 不含今日的過去 20 日 / 60 日最高價
    let h20 = 0;
    let h60 = 0;
    for (let j = Math.max(0, i - 59); j < i; j++) {
      if (high[j] > h60) h60 = high[j];
      if (j >= i - 19 && high[j] > h20) h20 = high[j];
    }
    hi20[i] = h20;
    hi60[i] = h60;
  }

  return { n, close, open, high, low, vol, ma5, ma20, ma60, vma5, vma20, bollUpper, bw, hi20, hi60 };
}

/**
 * 判斷指定交易日 t（盤後收盤）是否觸發對應策略的進場訊號（與選股頁 100% 同步）
 */
function checkSignalAtBar(kline, s, t, strategyId, taiexBullMap) {
  if (t < 60 || t >= s.n - 1) return false;

  const bar = kline[t] || {};
  const dateKey = String(bar.date || '').replace(/-/g, '/');
  if (taiexBullMap && taiexBullMap.size > 0 && taiexBullMap.has(dateKey)) {
    if (!taiexBullMap.get(dateKey)) return false; // 大盤跌破月線濾網：空手防大回撤
  }

  const prevBar = kline[t - 1] || {};
  const c = s.close[t];
  const o = s.open[t];
  const v = s.vol[t];
  if (c <= 0 || v <= 0 || c <= o) return false;

  const mainNet = Number(bar.mainNet || 0);
  const foreignNet = Number(bar.foreignNet || 0);
  const prevForeignNet = Number(prevBar.foreignNet || 0);
  const trustNet = Number(bar.trustNet || 0);
  const prevTrustNet = Number(prevBar.trustNet || 0);
  const dealerHedgeNet = Number(bar.dealerHedgeNet || 0);
  const dealerHedgeAmtWan = Number(
    bar.dealerHedgeAmtWan ?? (dealerHedgeNet !== 0 ? (dealerHedgeNet * c) / 10 : 0)
  );
  const bias20 = s.ma20[t] > 0 ? (c - s.ma20[t]) / s.ma20[t] : 0;
  const ma20Up = s.ma20[t] >= s.ma20[t - 5];

  if (strategyId === 'bollSqueeze') {
    return (
      s.bw[t - 1] > 0 &&
      s.bw[t - 1] <= BOLL_SQUEEZE_CONFIG.BW_THRESHOLD &&
      s.bw[t] > s.bw[t - 1] &&
      c > s.bollUpper[t] &&
      ma20Up &&
      c > s.ma60[t] &&
      v >= s.vma5[t - 1] * BOLL_SQUEEZE_CONFIG.BREAKOUT_VOL_MULT &&
      v >= BOLL_SQUEEZE_CONFIG.MIN_AVG_VOL_5D &&
      (mainNet > 0 || trustNet > 0 || foreignNet > 0)
    );
  }

  if (strategyId === 'tripleWind') {
    const instConsec =
      (trustNet > 0 && prevTrustNet > 0) ||
      (foreignNet > 0 && prevForeignNet > 0 && mainNet > 0);
    return (
      c > s.ma5[t] &&
      s.ma5[t] > s.ma20[t] &&
      s.ma20[t] > s.ma60[t] &&
      ma20Up &&
      s.hi20[t] > 0 &&
      c >= s.hi20[t] * 0.99 &&
      bias20 <= 0.08 &&
      v >= s.vma20[t] * 1.3 &&
      v >= 800 &&
      instConsec &&
      mainNet > 0
    );
  }

  if (strategyId === 'leader60') {
    let main5Sum = 0;
    for (let k = t - 4; k <= t; k++) main5Sum += Number(kline[k]?.mainNet || 0);
    return (
      s.hi60[t] > 0 &&
      c > s.hi60[t] &&
      c > s.ma5[t] &&
      s.ma5[t] > s.ma20[t] &&
      s.ma20[t] > s.ma60[t] &&
      bias20 <= 0.1 &&
      v >= s.vma20[t] * 1.4 &&
      v >= 800 &&
      mainNet > 0 &&
      main5Sum > 0
    );
  }

  if (strategyId === 'warrantHedge') {
    return (
      dealerHedgeAmtWan >= BOLL_SQUEEZE_CONFIG.WARRANT_HEDGE_MIN_WAN &&
      c > s.ma5[t] &&
      s.ma5[t] > s.ma20[t] &&
      s.ma20[t] > s.ma60[t] &&
      ma20Up &&
      s.hi20[t] > 0 &&
      c >= s.hi20[t] * 0.985 &&
      bias20 <= 0.08 &&
      v >= s.vma20[t] * 1.2 &&
      v >= 600 &&
      mainNet > 0
    );
  }

  return false;
}

/**
 * 單一股票 × 單一策略 完整歷史訊號進出點回測（無未來函數，非對稱 1:3 風報比設計）
 */
export function simulateStockStrategy(stock, strategyId = 'bollSqueeze', taiex = null) {
  const kline = Array.isArray(stock?.kline) ? stock.kline : [];
  if (kline.length < 65) return [];

  const meta = STRATEGY_META.find(m => m.id === strategyId) || STRATEGY_META[0];
  const stopPct = meta.stopPct || 0.035;
  const trailDD = meta.trailDD || 0.1;

  const taiexBullMap = buildTaiexRegimeMap(taiex);
  const s = precomputeSeries(kline);
  const trades = [];

  let t = 60;
  while (t < s.n - 1) {
    if (!checkSignalAtBar(kline, s, t, strategyId, taiexBullMap)) {
      t++;
      continue;
    }

    const entryIdx = t + 1;
    const entryOpen = s.open[entryIdx];
    const prevClose = s.close[t];
    if (entryOpen <= 0 || prevClose <= 0) {
      t++;
      continue;
    }

    // 過濾 T+1 一字漲停鎖死買不到、開高超過 +5% 或大幅跳空開低 < -4%
    const gapPct = (entryOpen - prevClose) / prevClose;
    const isLockedLimitUp =
      s.open[entryIdx] === s.high[entryIdx] &&
      s.high[entryIdx] === s.low[entryIdx] &&
      gapPct >= 0.095;
    if (isLockedLimitUp || gapPct > BOLL_SQUEEZE_CONFIG.MAX_ENTRY_GAP_PCT || gapPct < -0.04) {
      t++;
      continue;
    }

    const entryPrice = Number((entryOpen * (1 + SLIPPAGE_RATE)).toFixed(2));
    const hardStopPrice = entryPrice * (1 - stopPct);

    // 1. 完整訊號出場模擬（緊停損截斷虧損 + 抱月線／寬移動停利吃滿主升段）
    let activeStop = hardStopPrice;
    let peakHigh = Math.max(entryPrice, s.high[entryIdx]);
    let exitIdx = -1;
    let exitPrice = 0;
    let exitReason = '';

    for (let j = entryIdx; j < s.n; j++) {
      if (s.high[j] > peakHigh) peakHigh = s.high[j];
      const peakGain = (peakHigh - entryPrice) / entryPrice;

      // 獲利達 +18% 以上才啟動 10%~11% 寬移動停利（不提早洗掉主升段大贏家）
      if (peakGain >= BOLL_SQUEEZE_CONFIG.TRAILING_ACTIVATE_PCT) {
        activeStop = Math.max(activeStop, peakHigh * (1 - trailDD));
      }

      if (j > entryIdx && s.low[j] <= activeStop) {
        exitIdx = j;
        exitPrice = Math.min(s.open[j], activeStop);
        exitReason = activeStop > entryPrice ? '移動停利' : '硬停損';
        break;
      }

      if (j === entryIdx && s.close[j] <= hardStopPrice) {
        exitIdx = j;
        exitPrice = s.close[j];
        exitReason = '硬停損';
        break;
      }

      if (
        j > entryIdx &&
        s.close[j] < s.ma20[j] &&
        j - entryIdx >= BOLL_SQUEEZE_CONFIG.MIN_HOLD_BEFORE_MA20
      ) {
        exitIdx = j;
        exitPrice = s.close[j];
        exitReason = s.close[j] > entryPrice ? '破月線停利' : '破月線出場';
        break;
      }
    }

    const isOpen = exitIdx === -1;
    const finalExitIdx = isOpen ? s.n - 1 : exitIdx;
    const finalExitPrice = isOpen ? s.close[s.n - 1] : Number(exitPrice.toFixed(2));
    const holdDays = Math.max(1, finalExitIdx - entryIdx);
    const returnPct = calcNetPct(entryPrice, finalExitPrice);

    // 2. 平行計算「如果都只持有一週（5 個交易日）」績效（保留同比例緊停損）
    let week1ReturnPct = null;
    let week1ExitDate = null;
    if (entryIdx + 5 < s.n) {
      let wExitPrice = s.close[entryIdx + 5];
      let wExitIdx = entryIdx + 5;
      for (let w = entryIdx + 1; w <= entryIdx + 5; w++) {
        if (s.low[w] <= hardStopPrice) {
          wExitPrice = Math.min(s.open[w], hardStopPrice);
          wExitIdx = w;
          break;
        }
      }
      week1ReturnPct = calcNetPct(entryPrice, wExitPrice);
      week1ExitDate = kline[wExitIdx]?.date || '';
    }

    trades.push({
      code: stock.code,
      name: stock.name,
      strategyId,
      signalIdx: t,
      entryIdx,
      exitIdx: finalExitIdx,
      entryDate: kline[entryIdx]?.date || '',
      exitDate: kline[finalExitIdx]?.date || '',
      entryPrice,
      exitPrice: finalExitPrice,
      hardStopPrice: Number(hardStopPrice.toFixed(2)),
      holdDays,
      returnPct,
      isOpen,
      exitReason: isOpen ? '訊號持倉中' : exitReason,
      week1ReturnPct,
      week1ExitDate
    });

    t = finalExitIdx + 1;
  }

  return trades;
}

/**
 * 計算權益曲線與最大回撤 MDD（單筆 20% 資金配置＝同時最多 5 檔）
 */
function calcPortfolioCurveAndMdd(sortedReturns = [], slotWeight = 0.2) {
  let equity = 100;
  let peak = 100;
  let maxDrawdown = 0;
  const curve = [{ idx: 0, equity: 100 }];

  for (let i = 0; i < sortedReturns.length; i++) {
    const r = Number(sortedReturns[i] || 0);
    equity = equity * (1 + (r / 100) * slotWeight);
    if (equity > peak) peak = equity;
    const dd = peak > 0 ? ((peak - equity) / peak) * 100 : 0;
    if (dd > maxDrawdown) maxDrawdown = dd;
    curve.push({ idx: i + 1, equity: Number(equity.toFixed(2)) });
  }

  return {
    curve,
    totalReturnPct: Number((equity - 100).toFixed(1)),
    mddPct: Number(maxDrawdown.toFixed(1))
  };
}

/**
 * 針對所有載入個股執行 4 大策略「大數據全市場回測」＋「固定持有一週對照」
 */
export function runBigDataBacktest(stocks = [], taiex = null) {
  const reports = {};

  STRATEGY_META.forEach(meta => {
    const sid = meta.id;
    const allTrades = [];
    const triggeredCodes = new Set();

    for (let i = 0; i < stocks.length; i++) {
      const st = stocks[i];
      if (!st || !st.code || st.code === 'TAIEX' || !Array.isArray(st.kline) || st.kline.length < 65) {
        continue;
      }
      const stockTrades = simulateStockStrategy(st, sid, taiex);
      if (stockTrades.length > 0) {
        triggeredCodes.add(st.code);
        for (let k = 0; k < stockTrades.length; k++) {
          allTrades.push(stockTrades[k]);
        }
      }
    }

    const closed = allTrades.filter(t => !t.isOpen);
    const open = allTrades.filter(t => t.isOpen);

    const chronoClosed = [...closed].sort((a, b) =>
      String(a.exitDate).localeCompare(String(b.exitDate))
    );

    const wins = chronoClosed.filter(t => t.returnPct > 0);
    const losses = chronoClosed.filter(t => t.returnPct <= 0);
    const winRate =
      chronoClosed.length > 0
        ? Number(((wins.length / chronoClosed.length) * 100).toFixed(1))
        : 0;
    const avgWinPct =
      wins.length > 0
        ? Number((wins.reduce((s, t) => s + t.returnPct, 0) / wins.length).toFixed(2))
        : 0;
    const avgLossPct =
      losses.length > 0
        ? Number((losses.reduce((s, t) => s + t.returnPct, 0) / losses.length).toFixed(2))
        : 0;
    const expectancyPct =
      chronoClosed.length > 0
        ? Number((chronoClosed.reduce((s, t) => s + t.returnPct, 0) / chronoClosed.length).toFixed(2))
        : 0;
    const rewardRiskRatio =
      avgLossPct < 0 ? Number((avgWinPct / Math.abs(avgLossPct)).toFixed(2)) : avgWinPct > 0 ? 9.9 : 0;

    let maxGainTrade = null;
    let maxLossTrade = null;
    let maxHoldTrade = null;
    let holdSum = 0;

    chronoClosed.forEach(t => {
      holdSum += t.holdDays;
      if (!maxGainTrade || t.returnPct > maxGainTrade.returnPct) maxGainTrade = t;
      if (!maxLossTrade || t.returnPct < maxLossTrade.returnPct) maxLossTrade = t;
      if (!maxHoldTrade || t.holdDays > maxHoldTrade.holdDays) maxHoldTrade = t;
    });

    const avgHoldDays =
      chronoClosed.length > 0 ? Number((holdSum / chronoClosed.length).toFixed(1)) : 0;

    const { curve, totalReturnPct, mddPct } = calcPortfolioCurveAndMdd(
      chronoClosed.map(t => t.returnPct),
      0.2
    );

    // 固定持有一週（5 個交易日）對照
    const week1Samples = allTrades
      .filter(t => t.week1ReturnPct !== null)
      .sort((a, b) => String(a.week1ExitDate).localeCompare(String(b.week1ExitDate)));

    const w1Wins = week1Samples.filter(t => t.week1ReturnPct > 0);
    const w1Losses = week1Samples.filter(t => t.week1ReturnPct <= 0);
    const w1WinRate =
      week1Samples.length > 0
        ? Number(((w1Wins.length / week1Samples.length) * 100).toFixed(1))
        : 0;
    const w1Expectancy =
      week1Samples.length > 0
        ? Number(
            (
              week1Samples.reduce((s, t) => s + t.week1ReturnPct, 0) / week1Samples.length
            ).toFixed(2)
          )
        : 0;
    const w1AvgWin =
      w1Wins.length > 0
        ? Number((w1Wins.reduce((s, t) => s + t.week1ReturnPct, 0) / w1Wins.length).toFixed(2))
        : 0;
    const w1AvgLoss =
      w1Losses.length > 0
        ? Number((w1Losses.reduce((s, t) => s + t.week1ReturnPct, 0) / w1Losses.length).toFixed(2))
        : 0;
    let w1MaxGain = 0;
    let w1MaxLoss = 0;
    week1Samples.forEach(t => {
      if (t.week1ReturnPct > w1MaxGain) w1MaxGain = t.week1ReturnPct;
      if (t.week1ReturnPct < w1MaxLoss) w1MaxLoss = t.week1ReturnPct;
    });
    const w1Portfolio = calcPortfolioCurveAndMdd(
      week1Samples.map(t => t.week1ReturnPct),
      0.2
    );

    const recentTrades = [...allTrades]
      .sort((a, b) => String(b.entryDate).localeCompare(String(a.entryDate)))
      .slice(0, 40);

    reports[sid] = {
      strategyId: sid,
      name: meta.name,
      horizon: meta.horizon,
      totalTrades: allTrades.length,
      closedCount: chronoClosed.length,
      openCount: open.length,
      stockCoverage: triggeredCodes.size,
      winRate,
      expectancyPct,
      avgWinPct,
      avgLossPct,
      rewardRiskRatio,
      mddPct,
      totalReturnPct,
      avgHoldDays,
      maxHoldDays: maxHoldTrade?.holdDays || 0,
      maxHoldTrade,
      maxGainTrade,
      maxLossTrade,
      equityCurve: curve,
      oneWeek: {
        sampleCount: week1Samples.length,
        winRate: w1WinRate,
        expectancyPct: w1Expectancy,
        avgWinPct: w1AvgWin,
        avgLossPct: w1AvgLoss,
        maxGainPct: Number(w1MaxGain.toFixed(2)),
        maxLossPct: Number(w1MaxLoss.toFixed(2)),
        mddPct: w1Portfolio.mddPct,
        totalReturnPct: w1Portfolio.totalReturnPct,
        equityCurve: w1Portfolio.curve
      },
      recentTrades
    };
  });

  return reports;
}
