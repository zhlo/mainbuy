import { BOLL_SQUEEZE_CONFIG, STRATEGY_META } from './strategyEngine';
import { detectSmartMoneyKeyBrokers, KEY_BROKER_TRACKING_MAP } from '../data/mockStocks';
import { expandCompactBrokerHistory } from './liveStockService';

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

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

/**
 * O(N) 預先計算整條 K 線序列的技術與籌碼指標（零未來函數）
 */
function precomputeSeries(kline) {
  const n = kline.length;
  const close = new Float64Array(n);
  const open = new Float64Array(n);
  const high = new Float64Array(n);
  const low = new Float64Array(n);
  const vol = new Float64Array(n);
  const ma5 = new Float64Array(n);
  const ma10 = new Float64Array(n);
  const ma20 = new Float64Array(n);
  const ma60 = new Float64Array(n);
  const vma5 = new Float64Array(n);
  const vma20 = new Float64Array(n);
  const bollUpper = new Float64Array(n);
  const bollLower = new Float64Array(n);
  const bw = new Float64Array(n);
  const pl60 = new Float64Array(n);
  const hc = new Float64Array(n);

  let sumC5 = 0;
  let sumC10 = 0;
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
    sumC10 += c;
    sumC20 += c;
    sumC20Sq += c * c;
    sumC60 += c;
    sumV5 += v;
    sumV20 += v;

    if (i >= 5) {
      sumC5 -= close[i - 5];
      sumV5 -= vol[i - 5];
    }
    if (i >= 10) sumC10 -= close[i - 10];
    if (i >= 20) {
      const oldC = close[i - 20];
      sumC20 -= oldC;
      sumC20Sq -= oldC * oldC;
      sumV20 -= vol[i - 20];
    }
    if (i >= 60) sumC60 -= close[i - 60];

    const c5Len = Math.min(5, i + 1);
    const c10Len = Math.min(10, i + 1);
    const c20Len = Math.min(20, i + 1);
    const c60Len = Math.min(60, i + 1);

    ma5[i] = Number(b.ma5) > 0 ? Number(b.ma5) : sumC5 / c5Len;
    ma10[i] = Number(b.ma10) > 0 ? Number(b.ma10) : sumC10 / c10Len;
    ma20[i] = Number(b.ma20) > 0 ? Number(b.ma20) : sumC20 / c20Len;
    ma60[i] = Number(b.ma60) > 0 ? Number(b.ma60) : sumC60 / c60Len;
    vma5[i] = sumV5 / c5Len;
    vma20[i] = sumV20 / c20Len;

    if (Number(b.bollUpper) > 0 && Number(b.bollLower) > 0) {
      bollUpper[i] = Number(b.bollUpper);
      bollLower[i] = Number(b.bollLower);
    } else {
      const mean = sumC20 / c20Len;
      const variance = Math.max(0, sumC20Sq / c20Len - mean * mean);
      const std = Math.sqrt(variance);
      bollUpper[i] = mean + 2 * std;
      bollLower[i] = Math.max(0.01, mean - 2 * std);
    }
    bw[i] = ma20[i] > 0 ? (bollUpper[i] - bollLower[i]) / ma20[i] : 0;

    // 60日位階 PL
    const lbStart = Math.max(0, i - 59);
    let hi60 = h;
    let lo60 = l > 0 ? l : c;
    for (let j = lbStart; j <= i; j++) {
      if (high[j] > hi60) hi60 = high[j];
      if (low[j] > 0 && low[j] < lo60) lo60 = low[j];
    }
    pl60[i] = hi60 > lo60 ? clamp(((c - lo60) / (hi60 - lo60)) * 100, 0, 100) : 50;

    // HC 冷熱指標
    const biasMonth = ma20[i] > 0 ? ((c - ma20[i]) / ma20[i]) * 100 : 0;
    const bandPos =
      bollUpper[i] > bollLower[i]
        ? clamp(((c - bollLower[i]) / (bollUpper[i] - bollLower[i])) * 12, 0, 12)
        : 6;
    const kdK = Number.isFinite(Number(b.k)) ? Number(b.k) : clamp(pl60[i], 15, 85);
    const biasScore = clamp(((biasMonth + 10) / 25) * 100, 0, 100);
    const bandScore = clamp((bandPos / 12) * 100, 0, 100);
    hc[i] = clamp(0.4 * biasScore + 0.35 * bandScore + 0.25 * kdK, 0, 100);
  }

  return {
    n,
    close,
    open,
    high,
    low,
    vol,
    ma5,
    ma10,
    ma20,
    ma60,
    vma5,
    vma20,
    bollUpper,
    bollLower,
    bw,
    pl60,
    hc
  };
}

