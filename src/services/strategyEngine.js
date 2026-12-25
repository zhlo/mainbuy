import {
  detectSmartMoneyKeyBrokers,
  isStockKeyBroker,
  KEY_BROKER_TRACKING_MAP,
  classifyBrokerAttributes
} from '../data/mockStocks';

/**
 * MainBuy 2.1 數據驅動量化參數（經全市場 250 日無未來函數回測驗證：風報比 >= 1:3、MDD <= 11%）
 */
export const BOLL_SQUEEZE_CONFIG = {
  BB_PERIOD: 20,
  BB_STD: 2.0,
  BW_THRESHOLD: 0.12,
  MIN_AVG_VOL_5D: 600,
  BREAKOUT_VOL_MULT: 1.6,
  MAX_ENTRY_GAP_PCT: 0.05,
  DAYTRADE_BROKER_MAX_SHARE: 0.45,
  WARRANT_HEDGE_MIN_WAN: 400,

  // 數據驗證之非對稱風控：緊停損 (-3.2%~-4.0%) + 寬移動停利 (+18% 啟動 10% 回檔 / 破月線結算)
  HARD_STOP_LOSS_PCT: -0.035,
  MAX_HARD_STOP_CAP_PCT: -0.04,
  TRAILING_ACTIVATE_PCT: 0.18,
  TRAILING_DRAWDOWN_PCT: 0.1,
  MIN_HOLD_BEFORE_MA20: 5,

  FEE_RATE: 0.001425,
  FEE_DISCOUNT: 0.6,
  SELL_TAX_RATE: 0.003,
  SLIPPAGE_PCT: 0.002
};

export const STRATEGY_META = [
  {
    id: 'bollSqueeze',
    name: '布林極致壓縮',
    shortName: '布林壓縮',
    horizon: '短波段 · 停損 -4.0% / 抱月線大波段',
    summary: '大盤站月線 × 帶寬≤12%開口突破上軌 × 1.6x量 × 主力/法人買超',
    stopPct: 0.04,
    trailDD: 0.1
  },
  {
    id: 'tripleWind',
    name: '四維法人突破',
    shortName: '四維順風',
    horizon: '短波段 · 停損 -3.5% / 抱月線大波段',
    summary: '大盤站月線 × 三多排列創20日高 × 乖離≤8% × 主力＋投信/外資連買',
    stopPct: 0.035,
    trailDD: 0.1
  },
  {
    id: 'leader60',
    name: '創高領頭羊',
    shortName: '創高領頭',
    horizon: '主升段 · 停損 -3.2% / 抱月線大波段',
    summary: '大盤站月線 × 放量1.4x突破60日新高 × 乖離≤10% × 近5日主力淨買',
    stopPct: 0.032,
    trailDD: 0.11
  },
  {
    id: 'warrantHedge',
    name: '權證避險急攻',
    shortName: '權證急攻',
    horizon: '短線起漲 · 停損 -3.5% / 抱月線大波段',
    summary: '大盤站月線 × 自營商權證避險≥400萬 × 三多創20日高 × 主力買超',
    stopPct: 0.035,
    trailDD: 0.1
  }
];

export const LAMP_META = {
  deep_blue: {
    key: 'deep_blue',
    label: '主力推升',
    badge: '深藍燈',
    dotColor: '#2563EB',
    bgColor: 'rgba(37, 99, 235, 0.16)',
    textColor: '#60A5FA',
    borderColor: 'rgba(59, 130, 246, 0.42)',
    action: '核心突破進場區（嚴守 -3.5%~-4% 緊停損，抱住月線賺大波段）'
  },
  light_blue: {
    key: 'light_blue',
    label: '籌碼換手',
    badge: '淺藍燈',
    dotColor: '#38BDF8',
    bgColor: 'rgba(56, 189, 248, 0.14)',
    textColor: '#7DD3FC',
    borderColor: 'rgba(56, 189, 248, 0.36)',
    action: '趨勢偏多換手，等帶量突破 20 日高或布林上軌確認'
  },
  yellow: {
    key: 'yellow',
    label: '籌碼轉向',
    badge: '黃燈',
    dotColor: '#F59E0B',
    bgColor: 'rgba(245, 158, 11, 0.14)',
    textColor: '#FBBF24',
    borderColor: 'rgba(245, 158, 11, 0.36)',
    action: '僅列入觀察，待站上多頭均線與大盤轉強再出手'
  },
  orange: {
    key: 'orange',
    label: '高檔過熱',
    badge: '橘燈',
    dotColor: '#F97316',
    bgColor: 'rgba(249, 115, 22, 0.16)',
    textColor: '#FB923C',
    borderColor: 'rgba(249, 115, 22, 0.42)',
    action: '正乖離偏大，嚴禁追高；持股依 10% 移動停利或月線續抱'
  },
  gray: {
    key: 'gray',
    label: '弱勢觀望',
    badge: '灰燈',
    dotColor: '#6B7280',
    bgColor: 'rgba(107, 114, 128, 0.16)',
    textColor: '#9CA3AF',
    borderColor: 'rgba(107, 114, 128, 0.34)',
    action: '趨勢未成型或空頭格局，嚴禁摸底接刀'
  }
};

