import React, { useState, useMemo } from 'react';
import {
  JOURNAL_STRATEGIES,
  JOURNAL_ENTRY_REASONS,
  JOURNAL_EXIT_REASONS,
  getTodayDateStr,
  calcNetReturnPct,
  calcNetProfitNtd,
  computeJournalReviewStats
} from '../services/journalService';

export function TradeEntryModal({
  initialDraft,
  stockPriceMap,
  onSave,
  onDelete,
  onClose
}) {
  const isEditing = Boolean(initialDraft?.id);
  const [code, setCode] = useState(initialDraft?.code || '');
  const [name, setName] = useState(initialDraft?.name || '');
  const [status, setStatus] = useState(initialDraft?.status || 'open');
  const [entryDate, setEntryDate] = useState(initialDraft?.entryDate || getTodayDateStr());
  const [exitDate, setExitDate] = useState(
    initialDraft?.exitDate || (initialDraft?.status === 'closed' ? getTodayDateStr() : '')
  );
  const [strategy, setStrategy] = useState(initialDraft?.strategy || JOURNAL_STRATEGIES[0]);
  const [entryReasons, setEntryReasons] = useState(() => {
    if (Array.isArray(initialDraft?.entryReasons) && initialDraft.entryReasons.length > 0) {
      return initialDraft.entryReasons.slice(0, 2);
    }
    return initialDraft?.suggestedReason ? [initialDraft.suggestedReason] : [];
  });
  const [exitReason, setExitReason] = useState(initialDraft?.exitReason || '');
  const [entryPrice, setEntryPrice] = useState(
    initialDraft?.entryPrice ? String(initialDraft.entryPrice) : ''
  );
  const [exitPrice, setExitPrice] = useState(
    initialDraft?.exitPrice ? String(initialDraft.exitPrice) : ''
  );
  const [lots, setLots] = useState(initialDraft?.lots ? String(initialDraft.lots) : '');
  const [note, setNote] = useState(initialDraft?.note || '');

  const handleCodeChange = val => {
    const clean = val.trim().toUpperCase();
    setCode(clean);
    const matched = stockPriceMap[clean];
    if (matched) {
      if (!name) setName(matched.name);
      if (!entryPrice && matched.price > 0) setEntryPrice(String(matched.price));
    }
  };

  const toggleEntryReason = reason => {
    setEntryReasons(prev => {
      if (prev.includes(reason)) return prev.filter(r => r !== reason);
      if (prev.length >= 2) return [prev[1], reason];
      return [...prev, reason];
    });
  };

  const previewReturnPct = useMemo(() => {
    if (status !== 'closed') return null;
    return calcNetReturnPct(entryPrice, exitPrice, true);
  }, [status, entryPrice, exitPrice]);

  const handleSubmit = e => {
    e.preventDefault();
    if (!code.trim() || !Number(entryPrice)) return;
    const finalExitDate = status === 'closed' ? exitDate || getTodayDateStr() : '';
    const finalReturnPct =
      status === 'closed' ? calcNetReturnPct(entryPrice, exitPrice, true) : null;

    onSave({
      id: initialDraft?.id || `trade_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      code: code.trim(),
      name: name.trim() || stockPriceMap[code.trim()]?.name || code.trim(),
      status,
      entryDate: entryDate.trim() || getTodayDateStr(),
      exitDate: finalExitDate,
      strategy,
      entryReasons,
      exitReason: status === 'closed' ? exitReason : '',
      entryPrice: Number(entryPrice),
      exitPrice: status === 'closed' && Number(exitPrice) > 0 ? Number(exitPrice) : null,
      lots: Number(lots) > 0 ? Number(lots) : null,
      returnPct: finalReturnPct,
      note: note.trim().slice(0, 40)
    });
  };

  return (
    <div className="v2-modal-backdrop" onClick={onClose}>
      <div className="v2-modal-sheet" onClick={e => e.stopPropagation()}>
        <div className="v2-modal-header">
          <h3>{isEditing ? '編輯交易紀錄' : '新增交易紀錄（固定 8 欄位）'}</h3>
          <button type="button" className="v2-icon-btn" onClick={onClose} aria-label="關閉">
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmit} className="v2-trade-form">
          {/* 1. 標的 + 狀態 */}
          <div className="v2-form-row-2">
            <label className="v2-field">
              <span>1. 股票代號</span>
              <input
                type="text"
                value={code}
                onChange={e => handleCodeChange(e.target.value)}
                placeholder="例如 2330"
                required
              />
            </label>
            <label className="v2-field">
              <span>股名</span>
              <input
                type="text"
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder="自動帶入或手填"
              />
            </label>
          </div>

          {/* 2. 狀態與日期 */}
          <div className="v2-form-row-3">
            <div className="v2-field">
              <span>2. 狀態</span>
              <div className="v2-seg-toggle">
                <button
                  type="button"
                  className={status === 'open' ? 'active' : ''}
                  onClick={() => setStatus('open')}
                >
                  持倉中
                </button>
                <button
                  type="button"
                  className={status === 'closed' ? 'active' : ''}
                  onClick={() => {
                    setStatus('closed');
                    if (!exitDate) setExitDate(getTodayDateStr());
                    if (!exitPrice && stockPriceMap[code.trim()]?.price) {
                      setExitPrice(String(stockPriceMap[code.trim()].price));
                    }
                  }}
                >
                  已結案
                </button>
              </div>
            </div>
            <label className="v2-field">
              <span>進場日</span>
              <input
                type="text"
                value={entryDate}
                onChange={e => setEntryDate(e.target.value)}
                placeholder="YYYY/MM/DD"
              />
            </label>
            {status === 'closed' && (
              <label className="v2-field">
                <span>出場日</span>
                <input
                  type="text"
                  value={exitDate}
                  onChange={e => setExitDate(e.target.value)}
                  placeholder="YYYY/MM/DD"
                />
              </label>
            )}
          </div>

          {/* 3. 使用策略 */}
          <div className="v2-field">
            <span>3. 使用策略（單選）</span>
            <div className="v2-tag-picker">
              {JOURNAL_STRATEGIES.map(st => (
                <button
                  key={st}
                  type="button"
                  className={`v2-pick-pill ${strategy === st ? 'active' : ''}`}
                  onClick={() => setStrategy(st)}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>

          {/* 4. 進場原因（最多 2 個） */}
          <div className="v2-field">
            <span>4. 進場原因（固定標籤，最多選 2 項）</span>
            <div className="v2-tag-picker">
              {JOURNAL_ENTRY_REASONS.map(r => (
                <button
                  key={r}
                  type="button"
                  className={`v2-pick-pill ${entryReasons.includes(r) ? 'active' : ''}`}
                  onClick={() => toggleEntryReason(r)}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>

          {/* 5. 進場價 / 出場價 / 張數 + 自動試算 7. 報酬率% */}
          <div className="v2-form-row-3">
            <label className="v2-field">
              <span>5. 進場價</span>
              <input
                type="number"
                step="0.05"
                value={entryPrice}
                onChange={e => setEntryPrice(e.target.value)}
                placeholder="例如 168.5"
                required
              />
            </label>
            <label className="v2-field">
              <span>{status === 'closed' ? '出場價' : '張數 (選填)'}</span>
              {status === 'closed' ? (
                <input
                  type="number"
                  step="0.05"
                  value={exitPrice}
                  onChange={e => setExitPrice(e.target.value)}
                  placeholder="例如 193.0"
                  required
                />
              ) : (
                <input
                  type="number"
                  step="0.1"
                  value={lots}
                  onChange={e => setLots(e.target.value)}
                  placeholder="例如 2"
                />
              )}
            </label>
            {status === 'closed' && (
              <div className="v2-field">
                <span>7. 淨報酬 (含稅費)</span>
                <div
                  className={`v2-calc-preview ${
                    previewReturnPct > 0 ? 'is-up' : previewReturnPct < 0 ? 'is-down' : ''
                  }`}
                >
                  {previewReturnPct !== null
                    ? `${previewReturnPct > 0 ? '+' : ''}${previewReturnPct}%`
                    : '--'}
                </div>
              </div>
            )}
          </div>

          {/* 6. 出場原因（結案時顯示） */}
          {status === 'closed' && (
            <div className="v2-field">
              <span>6. 出場原因（單選，自動統計虧損元兇）</span>
              <div className="v2-tag-picker">
                {JOURNAL_EXIT_REASONS.map(r => (
                  <button
                    key={r}
                    type="button"
                    className={`v2-pick-pill ${exitReason === r ? 'active' : ''}`}
                    onClick={() => setExitReason(r)}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* 8. 一句話復盤（限 40 字） */}
          <label className="v2-field">
            <span>8. 一句話復盤（{note.length}/40 字）</span>
            <input
              type="text"
              maxLength={40}
              value={note}
              onChange={e => setNote(e.target.value)}
              placeholder="例如：帶量突破嚴守5日線，順利抱住主升段"
            />
          </label>

          <div className="v2-modal-footer">
            {isEditing ? (
              <button
                type="button"
                className="v2-btn-danger-ghost"
                onClick={() => onDelete(initialDraft.id)}
              >
                刪除此筆
              </button>
            ) : (
              <span />
            )}
            <div className="v2-modal-footer-right">
              <button type="button" className="v2-btn-secondary" onClick={onClose}>
                取消
              </button>
              <button type="submit" className="v2-btn-primary">
                儲存紀錄
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

export default function TradeJournalView({
  trades,
  stockPriceMap,
  onOpenNewTrade,
  onEditTrade,
  onQuickCloseTrade,
  onJumpToStock,
  onExportCsv
}) {
  const [statusFilter, setStatusFilter] = useState('ALL'); // ALL | OPEN | CLOSED | WIN | LOSS
  const [strategyFilter, setStrategyFilter] = useState('ALL');

  const stats = useMemo(() => computeJournalReviewStats(trades), [trades]);

  const filteredTrades = useMemo(() => {
    return trades.filter(t => {
      if (statusFilter === 'OPEN' && t.status !== 'open') return false;
      if (statusFilter === 'CLOSED' && t.status !== 'closed') return false;
      if (statusFilter === 'WIN' && !(t.status === 'closed' && Number(t.returnPct) > 0)) return false;
      if (statusFilter === 'LOSS' && !(t.status === 'closed' && Number(t.returnPct) <= 0)) return false;
      if (strategyFilter !== 'ALL' && t.strategy !== strategyFilter) return false;
      return true;
    });
  }, [trades, statusFilter, strategyFilter]);

  return (
    <div className="v2-journal-page">
      {/* 1. 頂部 4 格自動復盤儀表板 */}
      <section className="v2-review-grid">
        <div className="v2-review-card">
          <div className="v2-review-label">勝率 / 總結案</div>
          <div className="v2-review-value">
            {stats.closedCount > 0 ? `${stats.winRate}%` : '--'}
          </div>
          <div className="v2-review-sub">
            結案 {stats.closedCount} 筆 · 持倉中 {stats.openCount} 筆
          </div>
        </div>

        <div className="v2-review-card">
          <div className="v2-review-label">賺賠比 (平均賺 / 平均賠)</div>
          <div className="v2-review-value">
            {stats.closedCount > 0 ? `${stats.rewardRiskRatio}x` : '--'}
          </div>
          <div className="v2-review-sub">
            <span className="is-up">+{stats.avgWinPct}%</span> /{' '}
            <span className="is-down">{stats.avgLossPct}%</span>
          </div>
        </div>

        <div className="v2-review-card">
          <div className="v2-review-label">最賺錢策略</div>
          <div className="v2-review-value sm">
            {stats.bestStrategy ? stats.bestStrategy.name : '待累積'}
          </div>
          <div className="v2-review-sub">
            {stats.bestStrategy
              ? `均報酬 ${stats.bestStrategy.avgPct > 0 ? '+' : ''}${stats.bestStrategy.avgPct}% (${stats.bestStrategy.count}筆)`
              : '結案後自動計算'}
          </div>
        </div>

        <div className="v2-review-card is-culprit">
          <div className="v2-review-label">最大虧損元兇</div>
          <div className="v2-review-value sm">
            {stats.topLossCulprit ? stats.topLossCulprit.reason : '尚無虧損單'}
          </div>
          <div className="v2-review-sub">
            {stats.topLossCulprit
              ? `出現 ${stats.topLossCulprit.count} 次 · 佔總虧損 ${stats.topLossCulprit.sharePct}%`
              : '維持紀律即可保持零漏財'}
          </div>
        </div>
      </section>

      {/* 2. 精簡篩選與新增工具列 */}
      <div className="v2-journal-toolbar">
        <div className="v2-range-pills">
          {[
            { id: 'ALL', label: `全部 (${trades.length})` },
            { id: 'OPEN', label: `持倉中 (${stats.openCount})` },
            { id: 'CLOSED', label: `已結案 (${stats.closedCount})` },
            { id: 'WIN', label: '獲利' },
            { id: 'LOSS', label: '虧損' }
          ].map(tab => (
            <button
              key={tab.id}
              type="button"
              className={`v2-pill-btn ${statusFilter === tab.id ? 'active' : ''}`}
              onClick={() => setStatusFilter(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="v2-journal-actions">
          <select
            className="v2-select"
            value={strategyFilter}
            onChange={e => setStrategyFilter(e.target.value)}
            aria-label="依策略篩選"
          >
            <option value="ALL">全部策略</option>
            {JOURNAL_STRATEGIES.map(st => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>
          <button type="button" className="v2-btn-secondary" onClick={onExportCsv}>
            匯出 CSV
          </button>
          <button type="button" className="v2-btn-primary" onClick={onOpenNewTrade}>
            ＋ 記一筆
          </button>
        </div>
      </div>

      {/* 3. 固定格式交易清單 */}
      {filteredTrades.length === 0 ? (
        <div className="v2-empty-journal">
          <p>目前沒有符合條件的交易紀錄</p>
          <span>從「選股」點進個股按「＋ 記一筆交易」，或直接按右上角「＋ 記一筆」開始累積復盤資料。</span>
        </div>
      ) : (
        <div className="v2-trade-list">
          {filteredTrades.map(t => {
            const liveInfo = stockPriceMap[t.code];
            const isOpen = t.status === 'open';
            const displayPct = isOpen
              ? liveInfo?.price
                ? calcNetReturnPct(t.entryPrice, liveInfo.price, true)
                : null
              : t.returnPct;
            const pctClass =
              displayPct > 0 ? 'is-up' : displayPct < 0 ? 'is-down' : 'is-flat';
            const netNtd =
              t.lots && (isOpen ? liveInfo?.price : t.exitPrice)
                ? calcNetProfitNtd(t.entryPrice, isOpen ? liveInfo.price : t.exitPrice, t.lots)
                : null;

            return (
              <article key={t.id} className={`v2-trade-card ${isOpen ? 'is-open-pos' : ''}`}>
                <div className="v2-trade-top">
                  <div className="v2-trade-title">
                    <button
                      type="button"
                      className="v2-trade-stock-link"
                      onClick={() => onJumpToStock(t.code)}
                    >
                      <strong>{t.name}</strong>
                      <span>{t.code}</span>
                    </button>
                    <span className={`v2-status-pill ${isOpen ? 'open' : 'closed'}`}>
                      {isOpen ? '持倉中' : '已結案'}
                    </span>
                    <span className="v2-strat-pill">{t.strategy}</span>
                  </div>

                  <div className="v2-trade-return-box">
                    <span className={`v2-trade-pct ${pctClass}`}>
                      {displayPct !== null
                        ? `${displayPct > 0 ? '+' : ''}${displayPct}%`
                        : '--'}
                    </span>
                    {netNtd !== null && (
                      <span className={`v2-trade-ntd ${pctClass}`}>
                        {netNtd > 0 ? '+' : ''}{netNtd.toLocaleString()}元
                      </span>
                    )}
                  </div>
                </div>

                <div className="v2-trade-meta-grid">
                  <div>
                    <span className="meta-k">日期</span>
                    <span className="meta-v">
                      {t.entryDate}
                      {t.exitDate ? ` → ${t.exitDate}` : ' → 持有中'}
                    </span>
                  </div>
                  <div>
                    <span className="meta-k">價位</span>
                    <span className="meta-v">
                      進 {t.entryPrice} →{' '}
                      {isOpen ? (liveInfo?.price ? `現 ${liveInfo.price}` : '--') : `出 ${t.exitPrice}`}
                    </span>
                  </div>
                  <div>
                    <span className="meta-k">進場原因</span>
                    <span className="meta-v">
                      {Array.isArray(t.entryReasons) && t.entryReasons.length > 0
                        ? t.entryReasons.join(' · ')
                        : '未標記'}
                    </span>
                  </div>
                  <div>
                    <span className="meta-k">出場原因</span>
                    <span className="meta-v">{t.exitReason || (isOpen ? '持有追蹤中' : '未標記')}</span>
                  </div>
                </div>

                <div className="v2-trade-bottom">
                  <p className="v2-trade-note">{t.note || '（無復盤備註）'}</p>
                  <div className="v2-trade-card-btns">
                    {isOpen && (
                      <button
                        type="button"
                        className="v2-btn-close-pos"
                        onClick={() => onQuickCloseTrade(t)}
                      >
                        結案平倉
                      </button>
                    )}
                    <button
                      type="button"
                      className="v2-btn-ghost"
                      onClick={() => onEditTrade(t)}
                    >
                      編輯
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
