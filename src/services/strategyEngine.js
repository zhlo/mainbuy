import {
  detectSmartMoneyKeyBrokers,
  isStockKeyBroker,
  KEY_BROKER_TRACKING_MAP,
  classifyBrokerAttributes
} from '../data/mockStocks';

/**
 * 策略二：台股「布林通道壓縮突破 v2.0」可調整參數
 */
export const BOLL_SQUEEZE_CONFIG = {
  BB_PERIOD: 20,
  BB_STD: 2.0,
  SQUEEZE_DAYS: 10,
  SQUEEZE_MIN_RATIO: 0.7,
  BW_THRESHOLD: 0.15,
  BW_MAX_RELATIVE_CAP: 0.22,
  BW_LOOKBACK: 60,
  BW_LOW_PERCENTILE: 0.15,

  MIN_AVG_VOL_5D: 1000,
  BREAKOUT_VOL_MULT: 2.0,
  EXHAUSTION_VOL_MULT: 3.0,
  MAX_UPPER_SHADOW_RATIO: 0.4,
  MIN_BODY_RATIO: 0.45,
  MAX_BIAS_MA20_PCT: 0.12,
  SUSTAIN_VOL_MIN_MULT: 1.5,
  SUSTAIN_VOL_MAX_MULT: 2.5,

  MAX_ENTRY_GAP_PCT: 0.06,
  LARGE_CAP_SHARES_LOTS: 500000,
  TRUST_HOLDING_MAX_PCT: 15.0,
  DAYTRADE_BROKER_MAX_SHARE: 0.45,
  WARRANT_HEDGE_BONUS_WAN: 500,

  HARD_STOP_LOSS_PCT: -0.05,
  MAX_HARD_STOP_CAP_PCT: -0.07,
  BREAKEVEN_ACTIVATE_PCT: 0.08,
  TRAILING_ACTIVATE_PCT: 0.12,
  TRAILING_DRAWDOWN_PCT: 0.045,
  TIME_STOP_DAYS: 7,

  FEE_RATE: 0.001425,
  FEE_DISCOUNT: 0.6,
  SELL_TAX_RATE: 0.003,
  SLIPPAGE_PCT: 0.002
};