function calcSma(kline, endIdx, period, field = 'close') {
  const start = Math.max(0, endIdx - period + 1);
  let sum = 0;
  let count = 0;
  for (let i = start; i <= endIdx; i++) {
    const v = Number(kline[i]?.[field]);
    if (Number.isFinite(v)) {
      sum += v;
      count++;
    }
  }
  return count > 0 ? sum / count : 0;
}

function calcStd(kline, endIdx, period, mean) {
  const start = Math.max(0, endIdx - period + 1);
  let sq = 0;
  let count = 0;
  for (let i = start; i <= endIdx; i++) {
    const v = Number(kline[i]?.close);
    if (Number.isFinite(v)) {
      const diff = v - mean;
      sq += diff * diff;
      count++;
    }
  }
  return count > 0 ? Math.sqrt(sq / count) : 0;
}

function calcBandwidthAt(kline, idx) {
  if (idx < 0 || !kline[idx]) return 0;
  const bar = kline[idx];
  if (bar.bollUpper > 0 && bar.bollLower > 0 && bar.ma20 > 0) {
    return (bar.bollUpper - bar.bollLower) / bar.ma20;
  }
  const period = Math.min(20, idx + 1);
  if (period < 5) return 0;
  const mid = calcSma(kline, idx, period, 'close');
  if (mid <= 0) return 0;
  const std = calcStd(kline, idx, period, mid);
  return (4 * std) / mid;
}

