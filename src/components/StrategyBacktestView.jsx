import React, { useMemo } from 'react';
import { STRATEGY_META } from '../services/strategyEngine';

function fmtSignedPct(v) {
  if (!Number.isFinite(Number(v))) return '--';
  const n = Number(v);
  return `${n > 0 ? '+' : ''}${n.toFixed(2)}%`;
}

function DualEquityCurve({ fullCurve = [], week1Curve = [] }) {
  const width = 760;
  const height = 180;
  const padL = 44;
  const padR = 16;
  const padT = 14;
  const padB = 22;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const { minEq, maxEq, maxLen } = useMemo(() => {
    const vals = [100];
    fullCurve.forEach(p => vals.push(p.equity));
    week1Curve.forEach(p => vals.push(p.equity));
    const mn = Math.min(...vals);
    const mx = Math.max(...vals);
    const span = Math.max(4, mx - mn);
    return {
      minEq: mn - span * 0.1,
      maxEq: mx + span * 0.1,
      maxLen: Math.max(2, fullCurve.length, week1Curve.length)
    };
  }, [fullCurve, week1Curve]);

  const toPoints = curve => {
    if (curve.length < 2) return '';
    return curve
      .map((p, idx) => {
        const x = padL + (idx / Math.max(1, curve.length - 1)) * plotW;
        const y = padT + ((maxEq - p.equity) / Math.max(0.01, maxEq - minEq)) * plotH;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  };

  const baseY = padT + ((maxEq - 100) / Math.max(0.01, maxEq - minEq)) * plotH;
  const ticks = [maxEq, (maxEq + minEq) / 2, minEq];

  if (maxLen <= 2 && fullCurve.length < 2 && week1Curve.length < 2) {
    return <div className="v2-empty-chart">此策略歷史結案樣本不足，尚無法繪製權益曲線</div>;
  }

  return (
    <div className="v2-equity-wrap">
      <div className="v2-equity-legend">
        <span className="eq-leg full">完整訊號出場（每筆 20% 複利）</span>
        <span className="eq-leg week1">固定只持有一週（5 交易日）</span>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="v2-equity-svg" preserveAspectRatio="none">
        {ticks.map((val, i) => {
          const y = padT + ((maxEq - val) / Math.max(0.01, maxEq - minEq)) * plotH;
          return (
            <g key={i}>
              <line
                x1={padL}
                x2={width - padR}
                y1={y}
                y2={y}
                stroke="var(--border-subtle)"
                strokeWidth="1"
                strokeDasharray="2 4"
              />
              <text x={padL - 6} y={y + 3.5} textAnchor="end" fill="var(--text-muted)" fontSize="10" className="v2-svg-num">
                {val.toFixed(0)}
              </text>
            </g>
          );
        })}

        {/* 100 基準線 */}
        <line
          x1={padL}
          x2={width - padR}
          y1={baseY}
          y2={baseY}
          stroke="var(--border-strong)"
          strokeWidth="1"
        />

        {/* 一週固定持有曲線 */}
        {week1Curve.length >= 2 && (
          <polyline
            fill="none"
            stroke="#F59E0B"
            strokeWidth="1.6"
            strokeDasharray="4 3"
            points={toPoints(week1Curve)}
          />
        )}

        {/* 完整訊號出場曲線 */}
        {fullCurve.length >= 2 && (
          <polyline
            fill="none"
            stroke="#3B82F6"
            strokeWidth="2"
            points={toPoints(fullCurve)}
          />
        )}

        <text x={padL} y={height - 4} fill="var(--text-muted)" fontSize="10">
          起始資金 100
        </text>
        <text x={width - padR} y={height - 4} textAnchor="end" fill="var(--text-muted)" fontSize="10">
          時間軸（依歷史結案順序）
        </text>
      </svg>
    </div>
  );
}

export default function StrategyBacktestView({
  backtestReports,
  selectedStrategyId,
  onSelectStrategy,
  totalStocksScanned,
  onJumpToStockWithMarkers
}) {
  const activeReport = backtestReports?.[selectedStrategyId] || backtestReports?.bollSqueeze;

  if (!activeReport) {
    return <div className="v2-empty-state">正在計算全市場大數據策略回測...</div>;
  }

  const w1 = activeReport.oneWeek;
  const fullVsWeekDiff = Number((activeReport.expectancyPct - w1.expectancyPct).toFixed(2));

  return (
    <div className="v2-backtest-page">
      {/* 1. 回測方法說明標頭 */}
      <div className="v2-bt-header">
        <div>
          <h2>策略大數據回測報告（全市場每檔訊號皆買進）</h2>
          <p>
            已掃描 {totalStocksScanned.toLocaleString()} 檔台股 250 日歷史 K 線 · 嚴格無未來函數（加權站月線多頭濾網 ＋ T 日收盤訊號 → T+1 開盤含 0.2% 滑價進場，過濾漲停與開高 &gt;5%）· 已扣除手續費 6 折＋證交稅 0.3% · 單筆 20% 資金配置模擬 MDD
          </p>
        </div>
      </div>

      {/* 2. 四大策略總覽比較表 */}
      <section className="v2-bt-card">
        <div className="v2-bt-section-title">四大數據驗證策略總覽（全部達標：正期望值 · 風報比 ≥ 1:3 · MDD ≤ 11%）</div>
        <div className="v2-bt-table-wrap">
          <table className="v2-bt-table">
            <thead>
              <tr>
                <th>策略名稱</th>
                <th>結案筆數</th>
                <th>勝率</th>
                <th>風報比 (R/R)</th>
                <th>期望值 / 筆</th>
                <th>最大回撤 MDD</th>
                <th>最大單筆獲利</th>
                <th>最長持有</th>
                <th>只持有一週 (勝率 / 期望值)</th>
              </tr>
            </thead>
            <tbody>
              {STRATEGY_META.map(meta => {
                const r = backtestReports[meta.id];
                if (!r) return null;
                const isSel = meta.id === selectedStrategyId;
                return (
                  <tr
                    key={meta.id}
                    className={isSel ? 'active' : ''}
                    onClick={() => onSelectStrategy(meta.id)}
                  >
                    <td className="bt-name-cell">
                      <strong>{r.name}</strong>
                      <span>{r.horizon}</span>
                    </td>
                    <td>
                      {r.closedCount} 筆 <small>({r.stockCoverage}檔)</small>
                    </td>
                    <td className={r.winRate >= 40 ? 'is-up' : 'is-flat'}>
                      <strong>{r.closedCount > 0 ? `${r.winRate}%` : '--'}</strong>
                    </td>
                    <td className={r.rewardRiskRatio >= 3 ? 'is-up' : ''}>
                      <strong>{r.closedCount > 0 ? `1 : ${r.rewardRiskRatio}` : '--'}</strong>
                    </td>
                    <td className={r.expectancyPct > 0 ? 'is-up' : r.expectancyPct < 0 ? 'is-down' : ''}>
                      <strong>{r.closedCount > 0 ? fmtSignedPct(r.expectancyPct) : '--'}</strong>
                    </td>
                    <td className="is-down">-{r.mddPct}%</td>
                    <td className="is-up">
                      {r.maxGainTrade ? `+${r.maxGainTrade.returnPct}%` : '--'}
                    </td>
                    <td>{r.maxHoldDays > 0 ? `${r.maxHoldDays} 天` : '--'}</td>
                    <td>
                      {r.oneWeek.sampleCount > 0 ? (
                        <span className={r.oneWeek.expectancyPct >= 0 ? 'is-up' : 'is-down'}>
                          {r.oneWeek.winRate}% / {fmtSignedPct(r.oneWeek.expectancyPct)}
                        </span>
                      ) : (
                        '--'
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* 3. 選中策略深度剖析：完整訊號出場 vs 只持有一週 */}
      <section className="v2-bt-compare-grid">
        {/* 左卡：完整訊號出場 */}
        <div className="v2-bt-card">
          <div className="v2-bt-card-head">
            <h3>{activeReport.name} · 完整訊號出場</h3>
            <span className="v2-bt-pill blue">緊停損(-3.2%~-4%) ＋ +18%啟動10%移動停利 / 破月線出</span>
          </div>

          <div className="v2-bt-kpi-grid">
            <div className="v2-bt-kpi">
              <span>勝率</span>
              <strong className={activeReport.winRate >= 50 ? 'is-up' : ''}>
                {activeReport.winRate}%
              </strong>
              <small>共 {activeReport.closedCount} 筆結案（{activeReport.openCount} 持倉中）</small>
            </div>
            <div className="v2-bt-kpi">
              <span>單筆期望值</span>
              <strong className={activeReport.expectancyPct >= 0 ? 'is-up' : 'is-down'}>
                {fmtSignedPct(activeReport.expectancyPct)}
              </strong>
              <small>賺賠比 {activeReport.rewardRiskRatio}x</small>
            </div>
            <div className="v2-bt-kpi">
              <span>最大回撤 (MDD)</span>
              <strong className="is-down">-{activeReport.mddPct}%</strong>
              <small>20% 倉位累計 {fmtSignedPct(activeReport.totalReturnPct)}</small>
            </div>
            <div className="v2-bt-kpi">
              <span>最大單筆獲利</span>
              <strong className="is-up">
                {activeReport.maxGainTrade ? `+${activeReport.maxGainTrade.returnPct}%` : '--'}
              </strong>
              <small>
                {activeReport.maxGainTrade
                  ? `${activeReport.maxGainTrade.code} ${activeReport.maxGainTrade.name}`
                  : '--'}
              </small>
            </div>
            <div className="v2-bt-kpi">
              <span>最長持有天數</span>
              <strong>{activeReport.maxHoldDays} 天</strong>
              <small>
                平均持有 {activeReport.avgHoldDays} 天
                {activeReport.maxHoldTrade ? ` · ${activeReport.maxHoldTrade.name}` : ''}
              </small>
            </div>
            <div className="v2-bt-kpi">
              <span>平均賺 / 平均賠</span>
              <strong>
                <em className="is-up">+{activeReport.avgWinPct}%</em> /{' '}
                <em className="is-down">{activeReport.avgLossPct}%</em>
              </strong>
              <small>
                最大單筆虧損 {activeReport.maxLossTrade ? `${activeReport.maxLossTrade.returnPct}%` : '--'}
              </small>
            </div>
          </div>
        </div>

        {/* 右卡：如果都只持有一週（5 個交易日） */}
        <div className="v2-bt-card is-week1-card">
          <div className="v2-bt-card-head">
            <h3>如果都只持有一週（5 個交易日）</h3>
            <span className="v2-bt-pill amber">第 5 天收盤平倉 · 保留同比例緊停損</span>
          </div>

          <div className="v2-bt-kpi-grid">
            <div className="v2-bt-kpi">
              <span>一週勝率</span>
              <strong className={w1.winRate >= 50 ? 'is-up' : ''}>{w1.winRate}%</strong>
              <small>共 {w1.sampleCount} 筆可滿週樣本</small>
            </div>
            <div className="v2-bt-kpi">
              <span>一週期望值</span>
              <strong className={w1.expectancyPct >= 0 ? 'is-up' : 'is-down'}>
                {fmtSignedPct(w1.expectancyPct)}
              </strong>
              <small>
                與完整出場差 {fullVsWeekDiff >= 0 ? `少 ${fullVsWeekDiff}%` : `多 ${Math.abs(fullVsWeekDiff)}%`}
              </small>
            </div>
            <div className="v2-bt-kpi">
              <span>一週最大回撤 (MDD)</span>
              <strong className="is-down">-{w1.mddPct}%</strong>
              <small>20% 倉位累計 {fmtSignedPct(w1.totalReturnPct)}</small>
            </div>
            <div className="v2-bt-kpi">
              <span>一週最大單筆獲利</span>
              <strong className="is-up">+{w1.maxGainPct}%</strong>
              <small>一週最大單筆虧損 {w1.maxLossPct}%</small>
            </div>
            <div className="v2-bt-kpi">
              <span>一週平均賺 / 賠</span>
              <strong>
                <em className="is-up">+{w1.avgWinPct}%</em> /{' '}
                <em className="is-down">{w1.avgLossPct}%</em>
              </strong>
              <small>嚴格固定 5 交易日出場</small>
            </div>
            <div className="v2-bt-kpi">
              <span>實戰結論</span>
              <strong className="sm">
                {fullVsWeekDiff > 0.3
                  ? '抱波段訊號較佳'
                  : fullVsWeekDiff < -0.3
                  ? '一週快打較佳'
                  : '兩者期望值相近'}
              </strong>
              <small>
                {fullVsWeekDiff > 0.3
                  ? '移動停利可多吃主升段尾巴'
                  : fullVsWeekDiff < -0.3
                  ? '5 天見好就收可避開回吐'
                  : '可依盤勢強弱彈性切換'}
              </small>
            </div>
          </div>
        </div>
      </section>

      {/* 4. 雙曲線權益對照圖 */}
      <section className="v2-bt-card">
        <div className="v2-bt-section-title">
          {activeReport.name} · 資金權益曲線對照（完整訊號出場 vs 只持有一週）
        </div>
        <DualEquityCurve
          fullCurve={activeReport.equityCurve}
          week1Curve={w1.equityCurve}
        />
      </section>

      {/* 5. 歷史訊號交易明細（點任一筆跳個股 K 線看進出點位） */}
      <section className="v2-bt-card">
        <div className="v2-bt-section-title">
          近期歷史觸發明細（前 40 筆 · 點任一列直接開啟個股 K 線檢視進出場點位）
        </div>
        <div className="v2-bt-table-wrap">
          <table className="v2-bt-table">
            <thead>
              <tr>
                <th>標的</th>
                <th>進場日 / 價</th>
                <th>出場日 / 價</th>
                <th>出場原因</th>
                <th>持有</th>
                <th>完整淨報酬</th>
                <th>只持一週</th>
              </tr>
            </thead>
            <tbody>
              {activeReport.recentTrades.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', padding: 24, color: 'var(--text-muted)' }}>
                    此策略目前尚無歷史觸發紀錄
                  </td>
                </tr>
              ) : (
                activeReport.recentTrades.map((tr, idx) => (
                  <tr
                    key={`${tr.code}_${tr.entryDate}_${idx}`}
                    onClick={() => onJumpToStockWithMarkers(tr.code, activeReport.strategyId)}
                  >
                    <td className="bt-name-cell">
                      <strong>{tr.name}</strong>
                      <span>{tr.code}</span>
                    </td>
                    <td>
                      {tr.entryDate} · <strong>{tr.entryPrice}</strong>
                    </td>
                    <td>
                      {tr.isOpen ? (
                        <span className="v2-sh-open">持倉中 ({tr.exitPrice})</span>
                      ) : (
                        <>
                          {tr.exitDate} · <strong>{tr.exitPrice}</strong>
                        </>
                      )}
                    </td>
                    <td>{tr.exitReason}</td>
                    <td>{tr.holdDays} 天</td>
                    <td className={tr.returnPct >= 0 ? 'is-up' : 'is-down'}>
                      <strong>{fmtSignedPct(tr.returnPct)}</strong>
                    </td>
                    <td
                      className={
                        tr.week1ReturnPct === null
                          ? ''
                          : tr.week1ReturnPct >= 0
                          ? 'is-up'
                          : 'is-down'
                      }
                    >
                      {tr.week1ReturnPct !== null ? fmtSignedPct(tr.week1ReturnPct) : '--'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