/**
 * 預先整理該股「關鍵分點買超日期集合」（用於策略4歷史回測，零未來函數）
 */
function buildKeyBrokerBuyDates(stock) {
  const buyDates = new Set();
  if (!stock?.realBrokerDailyHistory || typeof stock.realBrokerDailyHistory !== 'object') {
    return buyDates;
  }
  const trackedNames = new Set();
  const entry = KEY_BROKER_TRACKING_MAP[stock.code];
  if (entry) {
    if (entry.broker) trackedNames.add(entry.broker);
    if (Array.isArray(entry.aliases)) {
      entry.aliases.forEach(a => trackedNames.add(a));
    }
  }
  const smartRaw = stock.hasRealBrokerReport ? detectSmartMoneyKeyBrokers(stock) : null;
  const smartList = Array.isArray(smartRaw?.topList) ? smartRaw.topList : [];
  smartList.forEach(s => {
    if (s?.name) trackedNames.add(s.name);
  });

  if (trackedNames.size === 0) return buyDates;

  const kline = Array.isArray(stock.kline) ? stock.kline : [];
  trackedNames.forEach(bName => {
    const rawHist = stock.realBrokerDailyHistory[bName];
    if (!Array.isArray(rawHist) || rawHist.length === 0) return;
    const expanded = expandCompactBrokerHistory(rawHist, kline);
    expanded.forEach(pt => {
      if (Number(pt?.net || 0) > 0 && pt?.date) {
        buyDates.add(String(pt.date).replace(/-/g, '/'));
      }
    });
  });

  return buyDates;
}

/**
 * 判斷指定交易日 t（盤後收盤）是否觸發對應策略的進場訊號
 */