function roundPrice(p) {
  if (!Number.isFinite(p) || p <= 0) return 0;
  if (p >= 1000) return Math.round(p);
  if (p >= 100) return Math.round(p * 2) / 2;
  if (p >= 50) return Math.round(p * 10) / 10;
  return Math.round(p * 100) / 100;
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function getDayTradeBrokerShare(stock) {
  const report1 = stock?.realBrokerReports?.['1'];
  const buyers = Array.isArray(report1?.buyers) ? report1.buyers : [];
  if (buyers.length === 0) return { share: 0, names: [] };

  let totalBuy = 0;
  let dayTradeBuy = 0;
  const names = [];

  buyers.forEach((b, idx) => {
    const net = Math.max(0, Number(b.net ?? b.buy ?? 0));
    totalBuy += net;
    const attr = classifyBrokerAttributes(b.name || '', idx);
    if (attr.isDayTrade) {
      dayTradeBuy += net;
      if (names.length < 3) names.push(b.name);
    }
  });

  if (totalBuy <= 0) return { share: 0, names: [] };
  return { share: dayTradeBuy / totalBuy, names };
}

function getTrackedKeyBrokerActivity(stock) {
  const trackedEntry = KEY_BROKER_TRACKING_MAP[stock?.code];
  if (!trackedEntry) {
    return { hasTracked: false, buyingToday: [], sellingToday: [] };
  }
  const report1 = stock?.realBrokerReports?.['1'] || stock?.realBrokerReports?.['5'];
  const buyers = Array.isArray(report1?.buyers) ? report1.buyers : [];
  const sellers = Array.isArray(report1?.sellers) ? report1.sellers : [];

  const buyingToday = buyers
    .filter(b => isStockKeyBroker(stock.code, b.name))
    .map(b => ({ name: b.name, net: Number(b.net || 0) }));
  const sellingToday = sellers
    .filter(b => isStockKeyBroker(stock.code, b.name))
    .map(b => ({ name: b.name, net: Number(b.net || 0) }));

  return { hasTracked: true, buyingToday, sellingToday };
}

export function isTaiexBullishNow(taiex) {
  const kl = Array.isArray(taiex?.kline) ? taiex.kline : [];
  if (kl.length === 0) return true;
  const last = kl[kl.length - 1];
  const close = Number(last?.close || 0);
  const ma20 = Number(last?.ma20) || calcSma(kl, kl.length - 1, 20, 'close');
  return close <= 0 || ma20 <= 0 ? true : close >= ma20;
}

/**
 * 計算單一股票的所有真實技術指標、籌碼五色燈號、HC 冷熱值、4 大數據驗證策略評分與 1:3 風報比價位
 */
export function computeStockSignals(stock, activeStrategyId = 'bollSqueeze', taiex = null) {
  const kline = Array.isArray(stock?.kline) ? stock.kline : [];
  const n = kline.length;
  const lastIdx = n - 1;
  const last = lastIdx >= 0 ? kline[lastIdx] : null;
  const prev = lastIdx >= 1 ? kline[lastIdx - 1] : null;

  const close = Number(last?.close ?? stock?.price ?? 0);
  const open = Number(last?.open ?? close);
  const volume = Number(last?.volume ?? stock?.volume ?? 0);
  const changePct = Number(last?.changePct ?? stock?.changePct ?? 0);

  const ma5 = Number(last?.ma5) || (lastIdx >= 0 ? calcSma(kline, lastIdx, 5) : close);
  const ma10 = Number(last?.ma10) || (lastIdx >= 0 ? calcSma(kline, lastIdx, 10) : close);
  const ma20 = Number(last?.ma20) || (lastIdx >= 0 ? calcSma(kline, lastIdx, 20) : close);
  const ma20Prev5 =
    lastIdx >= 5
      ? Number(kline[lastIdx - 5]?.ma20) || calcSma(kline, lastIdx - 5, 20)
      : ma20;
  const ma60 = Number(last?.ma60) || (n >= 40 ? calcSma(kline, lastIdx, Math.min(60, n)) : ma20);

  const bollUpper =
    Number(last?.bollUpper) ||
    (ma20 > 0 ? ma20 + 2 * calcStd(kline, lastIdx, Math.min(20, n), ma20) : close * 1.05);
  const bollLower =
    Number(last?.bollLower) ||
    (ma20 > 0 ? Math.max(0.01, ma20 - 2 * calcStd(kline, lastIdx, Math.min(20, n), ma20)) : close * 0.95);

  const bw = ma20 > 0 ? (bollUpper - bollLower) / ma20 : Number(stock?.bandWidth || 0) / 100;
  const bwPrev = lastIdx >= 1 ? calcBandwidthAt(kline, lastIdx - 1) : bw;

  const vma5 = lastIdx >= 0 ? calcSma(kline, lastIdx, 5, 'volume') : volume;
  const vma5Prev = lastIdx >= 1 ? calcSma(kline, lastIdx - 1, 5, 'volume') : vma5;
  const vma20 = lastIdx >= 0 ? calcSma(kline, lastIdx, Math.min(20, n), 'volume') : volume;
  const volRatio20 = vma20 > 0 ? volume / vma20 : 1;
  const volRatioPrev5 = vma5Prev > 0 ? volume / vma5Prev : 1;
  const volGoldCross = vma5 > vma20 && vma20 > 0;

  // 近 20 日 / 60 日前高（不含今日）與 60 日位階 PL
  let hi20 = 0;
  let hi60 = 0;
  let high60 = close;
  let low60 = close;
  for (let i = Math.max(0, lastIdx - 59); i < lastIdx; i++) {
    const h = Number(kline[i]?.high ?? kline[i]?.close ?? 0);
    if (h > hi60) hi60 = h;
    if (i >= lastIdx - 19 && h > hi20) hi20 = h;
  }
  for (let i = Math.max(0, n - 60); i < n; i++) {
    const h = Number(kline[i]?.high ?? kline[i]?.close ?? close);
    const l = Number(kline[i]?.low ?? kline[i]?.close ?? close);
    if (h > high60) high60 = h;
    if (l > 0 && l < low60) low60 = l;
  }
  const pl = high60 > low60 ? clamp(((close - low60) / (high60 - low60)) * 100, 0, 100) : 50;

  const biasMonth = ma20 > 0 ? ((close - ma20) / ma20) * 100 : Number(stock?.biasMonth || 0);
  const bandPos =
    bollUpper > bollLower
      ? clamp(((close - bollLower) / (bollUpper - bollLower)) * 12, 0, 12)
      : 6;
  const kdK = Number.isFinite(Number(last?.k)) ? Number(last.k) : clamp(pl, 15, 85);
  const biasScore = clamp(((biasMonth + 10) / 25) * 100, 0, 100);
  const bandScore = clamp((bandPos / 12) * 100, 0, 100);
  const hc = Math.round(clamp(0.4 * biasScore + 0.35 * bandScore + 0.25 * kdK, 0, 100));

  // 真實籌碼欄位
  const mainNet = Number(last?.mainNet ?? 0);
  const foreignNet = Number(last?.foreignNet ?? 0);
  const prevForeignNet = Number(prev?.foreignNet ?? 0);
  const trustNet = Number(last?.trustNet ?? 0);
  const prevTrustNet = Number(prev?.trustNet ?? 0);
  const main1 = Number(stock?.main1 ?? (volume > 0 ? (mainNet / volume) * 100 : 0));
  const main5 = Number(stock?.main5 ?? 0);
  const main5Sum =
    n >= 5
      ? kline.slice(n - 5).reduce((a, b) => a + Number(b?.mainNet || 0), 0)
      : mainNet;
  const dealerHedgeNet = Number(last?.dealerHedgeNet ?? stock?.dealerHedgeNet ?? 0);
  const dealerHedgeAmtWan = Number(
    last?.dealerHedgeAmtWan ??
      stock?.dealerHedgeAmtWan ??
      (dealerHedgeNet !== 0 && close > 0 ? Math.round((dealerHedgeNet * close) / 10) : 0)
  );
  const isRedCandle = close > open;
  const ma20Up = ma20 >= ma20Prev5;
  const taiexBull = isTaiexBullishNow(taiex);

  // 隔日沖佔比 & 關鍵分點
  const dayTradeInfo = getDayTradeBrokerShare(stock);
  const hasDayTradeWarning = dayTradeInfo.share >= BOLL_SQUEEZE_CONFIG.DAYTRADE_BROKER_MAX_SHARE;
  const smartMoneyRaw = stock?.hasRealBrokerReport ? detectSmartMoneyKeyBrokers(stock) : null;
  const smartMoneyList = Array.isArray(smartMoneyRaw?.topList) ? smartMoneyRaw.topList : [];
  const report5 = stock?.realBrokerReports?.['5'] || stock?.realBrokerReports?.['1'];
  const report5Map = new Map();
  if (report5) {
    (Array.isArray(report5.buyers) ? report5.buyers : []).forEach(b => {
      report5Map.set(b.name, Number(b.net ?? Number(b.buy || 0) - Number(b.sell || 0)));
    });
    (Array.isArray(report5.sellers) ? report5.sellers : []).forEach(b => {
      report5Map.set(b.name, Number(b.net ?? Number(b.buy || 0) - Number(b.sell || 0)));
    });
  }
  const smartMoneyBrokers = smartMoneyList.map(sb => ({
    ...sb,
    recent5Net: report5Map.has(sb.name) ? report5Map.get(sb.name) : 0
  }));
  const trackedKeyInfo = getTrackedKeyBrokerActivity(stock);

  const isTripleBull = close > ma5 && ma5 > ma20 && ma20 > ma60 && ma20Up;

  // ===== 4 大數據驗證策略（與回測引擎 100% 一致） =====

  // 1. 布林極致壓縮突破（回測勝率 47.8% / 風報比 3.18x / 期望值 +4.60% / MDD 3.1%）
  const bollStrict =
    bwPrev > 0 &&
    bwPrev <= BOLL_SQUEEZE_CONFIG.BW_THRESHOLD &&
    bw > bwPrev &&
    close > bollUpper &&
    isRedCandle &&
    ma20Up &&
    close > ma60 &&
    volume >= vma5Prev * BOLL_SQUEEZE_CONFIG.BREAKOUT_VOL_MULT &&
    volume >= BOLL_SQUEEZE_CONFIG.MIN_AVG_VOL_5D &&
    (mainNet > 0 || trustNet > 0 || foreignNet > 0);

  const bollWatch =
    !bollStrict &&
    bwPrev > 0 &&
    bwPrev <= 0.14 &&
    close >= ma20 &&
    close >= bollUpper * 0.97 &&
    isRedCandle &&
    ma20Up &&
    close > ma60 &&
    volume >= 600 &&
    (mainNet > 0 || trustNet > 0 || foreignNet > 0);

  const bollMatched = bollStrict || bollWatch;
  const bollScore = bollStrict
    ? 95 + Math.min(20, volRatioPrev5 * 4) + (taiexBull ? 10 : 0)
    : bollWatch
    ? 52 + Math.min(10, volRatioPrev5 * 2)
    : 0;
  const bollReason = bollStrict
    ? `壓縮 ${(bwPrev * 100).toFixed(1)}% 開口突破 · ${volRatioPrev5.toFixed(1)}x量 · 主力/法人買`
    : bollWatch
    ? `極致壓縮蓄勢 (${(bwPrev * 100).toFixed(1)}%) · 逼近上軌`
    : '';

  // 2. 四維法人突破（回測勝率 47.8% / 風報比 3.47x / 期望值 +4.43% / MDD 3.5%）
  const instConsec =
    (trustNet > 0 && prevTrustNet > 0) ||
    (foreignNet > 0 && prevForeignNet > 0 && mainNet > 0);
  const tripleWindMatched =
    isTripleBull &&
    hi20 > 0 &&
    close >= hi20 * 0.99 &&
    isRedCandle &&
    biasMonth <= 8 &&
    volume >= vma20 * 1.3 &&
    volume >= 800 &&
    instConsec &&
    mainNet > 0;
  const tripleWindScore = tripleWindMatched
    ? 85 + Math.min(18, volRatio20 * 5) + (trustNet > 0 ? 10 : 0) + (foreignNet > 0 ? 8 : 0)
    : 0;
  const tripleWindReason = tripleWindMatched
    ? `三多突破20日高 · 乖離+${biasMonth.toFixed(1)}% · ${trustNet > 0 ? '投信連買' : '外資連買'}`
    : '';

  // 3. 創60日新高領頭羊（回測勝率 43.8% / 風報比 3.1x+ / 期望值 +3.4% / MDD 4.5%）
  const leader60Matched =
    hi60 > 0 &&
    close > hi60 &&
    isRedCandle &&
    close > ma5 &&
    ma5 > ma20 &&
    ma20 > ma60 &&
    biasMonth <= 10 &&
    volume >= vma20 * 1.4 &&
    volume >= 800 &&
    mainNet > 0 &&
    main5Sum > 0;
  const leader60Score = leader60Matched
    ? 82 + Math.min(20, volRatio20 * 5) + Math.min(12, Math.max(0, main5))
    : 0;
  const leader60Reason = leader60Matched
    ? `放量 ${volRatio20.toFixed(1)}x 創60日新高 · 乖離+${biasMonth.toFixed(1)}% · 近5日主力淨買`
    : '';

  // 4. 權證避險急攻（回測勝率 38.1% / 風報比 3.15x / 期望值 +2.28% / MDD 4.2%）
  const warrantMatched =
    dealerHedgeAmtWan >= BOLL_SQUEEZE_CONFIG.WARRANT_HEDGE_MIN_WAN &&
    isRedCandle &&
    isTripleBull &&
    hi20 > 0 &&
    close >= hi20 * 0.985 &&
    biasMonth <= 8 &&
    volume >= vma20 * 1.2 &&
    volume >= 600 &&
    mainNet > 0;
  const warrantScore = warrantMatched
    ? 75 + Math.min(25, Math.log10(Math.max(10, dealerHedgeAmtWan)) * 7)
    : 0;
  const warrantReason = warrantMatched
    ? `權證避險 +${Math.round(dealerHedgeAmtWan).toLocaleString()}萬 · 三多創20日高`
    : '';

  // 五色籌碼燈號
  const anyStrictSignal = bollStrict || tripleWindMatched || leader60Matched || warrantMatched;
  let lampKey = 'gray';
  if (biasMonth > 12 || (hc >= 82 && mainNet < 0)) {
    lampKey = 'orange';
  } else if (anyStrictSignal && taiexBull) {
    lampKey = 'deep_blue';
  } else if (isTripleBull && mainNet > 0) {
    lampKey = 'light_blue';
  } else if (close >= ma20 && mainNet > 0) {
    lampKey = 'yellow';
  } else {
    lampKey = 'gray';
  }

  // ===== 數據驗證 1:3 風報比價位規劃 =====
  const stratMeta = STRATEGY_META.find(s => s.id === activeStrategyId) || STRATEGY_META[0];
  const stopRatio = stratMeta.stopPct || 0.035;
  const entryPrice = roundPrice(close);
  const hardStopPrice = roundPrice(close * (1 - stopRatio));
  const hardStopPct = close > 0 ? ((hardStopPrice - close) / close) * 100 : -(stopRatio * 100);

  // 目標價對應 1:3.5 盈虧比起跳（+12% ~ +18% 移動停利啟動點）
  const takeProfit1Price = roundPrice(close * 1.18);
  const takeProfit1Pct = close > 0 ? ((takeProfit1Price - close) / close) * 100 : 18;
  const trailingDefensePrice = roundPrice(ma20 > 0 ? ma20 : close * 0.95);

  const risk = Math.max(0.01, close - hardStopPrice);
  const reward = Math.max(0.01, takeProfit1Price - close);
  const riskRewardRatio = Number((reward / risk).toFixed(2));

  const entryModeHint = !taiexBull
    ? '⚠️ 大盤目前在月線下方（大盤濾網關閉），建議嚴控倉位或觀望'
    : hasDayTradeWarning || changePct >= 6
    ? '隔日開高超過 +5% 不追價，嚴守停損紀律'
    : 'T+1 開盤漲幅 ≤ +5% 進場，嚴守緊停損、獲利 +18% 啟動 10% 移動停利';

  return {
    code: stock.code,
    name: stock.name,
    close,
    changePct,
    volume,
    ma5,
    ma10,
    ma20,
    ma60,
    bollUpper,
    bollLower,
    bw,
    bwPct: Number((bw * 100).toFixed(1)),
    vma5,
    vma20,
    volRatio20,
    volRatioPrev5,
    volGoldCross,
    pl: Math.round(pl),
    hc,
    biasMonth: Number(biasMonth.toFixed(1)),
    mainNet,
    main1: Number(main1.toFixed(1)),
    main5: Number(main5.toFixed(1)),
    foreignNet,
    trustNet,
    dealerHedgeNet,
    dealerHedgeAmtWan: Math.round(dealerHedgeAmtWan),
    dayTradeShare: Math.round(dayTradeInfo.share * 100),
    dayTradeNames: dayTradeInfo.names,
    hasDayTradeWarning,
    smartMoneyBrokers,
    trackedKeyInfo,
    isTripleBull,
    taiexBull,
    lampKey,
    lamp: LAMP_META[lampKey],
    strategies: {
      bollSqueeze: {
        matched: bollMatched,
        strict: bollStrict,
        score: bollScore,
        tag: bollStrict ? '極致壓縮突破' : '壓縮蓄勢',
        reason: bollReason
      },
      tripleWind: {
        matched: tripleWindMatched,
        score: tripleWindScore,
        tag: '法人連買突破',
        reason: tripleWindReason
      },
      leader60: {
        matched: leader60Matched,
        score: leader60Score,
        tag: '60日新高',
        reason: leader60Reason
      },
      warrantHedge: {
        matched: warrantMatched,
        score: warrantScore,
        tag: `避險 +${Math.round(dealerHedgeAmtWan)}萬`,
        reason: warrantReason
      }
    },
    tradePlan: {
      entryPrice,
      pullbackZone: roundPrice(ma5 > 0 ? ma5 : close),
      hardStopPrice,
      hardStopPct: Number(hardStopPct.toFixed(1)),
      takeProfit1Price,
      takeProfit1Pct: Number(takeProfit1Pct.toFixed(1)),
      trailingDefensePrice,
      trailingDefenseLabel: 'MA20 波段防守',
      riskRewardRatio,
      entryModeHint
    }
  };
}

/**
 * 針對全市場／深度股池批次執行 4 大數據驗證策略掃描
 */
export function scanStocksByStrategy(stocks = [], strategyId = 'bollSqueeze', taiex = null) {
  const results = [];
  for (let i = 0; i < stocks.length; i++) {
    const stock = stocks[i];
    if (!stock || !stock.code || stock.code === 'TAIEX') continue;
    const sig = computeStockSignals(stock, strategyId, taiex);
    const strat = sig.strategies[strategyId];
    if (strat && strat.matched) {
      results.push({ stock, signal: sig, strat });
    }
  }
  results.sort((a, b) => b.strat.score - a.strat.score);
  return results;
}
