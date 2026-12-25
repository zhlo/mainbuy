import React, { useState, useMemo, useRef } from 'react';

const RANGE_OPTIONS = [
  { key: '1m', label: '1個月', count: 22 },
  { key: '3m', label: '3個月', count: 66 },
  { key: '6m', label: '半年', count: 130 },
  { key: '1y', label: '1年', count: 250 }
];

const SUBCHART_OPTIONS = [
  { key: 'volume', label: '成交量' },
  { key: 'broker', label: '分點60日' },
  { key: 'main', label: '主力法人' },
  { key: 'warrant', label: '權證避險' }
];

function fmtNum(v, digits = 2) {
  if (!Number.isFinite(Number(v))) return '--';
  const n = Number(v);
  if (Math.abs(n) >= 1000) return n.toLocaleString(undefined, { maximumFractionDigits: digits });
  return n.toFixed(digits);
}

function fmtSigned(v, suffix = '') {
  const n = Number(v || 0);
  if (!Number.isFinite(n) || n === 0) return `0${suffix}`;
  return `${n > 0 ? '+' : ''}${Math.round(n).toLocaleString()}${suffix}`;
}

export default function KlineDecisionChart({
  stock,
  signal,
  signalTrades = [],
  showSignalMarkers = true,
  onToggleSignalMarkers,
  activeStrategyName = '',
  selectedBrokerName,
  selectedBrokerHistory,
  subchartMode,
  onChangeSubchartMode,
  isMobile
}) {
  const [rangeKey, setRangeKey] = useState(isMobile ? '3m' : '6m');
  const [hoverIdx, setHoverIdx] = useState(null);
  const svgRef = useRef(null);

  const fullKline = useMemo(
    () => (Array.isArray(stock?.kline) ? stock.kline : []),
    [stock?.kline]
  );

  const sliceCount = useMemo(() => {
    const opt = RANGE_OPTIONS.find(r => r.key === rangeKey) || RANGE_OPTIONS[2];
    return Math.min(fullKline.length, opt.count);
  }, [rangeKey, fullKline.length]);

  const sliceStart = Math.max(0, fullKline.length - sliceCount);

  const bars = useMemo(() => {
    if (fullKline.length === 0) return [];
    const start = sliceStart;
    return fullKline.slice(start).map((b, idx) => {
      const globalIdx = start + idx;
      // 計算 5/20 均量與 ma10（若無預計算）
      let v5Sum = 0;
      let v5Cnt = 0;
      for (let j = Math.max(0, globalIdx - 4); j <= globalIdx; j++) {
        v5Sum += Number(fullKline[j]?.volume || 0);
        v5Cnt++;
      }
      let v20Sum = 0;
      let v20Cnt = 0;
      for (let j = Math.max(0, globalIdx - 19); j <= globalIdx; j++) {
        v20Sum += Number(fullKline[j]?.volume || 0);
        v20Cnt++;
      }
      let ma10Val = Number(b.ma10);
      if (!Number.isFinite(ma10Val) || ma10Val <= 0) {
        let s = 0;
        let c = 0;
        for (let j = Math.max(0, globalIdx - 9); j <= globalIdx; j++) {
          s += Number(fullKline[j]?.close || 0);
          c++;
        }
        ma10Val = c > 0 ? s / c : Number(b.close || 0);
      }
      return {
        ...b,
        ma10: ma10Val,
        vma5: v5Cnt > 0 ? v5Sum / v5Cnt : 0,
        vma20: v20Cnt > 0 ? v20Sum / v20Cnt : 0
      };
    });
  }, [fullKline, sliceCount]);

  // 對齊分點 60 日歷史序列
  const brokerSeries = useMemo(() => {
    if (!Array.isArray(selectedBrokerHistory) || selectedBrokerHistory.length === 0) {
      return bars.map(() => 0);
    }
    const byDate = new Map();
    selectedBrokerHistory.forEach(item => {
      const d = String(item?.date || '').replace(/-/g, '/');
      if (d) byDate.set(d, Number(item.net ?? 0));
    });
    return bars.map(b => {
      const d = String(b.date || '').replace(/-/g, '/');
      if (byDate.has(d)) return byDate.get(d);
      const shortD = b.shortDate || d.slice(5);
      for (const [k, v] of byDate.entries()) {
        if (k.endsWith(shortD)) return v;
      }
      return 0;
    });
  }, [bars, selectedBrokerHistory]);

  const activeIndex = hoverIdx !== null && hoverIdx < bars.length ? hoverIdx : bars.length - 1;
  const activeBar = bars[activeIndex] || null;
  const activeBrokerNet = brokerSeries[activeIndex] ?? 0;

  // 圖表幾何常數
  const width = 760;
  const mainHeight = isMobile ? 250 : 270;
  const subHeight = isMobile ? 102 : 112;
  const padLeft = 10;
  const padRight = 66;
  const padTop = 14;
  const padBottom = 10;
  const plotW = width - padLeft - padRight;
  const plotH = mainHeight - padTop - padBottom;

  const tradePlan = signal?.tradePlan;
  const stopPrice = tradePlan?.hardStopPrice || 0;
  const tp1Price = tradePlan?.takeProfit1Price || 0;

  // 主圖 Y 軸範圍（涵蓋 K 線、布林上下軌、停損／停利線）
  const { minPrice, maxPrice } = useMemo(() => {
    let minP = Infinity;
    let maxP = -Infinity;
    bars.forEach(b => {
      const candidates = [b.low, b.high, b.bollLower, b.bollUpper].filter(
        v => Number.isFinite(Number(v)) && Number(v) > 0
      );
      candidates.forEach(v => {
        if (v < minP) minP = v;
        if (v > maxP) maxP = v;
      });
    });
    if (stopPrice > 0) minP = Math.min(minP, stopPrice);
    if (tp1Price > 0) maxP = Math.max(maxP, tp1Price);
    if (!Number.isFinite(minP) || !Number.isFinite(maxP) || minP >= maxP) {
      return { minPrice: 0, maxPrice: 100 };
    }
    const margin = (maxP - minP) * 0.06;
    return { minPrice: Math.max(0.01, minP - margin), maxPrice: maxP + margin };
  }, [bars, stopPrice, tp1Price]);

  const xFor = i =>
    bars.length <= 1 ? padLeft + plotW / 2 : padLeft + (i / (bars.length - 1)) * plotW;
  const yFor = price => {
    if (!Number.isFinite(price) || maxPrice <= minPrice) return padTop + plotH / 2;
    return padTop + ((maxPrice - price) / (maxPrice - minPrice)) * plotH;
  };

  const buildPolyline = getter => {
    const pts = [];
    bars.forEach((b, i) => {
      const v = Number(getter(b));
      if (Number.isFinite(v) && v > 0) {
        pts.push(`${xFor(i).toFixed(1)},${yFor(v).toFixed(1)}`);
      }
    });
    return pts.join(' ');
  };

  // 布林通道背景區域 Path
  const bollAreaPath = useMemo(() => {
    if (bars.length < 2) return '';
    const upperPts = [];
    const lowerPts = [];
    bars.forEach((b, i) => {
      if (b.bollUpper > 0 && b.bollLower > 0) {
        upperPts.push(`${xFor(i).toFixed(1)},${yFor(b.bollUpper).toFixed(1)}`);
        lowerPts.unshift(`${xFor(i).toFixed(1)},${yFor(b.bollLower).toFixed(1)}`);
      }
    });
    if (upperPts.length < 2) return '';
    return `M ${upperPts.join(' L ')} L ${lowerPts.join(' L ')} Z`;
  }, [bars, minPrice, maxPrice]);

  // 副圖資料計算
  const subValues = useMemo(() => {
    if (subchartMode === 'volume') return bars.map(b => Number(b.volume || 0));
    if (subchartMode === 'broker') return brokerSeries;
    if (subchartMode === 'warrant') return bars.map(b => Number(b.dealerHedgeNet || 0));
    return bars.map(b => Number(b.mainNet || 0));
  }, [bars, subchartMode, brokerSeries]);

  const isSignedSubchart = subchartMode !== 'volume';
  const { subMin, subMax } = useMemo(() => {
    if (!isSignedSubchart) {
      const mx = Math.max(1, ...subValues, ...bars.map(b => Math.max(b.vma5 || 0, b.vma20 || 0)));
      return { subMin: 0, subMax: mx * 1.1 };
    }
    let mn = 0;
    let mx = 0;
    subValues.forEach(v => {
      if (v < mn) mn = v;
      if (v > mx) mx = v;
    });
    if (mn === 0 && mx === 0) return { subMin: -10, subMax: 10 };
    const pad = Math.max(Math.abs(mx), Math.abs(mn)) * 0.14;
    return { subMin: mn < 0 ? mn - pad : 0, subMax: mx > 0 ? mx + pad : 0 };
  }, [subValues, isSignedSubchart, bars]);

  const subPadTop = 10;
  const subPadBottom = 18;
  const subPlotH = subHeight - subPadTop - subPadBottom;
  const subYFor = v => {
    if (subMax <= subMin) return subPadTop + subPlotH / 2;
    return subPadTop + ((subMax - v) / (subMax - subMin)) * subPlotH;
  };
  const subZeroY = subYFor(0);

  const handlePointerToIdx = clientX => {
    if (!svgRef.current || bars.length === 0) return;
    const rect = svgRef.current.getBoundingClientRect();
    const relX = ((clientX - rect.left) / Math.max(1, rect.width)) * width;
    const ratio = (relX - padLeft) / Math.max(1, plotW);
    const idx = Math.round(ratio * (bars.length - 1));
    setHoverIdx(Math.max(0, Math.min(bars.length - 1, idx)));
  };

  if (bars.length === 0) {
    return <div className="v2-empty-chart">尚無 K 線資料</div>;
  }

  const candleW = Math.max(2.5, Math.min(11, (plotW / Math.max(1, bars.length)) * 0.62));
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map(t => maxPrice - t * (maxPrice - minPrice));
  const changeColorClass =
    (activeBar?.changePct ?? 0) > 0
      ? 'is-up'
      : (activeBar?.changePct ?? 0) < 0
      ? 'is-down'
      : 'is-flat';

  // 對應目前視窗內的歷史訊號進出點位
  const { visibleMarkers, barSignalMap, stockHistStats } = useMemo(() => {
    const list = Array.isArray(signalTrades) ? signalTrades : [];
    const map = new Map();
    const visible = [];

    list.forEach((tr, idx) => {
      const localEntry = tr.entryIdx - sliceStart;
      const localExit = tr.exitIdx - sliceStart;
      const entryInView = localEntry >= 0 && localEntry < bars.length;
      const exitInView = !tr.isOpen && localExit >= 0 && localExit < bars.length;
      if (entryInView) {
        map.set(localEntry, { type: 'entry', trade: tr });
      }
      if (exitInView) {
        map.set(localExit, { type: 'exit', trade: tr });
      }
      if (entryInView || exitInView) {
        visible.push({
          ...tr,
          key: `${tr.entryIdx}_${tr.exitIdx}_${idx}`,
          localEntry,
          localExit,
          entryInView,
          exitInView
        });
      }
    });

    const closed = list.filter(tr => !tr.isOpen);
    const wins = closed.filter(tr => tr.returnPct > 0);
    const avgRet =
      closed.length > 0
        ? Number((closed.reduce((a, b) => a + b.returnPct, 0) / closed.length).toFixed(1))
        : 0;
    const winRate = closed.length > 0 ? Math.round((wins.length / closed.length) * 100) : 0;
    const maxHold = closed.length > 0 ? Math.max(...closed.map(tr => tr.holdDays)) : 0;
    const hasOpen = list.some(tr => tr.isOpen);

    return {
      visibleMarkers: visible,
      barSignalMap: map,
      stockHistStats: {
        total: list.length,
        closedCount: closed.length,
        winRate,
        avgRet,
        maxHold,
        hasOpen
      }
    };
  }, [signalTrades, sliceStart, bars.length]);

  const activeSignalEvent = showSignalMarkers ? barSignalMap.get(activeIndex) || null : null;

  return (
    <div className="v2-chart-card">
      {/* 頂部控制列：區間切換 + 訊號點位開關 + 均線圖例 */}
      <div className="v2-chart-toolbar">
        <div className="v2-chart-toolbar-left">
          <div className="v2-range-pills" role="tablist" aria-label="K線區間">
            {RANGE_OPTIONS.map(r => (
              <button
                key={r.key}
                type="button"
                className={`v2-pill-btn ${rangeKey === r.key ? 'active' : ''}`}
                onClick={() => {
                  setRangeKey(r.key);
                  setHoverIdx(null);
                }}
              >
                {r.label}
              </button>
            ))}
          </div>
          {typeof onToggleSignalMarkers === 'function' && (
            <button
              type="button"
              className={`v2-marker-toggle ${showSignalMarkers ? 'on' : ''}`}
              onClick={onToggleSignalMarkers}
              title="開啟或關閉 K 線圖上的過往訊號進出點位標示"
            >
              <span className="v2-toggle-dot" />
              訊號點位 {showSignalMarkers ? '開' : '關'}
              {stockHistStats.total > 0 && <em>{stockHistStats.total}</em>}
            </button>
          )}
        </div>
        <div className="v2-chart-legend">
          <span className="legend-dot ma5">MA5</span>
          <span className="legend-dot ma10">MA10</span>
          <span className="legend-dot ma20">布林中軌</span>
        </div>
      </div>

      {/* 個股歷史訊號精簡摘要條（開啟點位時顯示） */}
      {showSignalMarkers && (
        <div className="v2-signal-hist-strip">
          <span className="v2-sh-label">{activeStrategyName || '目前策略'} 歷史訊號：</span>
          {stockHistStats.total === 0 ? (
            <span className="v2-sh-muted">此股在現有 K 線區間內尚無觸發紀錄</span>
          ) : (
            <>
              <span>觸發 <strong>{stockHistStats.total}</strong> 筆</span>
              {stockHistStats.closedCount > 0 && (
                <>
                  <span>勝率 <strong>{stockHistStats.winRate}%</strong></span>
                  <span className={stockHistStats.avgRet >= 0 ? 'is-up' : 'is-down'}>
                    均報 <strong>{stockHistStats.avgRet > 0 ? '+' : ''}{stockHistStats.avgRet}%</strong>
                  </span>
                  <span>最長 <strong>{stockHistStats.maxHold}</strong> 天</span>
                </>
              )}
              {stockHistStats.hasOpen && <span className="v2-sh-open">● 訊號持倉中</span>}
            </>
          )}
        </div>
      )}

      {/* 固定高度 2 列查價條：tabular-nums + nowrap 徹底杜絕滑動跳動 */}
      <div className="v2-crosshair-bar">
        <div className="v2-crosshair-row">
          <span className="v2-ch-cell date">{activeBar?.date || '--'}</span>
          <span className="v2-ch-cell">開 {fmtNum(activeBar?.open, 2)}</span>
          <span className="v2-ch-cell">高 {fmtNum(activeBar?.high, 2)}</span>
          <span className="v2-ch-cell">低 {fmtNum(activeBar?.low, 2)}</span>
          <span className={`v2-ch-cell strong ${changeColorClass}`}>
            收 {fmtNum(activeBar?.close, 2)} ({activeBar?.changePct > 0 ? '+' : ''}
            {fmtNum(activeBar?.changePct, 2)}%)
          </span>
        </div>
        <div className="v2-crosshair-row muted">
          {activeSignalEvent ? (
            <span
              className={`v2-ch-cell strong ${
                activeSignalEvent.type === 'entry'
                  ? 'is-signal-entry'
                  : activeSignalEvent.trade.returnPct >= 0
                  ? 'is-up'
                  : 'is-down'
              }`}
              style={{ gridColumn: '1 / -1' }}
            >
              {activeSignalEvent.type === 'entry'
                ? `▲ 訊號進場 ${fmtNum(activeSignalEvent.trade.entryPrice, 2)} · 停損 ${fmtNum(activeSignalEvent.trade.hardStopPrice, 2)} · ${
                    activeSignalEvent.trade.isOpen
                      ? `持倉中 (${activeSignalEvent.trade.returnPct > 0 ? '+' : ''}${activeSignalEvent.trade.returnPct}%)`
                      : `出場 ${activeSignalEvent.trade.exitDate} (${activeSignalEvent.trade.returnPct > 0 ? '+' : ''}${activeSignalEvent.trade.returnPct}% / ${activeSignalEvent.trade.holdDays}天)`
                  }`
                : `▼ ${activeSignalEvent.trade.exitReason} ${fmtNum(activeSignalEvent.trade.exitPrice, 2)} · 淨報酬 ${
                    activeSignalEvent.trade.returnPct > 0 ? '+' : ''
                  }${activeSignalEvent.trade.returnPct}% · 持有 ${activeSignalEvent.trade.holdDays} 天（進場 ${activeSignalEvent.trade.entryDate}）`}
            </span>
          ) : (
            <>
              <span className="v2-ch-cell">量 {Math.round(activeBar?.volume || 0).toLocaleString()}張</span>
              <span className="v2-ch-cell">MA5 {fmtNum(activeBar?.ma5, 1)}</span>
              <span className="v2-ch-cell">MA20 {fmtNum(activeBar?.ma20, 1)}</span>
              <span className="v2-ch-cell">主力 {fmtSigned(activeBar?.mainNet, '張')}</span>
              <span className="v2-ch-cell">
                {subchartMode === 'broker' && selectedBrokerName
                  ? `${selectedBrokerName.slice(0, 6)} ${fmtSigned(activeBrokerNet, '張')}`
                  : subchartMode === 'warrant'
                  ? `權證避險 ${fmtSigned(activeBar?.dealerHedgeNet, '張')}`
                  : `外資 ${fmtSigned(activeBar?.foreignNet, '張')}`}
              </span>
            </>
          )}
        </div>
      </div>

      {/* 主圖 K 線 SVG */}
      <div
        className="v2-svg-wrap kline-interactive-area"
        onMouseMove={e => handlePointerToIdx(e.clientX)}
        onMouseLeave={() => setHoverIdx(null)}
        onTouchStart={e => {
          if (e.touches[0]) handlePointerToIdx(e.touches[0].clientX);
        }}
        onTouchMove={e => {
          if (e.touches[0]) handlePointerToIdx(e.touches[0].clientX);
        }}
      >
        <svg
          ref={svgRef}
          viewBox={`0 0 ${width} ${mainHeight}`}
          className="v2-kline-svg"
          preserveAspectRatio="none"
        >
          {/* 水平網格線與右側價格標籤 */}
          {yTicks.map((val, idx) => {
            const y = yFor(val);
            const overlapsTp = tp1Price > 0 && Math.abs(y - yFor(tp1Price)) < 15;
            const overlapsStop = stopPrice > 0 && Math.abs(y - yFor(stopPrice)) < 15;
            return (
              <g key={idx}>
                <line
                  x1={padLeft}
                  x2={padLeft + plotW}
                  y1={y}
                  y2={y}
                  stroke="var(--border-subtle)"
                  strokeWidth="1"
                  strokeDasharray="2 4"
                />
                {!overlapsTp && !overlapsStop && (
                  <text
                    x={width - 4}
                    y={y + 3.5}
                    textAnchor="end"
                    fill="var(--text-muted)"
                    fontSize="10.5"
                    className="v2-svg-num"
                  >
                    {fmtNum(val, val >= 100 ? 1 : 2)}
                  </text>
                )}
              </g>
            );
          })}

          {/* 布林通道半透明帶 */}
          {bollAreaPath && <path d={bollAreaPath} fill="rgba(56, 189, 248, 0.06)" />}
          <polyline
            fill="none"
            stroke="rgba(56, 189, 248, 0.35)"
            strokeWidth="1"
            points={buildPolyline(b => b.bollUpper)}
          />
          <polyline
            fill="none"
            stroke="rgba(56, 189, 248, 0.35)"
            strokeWidth="1"
            points={buildPolyline(b => b.bollLower)}
          />

          {/* 均線：MA20(中軌)、MA10、MA5 */}
          <polyline
            fill="none"
            stroke="#38BDF8"
            strokeWidth="1.25"
            strokeDasharray="3 3"
            points={buildPolyline(b => b.ma20)}
          />
          <polyline
            fill="none"
            stroke="#A78BFA"
            strokeWidth="1.15"
            points={buildPolyline(b => b.ma10)}
          />
          <polyline
            fill="none"
            stroke="#FBBF24"
            strokeWidth="1.25"
            points={buildPolyline(b => b.ma5)}
          />

          {/* 🎯 第一停利目標水平虛線 */}
          {tp1Price > 0 && (
            <g>
              <line
                x1={padLeft}
                x2={padLeft + plotW}
                y1={yFor(tp1Price)}
                y2={yFor(tp1Price)}
                stroke="var(--up)"
                strokeWidth="1.2"
                strokeDasharray="5 4"
                opacity="0.85"
              />
              <rect
                x={padLeft + plotW + 2}
                y={yFor(tp1Price) - 8}
                width="62"
                height="16"
                rx="3"
                fill="var(--up)"
              />
              <text
                x={padLeft + plotW + 33}
                y={yFor(tp1Price) + 3.5}
                textAnchor="middle"
                fill="#FFFFFF"
                fontSize="9.5"
                fontWeight="600"
                className="v2-svg-num"
              >
                利 {fmtNum(tp1Price, tp1Price >= 100 ? 1 : 2)}
              </text>
            </g>
          )}

          {/* 🛡️ 硬停損水平虛線 */}
          {stopPrice > 0 && (
            <g>
              <line
                x1={padLeft}
                x2={padLeft + plotW}
                y1={yFor(stopPrice)}
                y2={yFor(stopPrice)}
                stroke="var(--down)"
                strokeWidth="1.2"
                strokeDasharray="5 4"
                opacity="0.9"
              />
              <rect
                x={padLeft + plotW + 2}
                y={yFor(stopPrice) - 8}
                width="62"
                height="16"
                rx="3"
                fill="var(--down)"
              />
              <text
                x={padLeft + plotW + 33}
                y={yFor(stopPrice) + 3.5}
                textAnchor="middle"
                fill="#FFFFFF"
                fontSize="9.5"
                fontWeight="600"
                className="v2-svg-num"
              >
                損 {fmtNum(stopPrice, stopPrice >= 100 ? 1 : 2)}
              </text>
            </g>
          )}

          {/* K 棒 */}
          {bars.map((b, i) => {
            const x = xFor(i);
            const isUp = Number(b.close) >= Number(b.open);
            const color = isUp ? 'var(--up)' : 'var(--down)';
            const yHigh = yFor(Number(b.high));
            const yLow = yFor(Number(b.low));
            const yTop = yFor(Math.max(Number(b.open), Number(b.close)));
            const yBot = yFor(Math.min(Number(b.open), Number(b.close)));
            const bodyH = Math.max(1.5, yBot - yTop);
            return (
              <g key={b.date || i}>
                <line x1={x} x2={x} y1={yHigh} y2={yLow} stroke={color} strokeWidth="1.1" />
                <rect
                  x={x - candleW / 2}
                  y={yTop}
                  width={candleW}
                  height={bodyH}
                  fill={color}
                  rx="0.5"
                />
              </g>
            );
          })}

          {/* 過往與最新訊號進／出場點位標示（可開啟關閉） */}
          {showSignalMarkers &&
            visibleMarkers.map(tr => {
              const x1 = xFor(Math.max(0, tr.localEntry));
              const y1 = yFor(tr.entryPrice);
              const x2 = xFor(Math.min(bars.length - 1, tr.localExit));
              const y2 = yFor(tr.exitPrice);
              const isWin = tr.returnPct >= 0;
              const exitColor = isWin ? '#F04438' : '#12B76A';

              const entryBar = tr.entryInView ? bars[tr.localEntry] : null;
              const exitBar = tr.exitInView ? bars[tr.localExit] : null;
              const entryY = entryBar ? Math.min(mainHeight - 18, yFor(Number(entryBar.low)) + 14) : 0;
              const exitY = exitBar ? Math.max(16, yFor(Number(exitBar.high)) - 14) : 0;

              return (
                <g key={tr.key}>
                  {/* 進出場連線 */}
                  {tr.entryInView && (tr.exitInView || tr.isOpen) && (
                    <line
                      x1={x1}
                      y1={y1}
                      x2={x2}
                      y2={y2}
                      stroke={tr.isOpen ? '#3B82F6' : exitColor}
                      strokeWidth="1.1"
                      strokeDasharray="3 3"
                      opacity="0.7"
                    />
                  )}

                  {/* 訊號進場點標示 */}
                  {tr.entryInView && (
                    <g>
                      <polygon
                        points={`${x1},${entryY - 7} ${x1 - 4.5},${entryY - 1} ${x1 + 4.5},${entryY - 1}`}
                        fill="#3B82F6"
                      />
                      <rect
                        x={x1 - 9}
                        y={entryY}
                        width="18"
                        height="13"
                        rx="3"
                        fill="#2563EB"
                      />
                      <text
                        x={x1}
                        y={entryY + 9.5}
                        textAnchor="middle"
                        fill="#FFFFFF"
                        fontSize="8.5"
                        fontWeight="700"
                      >
                        進
                      </text>
                    </g>
                  )}

                  {/* 訊號出場點標示 */}
                  {tr.exitInView && (
                    <g>
                      <polygon
                        points={`${x2},${exitY + 7} ${x2 - 4.5},${exitY + 1} ${x2 + 4.5},${exitY + 1}`}
                        fill={exitColor}
                      />
                      <rect
                        x={x2 - 9}
                        y={exitY - 13}
                        width="18"
                        height="13"
                        rx="3"
                        fill={exitColor}
                      />
                      <text
                        x={x2}
                        y={exitY - 3.5}
                        textAnchor="middle"
                        fill="#FFFFFF"
                        fontSize="8.5"
                        fontWeight="700"
                      >
                        出
                      </text>
                    </g>
                  )}
                </g>
              );
            })}

          {/* 十字虛線 */}
          {hoverIdx !== null && bars[hoverIdx] && (
            <g>
              <line
                x1={xFor(hoverIdx)}
                x2={xFor(hoverIdx)}
                y1={padTop}
                y2={mainHeight - padBottom}
                stroke="rgba(148, 163, 184, 0.55)"
                strokeWidth="1"
                strokeDasharray="3 3"
              />
              <line
                x1={padLeft}
                x2={padLeft + plotW}
                y1={yFor(Number(bars[hoverIdx].close))}
                y2={yFor(Number(bars[hoverIdx].close))}
                stroke="rgba(148, 163, 184, 0.45)"
                strokeWidth="1"
                strokeDasharray="3 3"
              />
            </g>
          )}
        </svg>
      </div>

      {/* 單一精簡副圖切換列 */}
      <div className="v2-subchart-header">
        <div className="v2-range-pills" role="tablist" aria-label="副圖指標">
          {SUBCHART_OPTIONS.map(opt => (
            <button
              key={opt.key}
              type="button"
              className={`v2-pill-btn ${subchartMode === opt.key ? 'active' : ''}`}
              onClick={() => onChangeSubchartMode(opt.key)}
            >
              {opt.label}
            </button>
          ))}
        </div>
        <span className="v2-subchart-caption">
          {subchartMode === 'broker'
            ? selectedBrokerName
              ? `分點：${selectedBrokerName}`
              : '請點下方分點查看60日走勢'
            : subchartMode === 'volume'
            ? '橘線 VMA5 / 藍線 VMA20'
            : subchartMode === 'warrant'
            ? '自營商權證避險淨買賣超(張)'
            : '主力每日淨買賣超(張)'}
        </span>
      </div>

      {/* 副圖 SVG（支援動態零軸，正紅負綠清晰不消失） */}
      <div
        className="v2-svg-wrap kline-interactive-area"
        onMouseMove={e => handlePointerToIdx(e.clientX)}
        onMouseLeave={() => setHoverIdx(null)}
        onTouchStart={e => {
          if (e.touches[0]) handlePointerToIdx(e.touches[0].clientX);
        }}
        onTouchMove={e => {
          if (e.touches[0]) handlePointerToIdx(e.touches[0].clientX);
        }}
      >
        <svg
          viewBox={`0 0 ${width} ${subHeight}`}
          className="v2-subchart-svg"
          preserveAspectRatio="none"
        >
          {/* 零軸 */}
          <line
            x1={padLeft}
            x2={padLeft + plotW}
            y1={subZeroY}
            y2={subZeroY}
            stroke="var(--border-strong)"
            strokeWidth="1"
          />

          {/* 柱狀圖 */}
          {subValues.map((val, i) => {
            if (!Number.isFinite(val) || val === 0) return null;
            const x = xFor(i);
            const yVal = subYFor(val);
            const top = Math.min(yVal, subZeroY);
            const h = Math.max(1.5, Math.abs(subZeroY - yVal));
            let fill = 'var(--up)';
            if (subchartMode === 'volume') {
              const b = bars[i];
              fill = Number(b.close) >= Number(b.open) ? 'rgba(240, 68, 56, 0.55)' : 'rgba(18, 183, 106, 0.55)';
            } else {
              fill = val > 0 ? '#EF4444' : '#22C55E';
            }
            return (
              <rect
                key={i}
                x={x - candleW / 2}
                y={top}
                width={candleW}
                height={h}
                fill={fill}
                rx="0.5"
              />
            );
          })}

          {/* 成交量 5/20 均量線 */}
          {subchartMode === 'volume' && (
            <>
              <polyline
                fill="none"
                stroke="#F59E0B"
                strokeWidth="1.3"
                points={bars.map((b, i) => `${xFor(i).toFixed(1)},${subYFor(b.vma5 || 0).toFixed(1)}`).join(' ')}
              />
              <polyline
                fill="none"
                stroke="#38BDF8"
                strokeWidth="1.3"
                points={bars.map((b, i) => `${xFor(i).toFixed(1)},${subYFor(b.vma20 || 0).toFixed(1)}`).join(' ')}
              />
            </>
          )}

          {/* 右側最大/最小值標籤 */}
          <text x={width - 4} y={subPadTop + 8} textAnchor="end" fill="var(--text-muted)" fontSize="9.5" className="v2-svg-num">
            {Math.round(subMax).toLocaleString()}
          </text>
          {isSignedSubchart && subMin < 0 && (
            <text
              x={width - 4}
              y={subHeight - subPadBottom}
              textAnchor="end"
              fill="var(--text-muted)"
              fontSize="9.5"
              className="v2-svg-num"
            >
              {Math.round(subMin).toLocaleString()}
            </text>
          )}

          {/* X 軸首中尾日期 */}
          {[0, Math.floor((bars.length - 1) / 2), bars.length - 1].map((idx, k) => (
            <text
              key={k}
              x={xFor(idx)}
              y={subHeight - 3}
              textAnchor={k === 0 ? 'start' : k === 2 ? 'end' : 'middle'}
              fill="var(--text-muted)"
              fontSize="9.5"
              className="v2-svg-num"
            >
              {bars[idx]?.shortDate || String(bars[idx]?.date || '').slice(5)}
            </text>
          ))}

          {/* 十字虛線聯動 */}
          {hoverIdx !== null && bars[hoverIdx] && (
            <line
              x1={xFor(hoverIdx)}
              x2={xFor(hoverIdx)}
              y1={subPadTop}
              y2={subHeight - subPadBottom}
              stroke="rgba(148, 163, 184, 0.55)"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
          )}
        </svg>
      </div>
    </div>
  );
}