function checkSignalAtBar(kline, s, t, strategyId, keyBrokerBuyDates) {
  if (t < 20 || t >= s.n - 1) return false;
  const bar = kline[t] || {};
  const prevBar = kline[t - 1] || {};
  const c = s.close[t];
  const o = s.open[t];
  const h = s.high[t];
  const l = s.low[t];
  const v = s.vol[t];
  if (c <= 0 || v <= 0) return false;

  const mainNet = Number(bar.mainNet || 0);
  const prevMainNet = Number(prevBar.mainNet || 0);
  const foreignNet = Number(bar.foreignNet || 0);
  const trustNet = Number(bar.trustNet || 0);
  const dealerHedgeNet = Number(bar.dealerHedgeNet || 0);
  const dealerHedgeAmtWan = Number(
    bar.dealerHedgeAmtWan ?? (dealerHedgeNet !== 0 ? (dealerHedgeNet * c) / 10 : 0)
  );
  const main1 = v > 0 ? (mainNet / v) * 100 : 0;
  const monthSlope = s.ma20[t - 5] > 0 ? ((s.ma20[t] - s.ma20[t - 5]) / s.ma20[t - 5]) * 100 : 0;
  const volGoldCross = s.vma5[t] > s.vma20[t] && s.vma20[t] > 0;

  if (strategyId === 'tripleWind') {
    const isBull = c > s.ma5[t] && s.ma5[t] >= s.ma20[t] && c > s.ma20[t] && monthSlope >= 0;
    if (!isBull || !volGoldCross || v < 500 || mainNet <= 0 || s.hc[t] >= 75) return false;
    let resonance = 0;
    if (main1 >= 4) resonance++;
    if (foreignNet > 0) resonance++;
    if (trustNet > 0) resonance++;
    if (dealerHedgeAmtWan >= 500) resonance++;
    if (s.ma20[t] >= s.ma60[t] && s.ma5[t] >= s.ma5[t - 1]) resonance++;
    return resonance >= 2;
  }

  if (strategyId === 'bollSqueeze') {
    if (t < 21) return false;
    const bwPrev = s.bw[t - 1];
    const bwNow = s.bw[t];
    if (bwNow <= bwPrev || c <= s.bollUpper[t] || c <= o) return false;

    // 實體紅K >= 45% & 月線正乖離 <= 12%
    const barRange = Math.max(0.01, h - l);
    const bodyRatio = (c - o) / barRange;
    const upperShadowRatio = (h - Math.max(o, c)) / barRange;
    const biasMonth = s.ma20[t] > 0 ? (c - s.ma20[t]) / s.ma20[t] : 0;
    if (bodyRatio < BOLL_SQUEEZE_CONFIG.MIN_BODY_RATIO) return false;
    if (biasMonth > BOLL_SQUEEZE_CONFIG.MAX_BIAS_MA20_PCT) return false;

    // 中軌走平或向上
    if (s.ma20[t] < s.ma20[t - 5] * 0.995) return false;

    // 量能確認與爆量長上影排除
    const vma5Prev = s.vma5[t - 1];
    if (vma5Prev < BOLL_SQUEEZE_CONFIG.MIN_AVG_VOL_5D) return false;
    const volMult = vma5Prev > 0 ? v / vma5Prev : 0;
    if (volMult < BOLL_SQUEEZE_CONFIG.BREAKOUT_VOL_MULT) return false;
    if (
      volMult >= BOLL_SQUEEZE_CONFIG.EXHAUSTION_VOL_MULT &&
      upperShadowRatio > BOLL_SQUEEZE_CONFIG.MAX_UPPER_SHADOW_RATIO
    ) {
      return false;
    }

    // T-1 壓縮 & 過去 10 日至少 70% 處於壓縮
    const lb60 = Math.max(0, t - BOLL_SQUEEZE_CONFIG.BW_LOOKBACK);
    const histBw = [];
    for (let j = lb60; j < t; j++) {
      if (s.bw[j] > 0) histBw.push(s.bw[j]);
    }
    histBw.sort((a, b) => a - b);
    const bwP15 =
      histBw.length >= 10
        ? histBw[Math.floor(histBw.length * BOLL_SQUEEZE_CONFIG.BW_LOW_PERCENTILE)]
        : BOLL_SQUEEZE_CONFIG.BW_THRESHOLD;

    const isSq = val =>
      val > 0 &&
      (val <= BOLL_SQUEEZE_CONFIG.BW_THRESHOLD ||
        (val <= bwP15 && val <= BOLL_SQUEEZE_CONFIG.BW_MAX_RELATIVE_CAP));

    if (!isSq(bwPrev)) return false;
    const sqWin = Math.min(BOLL_SQUEEZE_CONFIG.SQUEEZE_DAYS, t);
    let sqCnt = 0;
    for (let j = t - sqWin; j < t; j++) {
      if (isSq(s.bw[j])) sqCnt++;
    }
    if (sqCnt / sqWin < BOLL_SQUEEZE_CONFIG.SQUEEZE_MIN_RATIO) return false;

    return mainNet > 0;
  }

  if (strategyId === 'warrantHedge') {
    return (
      dealerHedgeAmtWan >= BOLL_SQUEEZE_CONFIG.WARRANT_HEDGE_BONUS_WAN &&
      mainNet > 0 &&
      c >= s.ma5[t] &&
      s.hc[t] < 78 &&
      v >= 500
    );
  }

  if (strategyId === 'keyBrokerDip') {
    const nearSupport =
      s.pl60[t] <= 48 ||
      (s.ma20[t] > 0 && Math.abs((c - s.ma20[t]) / s.ma20[t]) <= 0.035) ||
      (s.ma60[t] > 0 && Math.abs((c - s.ma60[t]) / s.ma60[t]) <= 0.04);
    if (!nearSupport || s.hc[t] >= 65 || v < 300) return false;
    const dateStr = String(bar.date || '').replace(/-/g, '/');
    const hasKeyBuy = keyBrokerBuyDates.has(dateStr);
    const isDay1Reversal = mainNet > 0 && prevMainNet <= 0 && c > o && main1 >= 3;
    return hasKeyBuy || isDay1Reversal;
  }

  return false;
}