export const STRATEGY_META = [
  {
    id: 'tripleWind',
    name: '四維順風',
    shortName: '四維順風',
    horizon: '短線 3~10日 / 短波段 1~4週',
    summary: '三多排列 × 量能金叉 × 真實籌碼深淺藍燈 × HC 不追高'
  },
  {
    id: 'bollSqueeze',
    name: '布林壓縮突破',
    shortName: '布林壓縮',
    horizon: '短線 3~15日',
    summary: '極致壓縮 ≥70% × 2倍量實體紅K突破上軌 × A/B 籌碼排雷'
  },
  {
    id: 'warrantHedge',
    name: '權證避險急攻',
    shortName: '權證急攻',
    horizon: '極短線 1~5日',
    summary: '官方自營商權證避險大買 ≥500萬 × 主力買超 × 站穩5日線'
  },
  {
    id: 'keyBrokerDip',
    name: '關鍵分點低接',
    shortName: '關鍵分點',
    horizon: '短波段 5~15日',
    summary: '低位階回測均線 × 60日低買高賣神準分點／追蹤分點承接'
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
    action: '核心買進／加碼區（嚴守停損上限 -7%）'
  },
  light_blue: {
    key: 'light_blue',
    label: '籌碼換手',
    badge: '淺藍燈',
    dotColor: '#38BDF8',
    bgColor: 'rgba(56, 189, 248, 0.14)',
    textColor: '#7DD3FC',
    borderColor: 'rgba(56, 189, 248, 0.36)',
    action: '起漲前哨，帶量站穩可試單 40%'
  },
  yellow: {
    key: 'yellow',
    label: '籌碼轉向',
    badge: '黃燈',
    dotColor: '#F59E0B',
    bgColor: 'rgba(245, 158, 11, 0.14)',
    textColor: '#FBBF24',
    borderColor: 'rgba(245, 158, 11, 0.36)',
    action: '低檔出現買盤回補，列入觀察等量能點火'
  },
  orange: {
    key: 'orange',
    label: '高檔降溫',
    badge: '橘燈',
    dotColor: '#F97316',
    bgColor: 'rgba(249, 115, 22, 0.16)',
    textColor: '#FB923C',
    borderColor: 'rgba(249, 115, 22, 0.42)',
    action: '過熱或籌碼轉弱，禁止追高並啟動分批停利'
  },
  gray: {
    key: 'gray',
    label: '弱勢觀望',
    badge: '灰燈',
    dotColor: '#6B7280',
    bgColor: 'rgba(107, 114, 128, 0.16)',
    textColor: '#9CA3AF',
    borderColor: 'rgba(107, 114, 128, 0.34)',
    action: '均線下彎或主力偏賣，空手觀望不接刀'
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
  const period = Math.min(BOLL_SQUEEZE_CONFIG.BB_PERIOD, idx + 1);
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
  return {
    share: dayTradeBuy / totalBuy,
    names
  };
}

function getTrackedKeyBrokerActivity(stock) {
  const trackedNames = KEY_BROKER_TRACKING_MAP[stock?.code];
  if (!trackedNames || trackedNames.length === 0) {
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

  return {
    hasTracked: true,
    buyingToday,
    sellingToday
  };
}

/**
 * 計算單一股票的所有真實技術指標、籌碼五色燈號、HC 冷熱值、4 大策略評分與停損停利價位
 */
export function computeStockSignals(stock) {
  const kline = Array.isArray(stock?.kline) ? stock.kline : [];
  const n = kline.length;
  const lastIdx = n - 1;
  const last = lastIdx >= 0 ? kline[lastIdx] : null;
  const prev = lastIdx >= 1 ? kline[lastIdx - 1] : null;

  const close = Number(last?.close ?? stock?.price ?? 0);
  const open = Number(last?.open ?? close);
  const high = Number(last?.high ?? close);
  const low = Number(last?.low ?? close);
  const volume = Number(last?.volume ?? stock?.volume ?? 0);
  const changePct = Number(last?.changePct ?? stock?.changePct ?? 0);

  // 均線（若 market-stocks 缺 ma10 / ma60 則即時由 kline 計算）
  const ma5 = Number(last?.ma5) || (lastIdx >= 0 ? calcSma(kline, lastIdx, 5) : close);
  const ma5Prev = lastIdx >= 1 ? Number(kline[lastIdx - 1]?.ma5) || calcSma(kline, lastIdx - 1, 5) : ma5;
  const ma10 = Number(last?.ma10) || (lastIdx >= 0 ? calcSma(kline, lastIdx, 10) : close);
  const ma20 = Number(last?.ma20) || (lastIdx >= 0 ? calcSma(kline, lastIdx, 20) : close);
  const ma20Prev5 =
    lastIdx >= 5
      ? Number(kline[lastIdx - 5]?.ma20) || calcSma(kline, lastIdx - 5, 20)
      : lastIdx >= 1
      ? Number(kline[0]?.ma20) || calcSma(kline, 0, Math.min(20, n))
      : ma20;
  const ma60 = Number(last?.ma60) || (n >= 40 ? calcSma(kline, lastIdx, Math.min(60, n)) : ma20);
  const ma60Prev5 =
    n >= 45 ? Number(kline[lastIdx - 5]?.ma60) || calcSma(kline, lastIdx - 5, Math.min(60, lastIdx - 4)) : ma60;

  const bollUpper =
    Number(last?.bollUpper) ||
    (ma20 > 0 ? ma20 + BOLL_SQUEEZE_CONFIG.BB_STD * calcStd(kline, lastIdx, Math.min(20, n), ma20) : close * 1.05);
  const bollLower =
    Number(last?.bollLower) ||
    (ma20 > 0 ? Math.max(0, ma20 - BOLL_SQUEEZE_CONFIG.BB_STD * calcStd(kline, lastIdx, Math.min(20, n), ma20)) : close * 0.95);

  const bw = ma20 > 0 ? (bollUpper - bollLower) / ma20 : Number(stock?.bandWidth || 0) / 100;
  const bwPrev = lastIdx >= 1 ? calcBandwidthAt(kline, lastIdx - 1) : bw;

  // 量能均線
  const vma5 = lastIdx >= 0 ? calcSma(kline, lastIdx, 5, 'volume') : volume;
  const vma5Prev = lastIdx >= 1 ? calcSma(kline, lastIdx - 1, 5, 'volume') : vma5;
  const vma20 = lastIdx >= 0 ? calcSma(kline, lastIdx, Math.min(20, n), 'volume') : volume;
  const volRatio20 = vma20 > 0 ? volume / vma20 : 1;
  const volRatioPrev5 = vma5Prev > 0 ? volume / vma5Prev : 1;
  const volGoldCross = vma5 > vma20 && vma20 > 0;

  // 60 日價格位階 PL (0~100)
  const lookbackStart = Math.max(0, n - 60);
  let high60 = close;
  let low60 = close;
  for (let i = lookbackStart; i < n; i++) {
    const h = Number(kline[i]?.high ?? kline[i]?.close ?? close);
    const l = Number(kline[i]?.low ?? kline[i]?.close ?? close);
    if (h > high60) high60 = h;
    if (l > 0 && l < low60) low60 = l;
  }
  const pl = high60 > low60 ? clamp(((close - low60) / (high60 - low60)) * 100, 0, 100) : 50;

  // 布林位階 (0~12) & 月線乖離 & KD K 值 → HC 冷熱指標 (0~100)
  const biasMonth = ma20 > 0 ? ((close - ma20) / ma20) * 100 : Number(stock?.biasMonth || 0);
  const bandPos =
    Number.isFinite(Number(stock?.bandPos))
      ? Number(stock.bandPos)
      : bollUpper > bollLower
      ? clamp(((close - bollLower) / (bollUpper - bollLower)) * 12, 0, 12)
      : 6;
  const kdK = Number.isFinite(Number(last?.k)) ? Number(last.k) : clamp(pl, 15, 85);
  const biasScore = clamp(((biasMonth + 10) / 25) * 100, 0, 100);
  const bandScore = clamp((bandPos / 12) * 100, 0, 100);
  const hc = Math.round(clamp(0.4 * biasScore + 0.35 * bandScore + 0.25 * kdK, 0, 100));

  // 真實籌碼欄位
  const mainNet = Number(last?.mainNet ?? 0);
  const prevMainNet = Number(prev?.mainNet ?? 0);
  const foreignNet = Number(last?.foreignNet ?? 0);
  const trustNet = Number(last?.trustNet ?? 0);
  const main1 = Number(stock?.main1 ?? (volume > 0 ? (mainNet / volume) * 100 : 0));
  const main5 = Number(stock?.main5 ?? 0);
  const foreignConsec = Number(stock?.foreignConsec ?? 0);
  const trustConsec = Number(stock?.trustConsec ?? 0);
  const trustHoldPct = Number(stock?.trustHoldPct ?? 0);
  const dealerHedgeNet = Number(last?.dealerHedgeNet ?? stock?.dealerHedgeNet ?? 0);
  const dealerHedgeAmtWan = Number(
    last?.dealerHedgeAmtWan ??
      stock?.dealerHedgeAmtWan ??
      (dealerHedgeNet !== 0 && close > 0 ? Math.round((dealerHedgeNet * close) / 10) : 0)
  );
  const monthSlope = Number.isFinite(Number(stock?.monthSlope))
    ? Number(stock.monthSlope)
    : ma20Prev5 > 0
    ? ((ma20 - ma20Prev5) / ma20Prev5) * 100
    : 0;
  const upperSlope = Number(stock?.upperSlope ?? (bw > bwPrev ? 0.5 : -0.2));

  // K 棒結構
  const barRange = Math.max(0.01, high - low);
  const bodyRatio = close > open ? (close - open) / barRange : 0;
  const upperShadowRatio = (high - Math.max(open, close)) / barRange;
  const isRedCandle = close > open;
  const isExhaustionShadow =
    volRatioPrev5 >= BOLL_SQUEEZE_CONFIG.EXHAUSTION_VOL_MULT &&
    upperShadowRatio > BOLL_SQUEEZE_CONFIG.MAX_UPPER_SHADOW_RATIO;

  // 隔日沖佔比 & 關鍵分點
  const dayTradeInfo = getDayTradeBrokerShare(stock);
  const hasDayTradeWarning = dayTradeInfo.share >= BOLL_SQUEEZE_CONFIG.DAYTRADE_BROKER_MAX_SHARE;
  const smartMoneyRaw = stock?.hasRealBrokerReport ? detectSmartMoneyKeyBrokers(stock) : null;
  const smartMoneyList = Array.isArray(smartMoneyRaw?.topList)
    ? smartMoneyRaw.topList
    : Array.isArray(smartMoneyRaw)
    ? smartMoneyRaw
    : [];
  const report5 = stock?.realBrokerReports?.['5'] || stock?.realBrokerReports?.['1'];
  const report5Map = new Map();
  if (report5) {
    (Array.isArray(report5.buyers) ? report5.buyers : []).forEach(b => {
      report5Map.set(b.name, Number(b.net ?? (Number(b.buy || 0) - Number(b.sell || 0))));
    });
    (Array.isArray(report5.sellers) ? report5.sellers : []).forEach(b => {
      report5Map.set(b.name, Number(b.net ?? (Number(b.buy || 0) - Number(b.sell || 0))));
    });
  }
  const smartMoneyBrokers = smartMoneyList.map(sb => {
    const net5 = report5Map.has(sb.name) ? report5Map.get(sb.name) : 0;
    return {
      ...sb,
      recent5Net: net5
    };
  });
  const smartMoneyBuying = smartMoneyBrokers.filter(
    b => Number(b.recent5Net || 0) > 0 || b.pattern === 'dipBuy'
  );
  const trackedKeyInfo = getTrackedKeyBrokerActivity(stock);
  const hasKeyBrokerSupport =
    smartMoneyBuying.length > 0 || trackedKeyInfo.buyingToday.length > 0;

  // 三多排列檢查
  const isShortMidBull = close > ma5 && ma5 >= ma20 && close > ma20;
  const isTripleBull = close > ma5 && ma5 > ma20 && ma20 >= ma60 && ma5 >= ma5Prev && ma60 >= ma60Prev5 && monthSlope >= 0;
  const isDay1Buy = mainNet > 0 && prevMainNet <= 0;
  const isDay1Sell = mainNet < 0 && prevMainNet >= 0;

  // 🔵 真實五色籌碼燈號（不強制投信買超！）
  const resonanceReasons = [];
  if (main1 >= 5 && main5 >= 3) resonanceReasons.push('主力集中鎖碼');
  if (foreignNet > 0) resonanceReasons.push('外資買超');
  if (trustNet > 0) resonanceReasons.push('投信買超');
  if (dealerHedgeAmtWan >= BOLL_SQUEEZE_CONFIG.WARRANT_HEDGE_BONUS_WAN) {
    resonanceReasons.push(`權證避險+${Math.round(dealerHedgeAmtWan)}萬`);
  }
  if (hasKeyBrokerSupport) resonanceReasons.push('關鍵分點買進');

  let lampKey = 'gray';
  if (
    (hc >= 80 && (isDay1Sell || foreignNet < -300 || trustNet < -100)) ||
    (pl >= 78 && !volGoldCross && mainNet < 0) ||
    (isExhaustionShadow && pl >= 65)
  ) {
    lampKey = 'orange';
  } else if (
    isShortMidBull &&
    volGoldCross &&
    mainNet > 0 &&
    resonanceReasons.length >= 2 &&
    !(hasDayTradeWarning && changePct >= 8)
  ) {
    lampKey = 'deep_blue';
  } else if (close >= ma20 && (main5 > 0 || mainNet > 0) && (volGoldCross || volRatio20 >= 1.15)) {
    lampKey = 'light_blue';
  } else if (pl <= 48 && (isDay1Buy || hasKeyBrokerSupport || (mainNet > 0 && changePct > 0))) {
    lampKey = 'yellow';
  } else {
    lampKey = 'gray';
  }

  // ===== 策略 1：四維順風（短線 3~10日 / 短波段 1~4週） =====
  const revYoY = Number(stock?.revYoY);
  const maintRatio = Number(stock?.maintRatio);
  const fundSafe =
    (!Number.isFinite(revYoY) || revYoY >= -20) &&
    (!Number.isFinite(maintRatio) || maintRatio === 0 || maintRatio >= 130);

  const twShortMatch =
    (lampKey === 'deep_blue' || lampKey === 'light_blue') &&
    pl <= 72 &&
    bw <= 0.22 &&
    monthSlope >= 0 &&
    volGoldCross &&
    volume >= 500 &&
    mainNet > 0 &&
    hc < 75;

  const twSwingMatch =
    lampKey === 'deep_blue' &&
    isTripleBull &&
    volGoldCross &&
    volume >= 800 &&
    mainNet > 0 &&
    main5 >= 2 &&
    hc >= 30 &&
    hc < 75 &&
    fundSafe;

  const tripleWindMatched = twShortMatch || twSwingMatch;
  const tripleWindScore = tripleWindMatched
    ? (lampKey === 'deep_blue' ? 50 : 30) +
      (isTripleBull ? 18 : 8) +
      Math.min(18, Math.max(0, main5 * 1.2)) +
      (dealerHedgeAmtWan >= 500 ? 12 : 0) +
      (hasKeyBrokerSupport ? 10 : 0) +
      (hc < 65 ? 8 : 0)
    : 0;

  const tripleWindReason = [
    lampKey === 'deep_blue' ? '深藍燈共振' : '淺藍換手',
    isTripleBull ? '三多排列' : '站穩月線',
    volGoldCross ? `量金叉 ${volRatio20.toFixed(1)}x` : null,
    resonanceReasons[0] || null
  ]
    .filter(Boolean)
    .slice(0, 3)
    .join(' · ');

  // ===== 策略 2：布林通道壓縮突破 v2.0 =====
  const bwHistory60 = [];
  const bwStart60 = Math.max(0, lastIdx - BOLL_SQUEEZE_CONFIG.BW_LOOKBACK);
  for (let i = bwStart60; i < lastIdx; i++) {
    const val = calcBandwidthAt(kline, i);
    if (val > 0) bwHistory60.push(val);
  }
  const sortedBw60 = [...bwHistory60].sort((a, b) => a - b);
  const bwP15 =
    sortedBw60.length >= 10
      ? sortedBw60[Math.floor(sortedBw60.length * BOLL_SQUEEZE_CONFIG.BW_LOW_PERCENTILE)]
      : BOLL_SQUEEZE_CONFIG.BW_THRESHOLD;

  const isSqueezedVal = val =>
    val > 0 &&
    (val <= BOLL_SQUEEZE_CONFIG.BW_THRESHOLD ||
      (val <= bwP15 && val <= BOLL_SQUEEZE_CONFIG.BW_MAX_RELATIVE_CAP));

  const squeezeWindow = Math.min(BOLL_SQUEEZE_CONFIG.SQUEEZE_DAYS, Math.max(1, lastIdx));
  let squeezedCount = 0;
  for (let i = lastIdx - squeezeWindow; i < lastIdx; i++) {
    if (i >= 0 && isSqueezedVal(calcBandwidthAt(kline, i))) {
      squeezedCount++;
    }
  }
  const squeezeRatio = squeezeWindow > 0 ? squeezedCount / squeezeWindow : 0;
  const isSqueezedBefore =
    isSqueezedVal(bwPrev) && squeezeRatio >= BOLL_SQUEEZE_CONFIG.SQUEEZE_MIN_RATIO;

  const bollMidFlatOrUp = ma20 >= ma20Prev5 * 0.995;
  const bollOpening = bw > bwPrev && upperSlope > 0;
  const bollPriceBreak = close > bollUpper && isRedCandle;
  const bollBodyOk = bodyRatio >= BOLL_SQUEEZE_CONFIG.MIN_BODY_RATIO;
  const bollBiasOk = biasMonth <= BOLL_SQUEEZE_CONFIG.MAX_BIAS_MA20_PCT * 100;
  const bollVolOk =
    vma5Prev >= BOLL_SQUEEZE_CONFIG.MIN_AVG_VOL_5D &&
    volRatioPrev5 >= BOLL_SQUEEZE_CONFIG.BREAKOUT_VOL_MULT;

  // 籌碼分級 A / B / C（不強制要求投信）
  const isCGrade =
    trustConsec <= -3 ||
    foreignConsec <= -3 ||
    (hasDayTradeWarning && changePct >= 8);
  const isLargeCap = Number(stock?.capitalShares || 0) >= BOLL_SQUEEZE_CONFIG.LARGE_CAP_SHARES_LOTS;
  const trustEngine =
    (trustConsec >= 2 || (volume > 0 && trustNet / volume >= 0.05)) &&
    (trustHoldPct === 0 || trustHoldPct <= BOLL_SQUEEZE_CONFIG.TRUST_HOLDING_MAX_PCT);
  const foreignEngine = isLargeCap && foreignConsec >= 2;
  const warrantEngine = dealerHedgeAmtWan >= BOLL_SQUEEZE_CONFIG.WARRANT_HEDGE_BONUS_WAN;

  let bollGrade = 'C';
  if (!isCGrade) {
    if (main1 > 0 && main5 >= 0 && (trustEngine || foreignEngine || warrantEngine || hasKeyBrokerSupport)) {
      bollGrade = 'A';
    } else if (main1 > 0 || (mainNet > 0 && foreignConsec > -3 && trustConsec > -3)) {
      bollGrade = 'B';
    }
  }

  const bollStrictBreakout =
    isSqueezedBefore &&
    bollMidFlatOrUp &&
    bollOpening &&
    bollPriceBreak &&
    bollBodyOk &&
    bollBiasOk &&
    bollVolOk &&
    !isExhaustionShadow &&
    (bollGrade === 'A' || bollGrade === 'B');

  // 次級「蓄勢待發」：已完成壓縮 >= 70% 且站上中軌、今日放量 >= 1.3x 逼近上軌，讓空頭盤或整理盤也有實戰觀察池
  const bollPreBreakout =
    !bollStrictBreakout &&
    isSqueezedBefore &&
    bollMidFlatOrUp &&
    close >= ma20 &&
    close >= bollUpper * 0.97 &&
    isRedCandle &&
    vma5Prev >= 800 &&
    volRatioPrev5 >= 1.3 &&
    !isExhaustionShadow &&
    (bollGrade === 'A' || bollGrade === 'B');

  const bollMatched = bollStrictBreakout || bollPreBreakout;
  const bollScore = bollStrictBreakout
    ? (bollGrade === 'A' ? 95 : 78) + Math.min(20, volRatioPrev5 * 4) + (warrantEngine ? 8 : 0)
    : bollPreBreakout
    ? (bollGrade === 'A' ? 56 : 42) + Math.min(12, volRatioPrev5 * 3)
    : 0;

  const bollReason = bollStrictBreakout
    ? `${bollGrade}級突破 · 帶寬 ${(bw * 100).toFixed(1)}% · ${volRatioPrev5.toFixed(1)}x量`
    : bollPreBreakout
    ? `壓縮蓄勢(${bollGrade}級) · 帶寬 ${(bw * 100).toFixed(1)}% · 逼近上軌`
    : '';

  // ===== 策略 3：⚡ 權證避險急攻（極短線 1~5日） =====
  const warrantMatched =
    dealerHedgeAmtWan >= BOLL_SQUEEZE_CONFIG.WARRANT_HEDGE_BONUS_WAN &&
    mainNet > 0 &&
    close >= ma5 &&
    hc < 78 &&
    volume >= 500;
  const warrantScore = warrantMatched
    ? Math.min(80, Math.log10(Math.max(10, dealerHedgeAmtWan)) * 22) +
      (lampKey === 'deep_blue' ? 20 : 8) +
      (volGoldCross ? 10 : 0)
    : 0;
  const warrantReason = warrantMatched
    ? `權證避險 +${Math.round(dealerHedgeAmtWan).toLocaleString()}萬 · 主力買超 ${main1.toFixed(1)}%`
    : '';

  // ===== 策略 4：🎯 關鍵分點低接（短波段 5~15日） =====
  const nearSupport =
    pl <= 52 ||
    (ma20 > 0 && Math.abs((close - ma20) / ma20) <= 0.035) ||
    (ma60 > 0 && Math.abs((close - ma60) / ma60) <= 0.04);
  const keyBrokerDipMatched =
    hasKeyBrokerSupport &&
    nearSupport &&
    hc < 68 &&
    volume >= 300 &&
    (mainNet > 0 || smartMoneyBuying.length > 0 || trackedKeyInfo.buyingToday.length > 0);

  const keyBrokerDipScore = keyBrokerDipMatched
    ? smartMoneyBuying.length * 22 +
      trackedKeyInfo.buyingToday.length * 28 +
      (pl <= 40 ? 22 : 12) +
      (mainNet > 0 ? 15 : 0)
    : 0;

  const topKeyName =
    trackedKeyInfo.buyingToday[0]?.name || smartMoneyBuying[0]?.name || '關鍵分點';
  const keyBrokerDipReason = keyBrokerDipMatched
    ? `${topKeyName}進場 · 位階 PL ${Math.round(pl)} · 低檔承接`
    : '';

  // ===== 統一停損／停利試算（嚴格鎖死停損上限 -7%） =====
  const entryPrice = roundPrice(close);
  const capStop7 = close * (1 + BOLL_SQUEEZE_CONFIG.MAX_HARD_STOP_CAP_PCT); // -7%
  const defaultStop5 = close * (1 + BOLL_SQUEEZE_CONFIG.HARD_STOP_LOSS_PCT); // -5%
  // 優先守突破紅K低點 Low[T] 或 MA20，但絕不低於 -7%（若 Low[T] 離現價 < 2% 則退至 -5% 避免雜訊掃出）
  const structuralFloor = low > 0 && low < close * 0.982 ? low : defaultStop5;
  const rawHardStop = Math.max(capStop7, Math.min(defaultStop5, structuralFloor));
  const hardStopPrice = roundPrice(rawHardStop);
  const hardStopPct = close > 0 ? ((hardStopPrice - close) / close) * 100 : -5;

  const takeProfit1Price = roundPrice(close * 1.1);
  const takeProfit1Pct = close > 0 ? ((takeProfit1Price - close) / close) * 100 : 10;

  const trailingBase = ma10 > 0 && ma10 < close ? ma10 : ma20 > 0 ? ma20 : close * 0.96;
  const trailingDefensePrice = roundPrice(trailingBase);
  const trailingDefenseLabel = ma10 > 0 && ma10 < close ? 'MA10 短線防守' : 'MA20 波段防守';

  const risk = Math.max(0.01, close - hardStopPrice);
  const reward = Math.max(0.01, takeProfit1Price - close);
  const riskRewardRatio = Number((reward / risk).toFixed(2));

  // 建議進場模式（給布林壓縮與一般短線參考）
  const entryModeHint =
    hasDayTradeWarning || changePct >= 6
      ? '模式 B：等量縮回測 MA5 / 上軌不破再進場'
      : '模式 A：隔日開盤漲幅 ≤ +6% 站穩確認進場';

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
    smartMoneyBuying,
    trackedKeyInfo,
    hasKeyBrokerSupport,
    isTripleBull,
    isShortMidBull,
    isExhaustionShadow,
    lampKey,
    lamp: LAMP_META[lampKey],
    resonanceReasons,
    strategies: {
      tripleWind: {
        matched: tripleWindMatched,
        score: tripleWindScore,
        tag: twSwingMatch ? '短波段主升' : '短線起漲',
        reason: tripleWindReason
      },
      bollSqueeze: {
        matched: bollMatched,
        strict: bollStrictBreakout,
        grade: bollGrade,
        score: bollScore,
        tag: bollStrictBreakout ? `${bollGrade} 級突破` : `蓄勢 ${bollGrade} 級`,
        reason: bollReason,
        squeezeRatioPct: Math.round(squeezeRatio * 100)
      },
      warrantHedge: {
        matched: warrantMatched,
        score: warrantScore,
        tag: `避險 +${Math.round(dealerHedgeAmtWan)}萬`,
        reason: warrantReason
      },
      keyBrokerDip: {
        matched: keyBrokerDipMatched,
        score: keyBrokerDipScore,
        tag: `PL ${Math.round(pl)}`,
        reason: keyBrokerDipReason
      }
    },
    tradePlan: {
      entryPrice,
      pullbackZone: roundPrice(Math.max(ma5, ma20)),
      hardStopPrice,
      hardStopPct: Number(hardStopPct.toFixed(1)),
      takeProfit1Price,
      takeProfit1Pct: Number(takeProfit1Pct.toFixed(1)),
      trailingDefensePrice,
      trailingDefenseLabel,
      riskRewardRatio,
      entryModeHint
    }
  };
}

/**
 * 針對全市場／深度股池批次執行 4 大策略掃描
 */
export function scanStocksByStrategy(stocks = [], strategyId = 'tripleWind') {
  const results = [];
  for (let i = 0; i < stocks.length; i++) {
    const stock = stocks[i];
    if (!stock || !stock.code || stock.code === 'TAIEX') continue;
    const sig = computeStockSignals(stock);
    const strat = sig.strategies[strategyId];
    if (strat && strat.matched) {
      results.push({ stock, signal: sig, strat });
    }
  }
  results.sort((a, b) => b.strat.score - a.strat.score);
  return results;
}
