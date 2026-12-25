export const JOURNAL_STORAGE_KEY = 'mainbuy_v2_trade_journal';

export const JOURNAL_STRATEGIES = [
  '布林極致壓縮',
  '四維法人突破',
  '創高領頭羊',
  '權證避險急攻',
  '計畫外交易'
];

export const JOURNAL_ENTRY_REASONS = [
  '🔵深藍燈共振',
  '📦布林壓縮2倍量',
  '⚡權證避險大買',
  '🎯關鍵分點回補',
  '🔄回測均線不破',
  '⚠️盤中追高',
  '⚠️看新聞/感覺買'
];

export const JOURNAL_EXIT_REASONS = [
  '✅移動停利(MA5/MA10)',
  '✅橘燈/過熱分批停利',
  '🛡️觸及硬停損(-5%~-7%)',
  '🛡️跌破中軌/低點停損',
  '⏱️時間停損換股',
  '❌沒守停損凹單',
  '❌抱不住提早賣飛'
];

// 台股估算交易成本：雙邊手續費 (0.1425% × 6折 × 2) + 證交稅 0.3% ≈ 0.47%
const TW_ROUNDTRIP_COST_PCT = 0.47;

export function getTodayDateStr() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}/${m}/${day}`;
}

export function calcNetReturnPct(entryPrice, exitPrice, includeCost = true) {
  const entry = Number(entryPrice);
  const exit = Number(exitPrice);
  if (!Number.isFinite(entry) || entry <= 0 || !Number.isFinite(exit) || exit <= 0) {
    return null;
  }
  const grossPct = ((exit - entry) / entry) * 100;
  const netPct = includeCost ? grossPct - TW_ROUNDTRIP_COST_PCT : grossPct;
  return Number(netPct.toFixed(2));
}

export function calcNetProfitNtd(entryPrice, exitPrice, lots = 0) {
  const entry = Number(entryPrice);
  const exit = Number(exitPrice);
  const qtyLots = Number(lots);
  if (!entry || !exit || !qtyLots || qtyLots <= 0) return null;
  const buyVal = entry * qtyLots * 1000;
  const sellVal = exit * qtyLots * 1000;
  const buyFee = Math.round(buyVal * 0.001425 * 0.6);
  const sellFee = Math.round(sellVal * 0.001425 * 0.6);
  const sellTax = Math.round(sellVal * 0.003);
  return Math.round(sellVal - buyVal - buyFee - sellFee - sellTax);
}

export function loadTradesFromStorage() {
  try {
    const raw = localStorage.getItem(JOURNAL_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveTradesToStorage(trades) {
  try {
    localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(trades));
  } catch {
    // ignore storage quota errors
  }
}

/**
 * 計算交易紀錄頂部「4 格自動復盤儀表板」統計數據
 */
export function computeJournalReviewStats(trades = []) {
  const closed = trades.filter(t => t.status === 'closed' && Number.isFinite(Number(t.returnPct)));
  const open = trades.filter(t => t.status === 'open');

  const wins = closed.filter(t => Number(t.returnPct) > 0);
  const losses = closed.filter(t => Number(t.returnPct) <= 0);

  const winRate = closed.length > 0 ? Number(((wins.length / closed.length) * 100).toFixed(1)) : 0;
  const avgWinPct =
    wins.length > 0
      ? Number((wins.reduce((acc, t) => acc + Number(t.returnPct), 0) / wins.length).toFixed(2))
      : 0;
  const avgLossPct =
    losses.length > 0
      ? Number((losses.reduce((acc, t) => acc + Number(t.returnPct), 0) / losses.length).toFixed(2))
      : 0;

  const rewardRiskRatio =
    avgLossPct < 0 ? Number((avgWinPct / Math.abs(avgLossPct)).toFixed(2)) : avgWinPct > 0 ? 9.9 : 0;

  // 各策略表現排行
  const byStrategy = {};
  closed.forEach(t => {
    const key = t.strategy || '計畫外交易';
    if (!byStrategy[key]) byStrategy[key] = { name: key, count: 0, sumPct: 0, wins: 0 };
    byStrategy[key].count++;
    byStrategy[key].sumPct += Number(t.returnPct);
    if (Number(t.returnPct) > 0) byStrategy[key].wins++;
  });
  const strategyRank = Object.values(byStrategy)
    .map(s => ({
      ...s,
      avgPct: Number((s.sumPct / s.count).toFixed(2)),
      winRate: Math.round((s.wins / s.count) * 100)
    }))
    .sort((a, b) => b.avgPct - a.avgPct);

  const bestStrategy = strategyRank[0] || null;

  // 最大虧損元兇（統計虧損單最常出現的進場原因與出場原因）
  const lossReasons = {};
  let totalAbsLoss = 0;
  losses.forEach(t => {
    const absLoss = Math.abs(Number(t.returnPct));
    totalAbsLoss += absLoss;
    const reasons = [
      ...(Array.isArray(t.entryReasons) ? t.entryReasons : []),
      t.exitReason
    ].filter(Boolean);
    reasons.forEach(r => {
      if (!lossReasons[r]) lossReasons[r] = { reason: r, count: 0, absLossSum: 0 };
      lossReasons[r].count++;
      lossReasons[r].absLossSum += absLoss;
    });
  });

  const sortedCulprits = Object.values(lossReasons).sort((a, b) => b.absLossSum - a.absLossSum);
  const topLossCulprit = sortedCulprits[0]
    ? {
        reason: sortedCulprits[0].reason,
        count: sortedCulprits[0].count,
        sharePct: totalAbsLoss > 0 ? Math.min(100, Math.round((sortedCulprits[0].absLossSum / totalAbsLoss) * 100)) : 0
      }
    : null;

  return {
    totalCount: trades.length,
    closedCount: closed.length,
    openCount: open.length,
    winCount: wins.length,
    lossCount: losses.length,
    winRate,
    avgWinPct,
    avgLossPct,
    rewardRiskRatio,
    bestStrategy,
    topLossCulprit,
    strategyRank
  };
}

export function exportTradesToCsv(trades = []) {
  const header = [
    '代號',
    '股名',
    '狀態',
    '進場日',
    '出場日',
    '策略',
    '進場原因',
    '進場價',
    '出場價',
    '張數',
    '報酬率(%)',
    '出場原因',
    '一句話復盤'
  ];
  const rows = trades.map(t => [
    t.code || '',
    t.name || '',
    t.status === 'open' ? '持倉中' : '已結案',
    t.entryDate || '',
    t.exitDate || '',
    t.strategy || '',
    (t.entryReasons || []).join(' / '),
    t.entryPrice ?? '',
    t.exitPrice ?? '',
    t.lots ?? '',
    t.returnPct ?? '',
    t.exitReason || '',
    String(t.note || '').replace(/[\r\n,]+/g, ' ')
  ]);
  const csv = [header, ...rows].map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
  return `\uFEFF${csv}`;
}