/**
 * 單一股票 × 單一策略 完整歷史訊號進出點回測（無未來函數，嚴守 -7% 硬停損上限）
 * 回傳所有歷史交易明細（供 K 線圖標示「進／出」點位，也供大數據回測彙總）
 */
export function simulateStockStrategy(stock, strategyId = 'tripleWind') {
  const kline = Array.isArray(stock?.kline) ? stock.kline : [];
  if (kline.length < 22) return [];

  const s = precomputeSeries(kline);
  const keyBrokerBuyDates = strategyId === 'keyBrokerDip' ? buildKeyBrokerBuyDates(stock) : new Set();
  const trades = [];

  const maxTimeStopDays =
    strategyId === 'warrantHedge' ? 5 : strategyId === 'bollSqueeze' ? 7 : 10;

  let t = 20;
  while (t < s.n - 1) {
    if (!checkSignalAtBar(kline, s, t, strategyId, keyBrokerBuyDates)) {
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

    // 過濾 T+1 一字漲停鎖死買不到（Open == High == Low 且漲幅 >= 9.5%）
    const gapPct = (entryOpen - prevClose) / prevClose;
    const isLockedLimitUp =
      s.open[entryIdx] === s.high[entryIdx] &&
      s.high[entryIdx] === s.low[entryIdx] &&
      gapPct >= 0.095;
    if (isLockedLimitUp || gapPct > BOLL_SQUEEZE_CONFIG.MAX_ENTRY_GAP_PCT) {
      t++;
      continue;
    }

    const entryPrice = Number((entryOpen * (1 + SLIPPAGE_RATE)).toFixed(2));
    const capStop7 = entryPrice * (1 + BOLL_SQUEEZE_CONFIG.MAX_HARD_STOP_CAP_PCT); // -7%
    const defaultStop5 = entryPrice * (1 + BOLL_SQUEEZE_CONFIG.HARD_STOP_LOSS_PCT); // -5%
    const structuralFloor = s.low[t] > 0 && s.low[t] < entryPrice * 0.982 ? s.low[t] : defaultStop5;
    const hardStopPrice = Math.max(capStop7, Math.min(defaultStop5, structuralFloor));

    // 1. 完整訊號出場模擬
    let activeStop = hardStopPrice;
    let peakHigh = Math.max(entryPrice, s.high[entryIdx]);
    let exitIdx = -1;
    let exitPrice = 0;
    let exitReason = '';

    for (let j = entryIdx; j < s.n; j++) {
      if (s.high[j] > peakHigh) peakHigh = s.high[j];
      const peakGain = (peakHigh - entryPrice) / entryPrice;

      // 兩段式移動停利：+8% 移保本，+12% 啟動 4.5% 高點回檔
      if (peakGain >= BOLL_SQUEEZE_CONFIG.TRAILING_ACTIVATE_PCT) {
        activeStop = Math.max(
          activeStop,
          peakHigh * (1 - BOLL_SQUEEZE_CONFIG.TRAILING_DRAWDOWN_PCT)
        );
      } else if (peakGain >= BOLL_SQUEEZE_CONFIG.BREAKEVEN_ACTIVATE_PCT) {
        activeStop = Math.max(activeStop, entryPrice * 1.005);
      }

      // 進場隔日起檢查盤中觸及停損／移動停利
      if (j > entryIdx && s.low[j] <= activeStop) {
        exitIdx = j;
        exitPrice = Math.min(s.open[j], activeStop);
        exitReason = activeStop >= entryPrice ? '移動停利' : '硬停損';
        break;
      }

      // 進場當日若收盤直接重挫跌破硬停損
      if (j === entryIdx && s.close[j] <= hardStopPrice) {
        exitIdx = j;
        exitPrice = s.close[j];
        exitReason = '硬停損';
        break;
      }

      if (j > entryIdx) {
        const curMainNet = Number(kline[j]?.mainNet || 0);
        // 橘燈高檔降溫停利
        if (s.hc[j] >= 80 && curMainNet < 0 && s.close[j] > entryPrice) {
          exitIdx = j;
          exitPrice = s.close[j];
          exitReason = '橘燈停利';
          break;
        }
        // 獲利後跌破 MA10 停利
        if (peakGain >= 0.05 && s.close[j] < s.ma10[j]) {
          exitIdx = j;
          exitPrice = s.close[j];
          exitReason = '破MA10停利';
          break;
        }
        // 跌破月線結構出場
        if (s.close[j] < s.ma20[j]) {
          exitIdx = j;
          exitPrice = s.close[j];
          exitReason = '破月線出場';
          break;
        }
        // 時間停損換股
        const held = j - entryIdx;
        const curRet = (s.close[j] - entryPrice) / entryPrice;
        if (held >= maxTimeStopDays && curRet >= -0.03 && curRet <= 0.03) {
          exitIdx = j;
          exitPrice = s.close[j];
          exitReason = '時間換股';
          break;
        }
      }
    }

    const isOpen = exitIdx === -1;
    const finalExitIdx = isOpen ? s.n - 1 : exitIdx;
    const finalExitPrice = isOpen ? s.close[s.n - 1] : Number(exitPrice.toFixed(2));
    const holdDays = Math.max(1, finalExitIdx - entryIdx);
    const returnPct = calcNetPct(entryPrice, finalExitPrice);

    // 2. 平行計算「如果都只持有一週（5 個交易日）」績效（仍保留 -7% 硬停損保護）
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

    // 跳到出場日後再尋找下一筆訊號（不重疊加碼，確保統計乾淨）
    t = finalExitIdx + 1;
  }

  return trades;
}

/**
 * 計算一組交易序列的權益曲線與最大回撤 MDD（採單筆 20% 資金配置＝同時最多 5 檔，貼近實戰）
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
export function runBigDataBacktest(stocks = []) {
  const reports = {};

  STRATEGY_META.forEach(meta => {
    const sid = meta.id;
    const allTrades = [];
    const triggeredCodes = new Set();

    for (let i = 0; i < stocks.length; i++) {
      const st = stocks[i];
      if (!st || !st.code || st.code === 'TAIEX' || !Array.isArray(st.kline) || st.kline.length < 22) {
        continue;
      }
      const stockTrades = simulateStockStrategy(st, sid);
      if (stockTrades.length > 0) {
        triggeredCodes.add(st.code);
        for (let k = 0; k < stockTrades.length; k++) {
          allTrades.push(stockTrades[k]);
        }
      }
    }

    const closed = allTrades.filter(t => !t.isOpen);
    const open = allTrades.filter(t => t.isOpen);

    // 依出場日期排序（建構真實時間軸權益曲線）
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

    // 「如果都只持有一週（5 個交易日）」完整對照統計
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

    // 最新 40 筆歷史訊號明細（依進場日倒序）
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
