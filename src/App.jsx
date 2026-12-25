import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { generateStockDataset } from './data/mockStocks';
import {
  fetchOfficialStockData,
  fetchPrebuiltCloudSnapshot,
  hydrateStockBrokerSeries,
  loadCachedStocksFromStorage,
  saveStockToLocalCache
} from './services/liveStockService';
import {
  STRATEGY_META,
  computeStockSignals,
  scanStocksByStrategy
} from './services/strategyEngine';
import { runBigDataBacktest } from './services/backtestEngine';
import {
  loadTradesFromStorage,
  saveTradesToStorage,
  exportTradesToCsv,
  getTodayDateStr
} from './services/journalService';
import { useIsMobile } from './hooks/useIsMobile';
import StockDecisionPanel from './components/StockDecisionPanel';
import StrategyBacktestView from './components/StrategyBacktestView';
import TradeJournalView, { TradeEntryModal } from './components/TradeJournalView';
import SettingsDrawer from './components/SettingsDrawer';

function fmtShortDate(dateStr) {
  if (!dateStr) return '--';
  const clean = String(dateStr).replace(/-/g, '/');
  const parts = clean.split('/');
  if (parts.length === 3) return `${parts[1]}/${parts[2]}`;
  return clean;
}

function downloadBlob(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export default function App() {
  const isMobile = useIsMobile(900);

  // 初始化載入本機快取 + 基準股池（0秒瞬開）
  const [stocks, setStocks] = useState(() => {
    const base = generateStockDataset();
    const cachedMap = loadCachedStocksFromStorage();
    const baseCodes = new Set(base.map(s => s.code));
    const merged = base.map(s =>
      cachedMap[s.code] ? hydrateStockBrokerSeries({ ...s, ...cachedMap[s.code] }) : s
    );
    Object.values(cachedMap).forEach(cs => {
      if (cs?.code && !baseCodes.has(cs.code) && Array.isArray(cs.kline)) {
        merged.unshift(hydrateStockBrokerSeries(cs));
      }
    });
    return merged;
  });

  // 三大核心主分頁：'screener' (選股) | 'backtest' (回測) | 'journal' (交易紀錄)
  const [taiex, setTaiex] = useState(null);
  const [activeTab, setActiveTab] = useState('screener');
  const [activeStrategy, setActiveStrategy] = useState('bollSqueeze');
  const [selectedCode, setSelectedCode] = useState('');
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);

  // K 線歷史訊號進出點位標示開關（持久化於 localStorage）
  const [showSignalMarkers, setShowSignalMarkers] = useState(() => {
    try {
      const saved = localStorage.getItem('mainbuy_show_signal_markers');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });

  const handleToggleSignalMarkers = useCallback(() => {
    setShowSignalMarkers(prev => {
      const next = !prev;
      try {
        localStorage.setItem('mainbuy_show_signal_markers', String(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  // 搜尋任意台股代號／股名
  const [searchText, setSearchText] = useState('');
  const [isSearchingStock, setIsSearchingStock] = useState(false);

  // 交易紀錄（本機持久化）
  const [trades, setTrades] = useState(() => loadTradesFromStorage());
  const [tradeModalDraft, setTradeModalDraft] = useState(null);

  // 設定抽屜與偏好
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [themeMode, setThemeMode] = useState(() => {
    try {
      return localStorage.getItem('mainbuy_theme_mode') || 'dark';
    } catch {
      return 'dark';
    }
  });
  const [fontScale, setFontScale] = useState(() => {
    try {
      return localStorage.getItem('mainbuy_font_scale') || 'standard';
    } catch {
      return 'standard';
    }
  });
  const [dataSourceConfig, setDataSourceConfig] = useState(() => {
    try {
      const saved = localStorage.getItem('chipflow_datasource_config');
      return saved ? JSON.parse(saved) : { mode: 'live', finmindToken: '', refreshInterval: 5 };
    } catch {
      return { mode: 'live', finmindToken: '', refreshInterval: 5 };
    }
  });

  const [syncState, setSyncState] = useState({
    status: 'idle',
    syncedCount: 0,
    latestDate: ''
  });
  const [isRefreshingStock, setIsRefreshingStock] = useState(false);
  const [toastMsg, setToastMsg] = useState('');

  // 手機下拉更新
  const [pullDistance, setPullDistance] = useState(0);
  const [isPullRefreshing, setIsPullRefreshing] = useState(false);
  const pullStartRef = useRef({ x: 0, y: 0, active: false });

  const showToast = useCallback(msg => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(''), 2400);
  }, []);

  // 套用主題與字級到 documentElement
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', themeMode);
    try {
      localStorage.setItem('mainbuy_theme_mode', themeMode);
    } catch {
      // ignore
    }
  }, [themeMode]);

  useEffect(() => {
    document.documentElement.setAttribute('data-font-scale', fontScale);
    try {
      localStorage.setItem('mainbuy_font_scale', fontScale);
    } catch {
      // ignore
    }
  }, [fontScale]);

  // 雲端快照同步
  const syncCloudSnapshot = useCallback(async () => {
    setSyncState(prev => ({ ...prev, status: 'syncing' }));
    try {
      const snapshot = await fetchPrebuiltCloudSnapshot();
      if (snapshot && Array.isArray(snapshot.stocks) && snapshot.stocks.length > 0) {
        setStocks(snapshot.stocks);
        if (snapshot.taiex) setTaiex(snapshot.taiex);
        setSyncState({
          status: 'synced',
          syncedCount: snapshot.stocks.length,
          latestDate: snapshot.latestDate || ''
        });
        return true;
      }
    } catch {
      // ignore
    }
    setSyncState(prev => ({ ...prev, status: 'synced' }));
    return false;
  }, []);

  useEffect(() => {
    syncCloudSnapshot();
  }, [syncCloudSnapshot]);

  // 同步單一股票（含真實分點日報表）
  const handleRefreshStock = useCallback(
    async code => {
      if (!code || isRefreshingStock) return null;
      setIsRefreshingStock(true);
      try {
        const existing = stocks.find(s => s.code === code) || null;
        const updated = await fetchOfficialStockData(
          code,
          existing,
          dataSourceConfig.finmindToken,
          true
        );
        if (updated) {
          saveStockToLocalCache(updated);
          setStocks(prev => {
            const exists = prev.some(s => s.code === code);
            return exists ? prev.map(s => (s.code === code ? updated : s)) : [updated, ...prev];
          });
          showToast(`已更新 ${updated.code} ${updated.name} 最新股價與分點`);
          return updated;
        }
      } catch {
        showToast('更新失敗，請稍後再試');
      } finally {
        setIsRefreshingStock(false);
      }
      return null;
    },
    [stocks, isRefreshingStock, dataSourceConfig.finmindToken, showToast]
  );

  // 手機下拉更新手勢
  useEffect(() => {
    if (!isMobile || isSettingsOpen || tradeModalDraft) return undefined;
    const onTouchStart = e => {
      if (window.scrollY > 4 || isPullRefreshing) {
        pullStartRef.current.active = false;
        return;
      }
      if (e.target?.closest?.('.kline-interactive-area, .v2-modal-backdrop, .v2-drawer-backdrop')) {
        pullStartRef.current.active = false;
        return;
      }
      const t = e.touches[0];
      if (!t) return;
      pullStartRef.current = { x: t.clientX, y: t.clientY, active: true };
    };
    const onTouchMove = e => {
      if (!pullStartRef.current.active || isPullRefreshing) return;
      const t = e.touches[0];
      if (!t) return;
      const dy = t.clientY - pullStartRef.current.y;
      const dx = t.clientX - pullStartRef.current.x;
      if (dy <= 0 || Math.abs(dx) > dy) {
        setPullDistance(0);
        return;
      }
      setPullDistance(Math.min(72, Math.round(dy * 0.45)));
    };
    const onTouchEnd = async () => {
      if (!pullStartRef.current.active) return;
      pullStartRef.current.active = false;
      if (pullDistance >= 52 && !isPullRefreshing) {
        setIsPullRefreshing(true);
        await syncCloudSnapshot();
        showToast('已同步最新官方資料');
        setIsPullRefreshing(false);
      }
      setPullDistance(0);
    };
    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    window.addEventListener('touchend', onTouchEnd);
    return () => {
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
    };
  }, [isMobile, isSettingsOpen, tradeModalDraft, isPullRefreshing, pullDistance, syncCloudSnapshot, showToast]);

  // 4 大數據驗證策略掃描結果（快取計算，切換秒回應）
  const strategyResults = useMemo(() => {
    return {
      bollSqueeze: scanStocksByStrategy(stocks, 'bollSqueeze', taiex),
      tripleWind: scanStocksByStrategy(stocks, 'tripleWind', taiex),
      leader60: scanStocksByStrategy(stocks, 'leader60', taiex),
      warrantHedge: scanStocksByStrategy(stocks, 'warrantHedge', taiex)
    };
  }, [stocks, taiex]);

  const activeList = strategyResults[activeStrategy] || [];
  const activeStrategyInfo = STRATEGY_META.find(s => s.id === activeStrategy) || STRATEGY_META[0];

  // 預設自動選中該策略第一檔股票（桌面版）
  useEffect(() => {
    if (!selectedCode && activeList.length > 0) {
      setSelectedCode(activeList[0].stock.code);
    }
  }, [activeList, selectedCode]);

  const stockPriceMap = useMemo(() => {
    const map = {};
    stocks.forEach(s => {
      if (s?.code) {
        map[s.code] = { name: s.name, price: Number(s.price || 0) };
      }
    });
    return map;
  }, [stocks]);

  const selectedStock = useMemo(() => {
    if (selectedCode) {
      const found = stocks.find(s => s.code === selectedCode);
      if (found) return found;
    }
    return activeList[0]?.stock || stocks[0] || null;
  }, [stocks, selectedCode, activeList]);

  const selectedSignal = useMemo(
    () => (selectedStock ? computeStockSignals(selectedStock, activeStrategy, taiex) : null),
    [selectedStock, activeStrategy, taiex]
  );

  // 選擇股票：若該股為精簡全市場股（尚無真實分點與完整243日K線），自動背景補抓
  const handleSelectStock = useCallback(
    stockObj => {
      if (!stockObj?.code) return;
      setSelectedCode(stockObj.code);
      if (isMobile) setMobileDetailOpen(true);
      if (!stockObj.hasRealBrokerReport || (stockObj.kline?.length || 0) < 40) {
        handleRefreshStock(stockObj.code);
      }
    },
    [isMobile, handleRefreshStock]
  );

  // 頂部快速查股（輸入代號或股名按 Enter）
  const handleQuickSearch = async e => {
    e.preventDefault();
    const q = searchText.trim();
    if (!q) return;

    const exact = stocks.find(
      s => s.code === q || s.name === q || s.code.includes(q) || (s.name && s.name.includes(q))
    );
    if (exact) {
      setActiveTab('screener');
      handleSelectStock(exact);
      setSearchText('');
      return;
    }

    if (/^\d{4,6}$/.test(q)) {
      setIsSearchingStock(true);
      const fetched = await handleRefreshStock(q);
      setIsSearchingStock(false);
      if (fetched) {
        setActiveTab('screener');
        setSelectedCode(fetched.code);
        if (isMobile) setMobileDetailOpen(true);
        setSearchText('');
      } else {
        showToast(`查無代號 ${q}`);
      }
    } else {
      showToast(`找不到「${q}」`);
    }
  };

  // 交易紀錄 CRUD
  const handleSaveTrade = tradeObj => {
    setTrades(prev => {
      const exists = prev.some(t => t.id === tradeObj.id);
      const next = exists ? prev.map(t => (t.id === tradeObj.id ? tradeObj : t)) : [tradeObj, ...prev];
      saveTradesToStorage(next);
      return next;
    });
    setTradeModalDraft(null);
    showToast('已儲存交易紀錄');
  };

  const handleDeleteTrade = id => {
    setTrades(prev => {
      const next = prev.filter(t => t.id !== id);
      saveTradesToStorage(next);
      return next;
    });
    setTradeModalDraft(null);
    showToast('已刪除該筆紀錄');
  };

  const handleQuickCloseTrade = trade => {
    const livePrice = stockPriceMap[trade.code]?.price || '';
    setTradeModalDraft({
      ...trade,
      status: 'closed',
      exitDate: getTodayDateStr(),
      exitPrice: livePrice
    });
  };

  const handleExportCsv = () => {
    const csv = exportTradesToCsv(trades);
    downloadBlob(csv, `mainbuy-trades-${getTodayDateStr().replace(/\//g, '')}.csv`, 'text/csv;charset=utf-8;');
    showToast('已匯出交易紀錄 CSV');
  };

  const handleExportJson = () => {
    downloadBlob(
      JSON.stringify(trades, null, 2),
      `mainbuy-trades-${getTodayDateStr().replace(/\//g, '')}.json`,
      'application/json'
    );
    showToast('已匯出 JSON 備份');
  };

  const handleImportJson = importedList => {
    setTrades(importedList);
    saveTradesToStorage(importedList);
    showToast(`已還原 ${importedList.length} 筆交易紀錄`);
  };

  // 全市場大數據策略回測報告（含大盤多頭濾網與固定持有一週對照）
  const backtestReports = useMemo(() => runBigDataBacktest(stocks, taiex), [stocks, taiex]);
  const activeBacktest = backtestReports[activeStrategy] || null;

  const openPositionsCount = useMemo(
    () => trades.filter(t => t.status === 'open').length,
    [trades]
  );

  return (
    <div className="v2-app">
      {/* 手機下拉更新提示 */}
      {isMobile && (pullDistance > 8 || isPullRefreshing) && (
        <div className="v2-pull-indicator" style={{ height: isPullRefreshing ? 40 : pullDistance }}>
          {isPullRefreshing ? '正在同步最新官方資料...' : pullDistance >= 52 ? '放開立即更新' : '下拉更新資料'}
        </div>
      )}

      {/* 極簡頂部導覽列 */}
      <header className="v2-header">
        <div className="v2-header-left">
          <div className="v2-brand">
            <span className="v2-brand-dot" />
            <span className="v2-brand-name">MainBuy</span>
            <span className="v2-brand-ver">2.0</span>
          </div>

          {!isMobile && (
            <nav className="v2-main-nav" aria-label="主導覽">
              <button
                type="button"
                className={`v2-nav-tab ${activeTab === 'screener' ? 'active' : ''}`}
                onClick={() => setActiveTab('screener')}
              >
                選股
              </button>
              <button
                type="button"
                className={`v2-nav-tab ${activeTab === 'backtest' ? 'active' : ''}`}
                onClick={() => setActiveTab('backtest')}
              >
                回測
              </button>
              <button
                type="button"
                className={`v2-nav-tab ${activeTab === 'journal' ? 'active' : ''}`}
                onClick={() => setActiveTab('journal')}
              >
                交易紀錄
                {openPositionsCount > 0 && (
                  <span className="v2-nav-badge">{openPositionsCount}</span>
                )}
              </button>
            </nav>
          )}
        </div>

        <div className="v2-header-right">
          <form className="v2-search-form" onSubmit={handleQuickSearch}>
            <input
              type="text"
              value={searchText}
              onChange={e => setSearchText(e.target.value)}
              placeholder={isMobile ? '查代號' : '輸入台股代號或股名...'}
              disabled={isSearchingStock}
            />
          </form>

          <span className="v2-date-pill" title={`最新官方資料日期：${syncState.latestDate || '載入中'}`}>
            <i className={`v2-status-dot ${syncState.status === 'syncing' ? 'syncing' : ''}`} />
            {syncState.status === 'syncing'
              ? '同步中'
              : isMobile
              ? fmtShortDate(syncState.latestDate)
              : `最新 ${syncState.latestDate || '--'}`}
          </span>

          <button
            type="button"
            className="v2-icon-btn"
            onClick={() => setIsSettingsOpen(true)}
            aria-label="設定"
          >
            ⚙️
          </button>
        </div>
      </header>

      {/* 主內容區 */}
      <main className="v2-main">
        {activeTab === 'screener' ? (
          <div className={`v2-workspace ${isMobile && mobileDetailOpen ? 'mobile-detail-active' : ''}`}>
            {/* 左欄：4 大策略切換 + 極簡選股清單 */}
            <section className="v2-list-pane">
              <div className="v2-strategy-tabs" role="tablist" aria-label="短線策略切換">
                {STRATEGY_META.map(st => {
                  const cnt = (strategyResults[st.id] || []).length;
                  return (
                    <button
                      key={st.id}
                      type="button"
                      className={`v2-strategy-tab ${activeStrategy === st.id ? 'active' : ''}`}
                      onClick={() => {
                        setActiveStrategy(st.id);
                        const first = strategyResults[st.id]?.[0]?.stock?.code;
                        if (first && !isMobile) setSelectedCode(first);
                      }}
                    >
                      <span className="st-name">{isMobile ? st.shortName : st.name}</span>
                      <span className="st-cnt">{cnt}</span>
                    </button>
                  );
                })}
              </div>

              <div className="v2-strategy-brief">
                <div className="v2-brief-top">
                  <span>{activeStrategyInfo.horizon}</span>
                  {activeBacktest && activeBacktest.closedCount > 0 && (
                    <button
                      type="button"
                      className="v2-brief-bt-link"
                      onClick={() => setActiveTab('backtest')}
                    >
                      回測勝率 {activeBacktest.winRate}% · 期望 {activeBacktest.expectancyPct > 0 ? '+' : ''}
                      {activeBacktest.expectancyPct}% · 1週 {activeBacktest.oneWeek.expectancyPct > 0 ? '+' : ''}
                      {activeBacktest.oneWeek.expectancyPct}% →
                    </button>
                  )}
                </div>
                <span>{activeStrategyInfo.summary}</span>
              </div>

              <div className="v2-stock-list">
                {activeList.length === 0 ? (
                  <div className="v2-empty-list">
                    <p>今日無符合「{activeStrategyInfo.name}」嚴格條件的標的</p>
                    <span>大盤整理時屬正常現象，可切換其他策略或在頂部輸入任意代號查看個股燈號。</span>
                  </div>
                ) : (
                  activeList.slice(0, 60).map(({ stock, signal, strat }) => {
                    const isSelected = selectedStock?.code === stock.code;
                    const changeClass =
                      signal.changePct > 0 ? 'is-up' : signal.changePct < 0 ? 'is-down' : 'is-flat';
                    return (
                      <button
                        key={stock.code}
                        type="button"
                        className={`v2-stock-item ${isSelected ? 'active' : ''}`}
                        onClick={() => handleSelectStock(stock)}
                      >
                        <div className="v2-item-left">
                          <div className="v2-item-head">
                            <span className="v2-item-name">{stock.name}</span>
                            <span className="v2-item-code">{stock.code}</span>
                            <span
                              className="v2-mini-lamp"
                              style={{
                                backgroundColor: signal.lamp.bgColor,
                                color: signal.lamp.textColor,
                                borderColor: signal.lamp.borderColor
                              }}
                            >
                              <i style={{ backgroundColor: signal.lamp.dotColor }} />
                              {strat.tag || signal.lamp.label}
                            </span>
                          </div>
                          <div className="v2-item-reason">{strat.reason}</div>
                        </div>

                        <div className="v2-item-right">
                          <div className={`v2-item-price ${changeClass}`}>
                            {signal.close >= 100 ? signal.close.toFixed(1) : signal.close.toFixed(2)}
                          </div>
                          <div className={`v2-item-change ${changeClass}`}>
                            {signal.changePct > 0 ? '+' : ''}
                            {signal.changePct.toFixed(2)}%
                          </div>
                          <div className="v2-item-stop">
                            損 {signal.tradePlan.hardStopPrice}
                          </div>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </section>

            {/* 右欄（桌面版）／全螢幕（手機版）：個股燈號與停損停利決策面板 */}
            <section className="v2-detail-pane">
              <StockDecisionPanel
                stock={selectedStock}
                signal={selectedSignal}
                taiex={taiex}
                activeStrategyId={activeStrategy}
                activeStrategyName={activeStrategyInfo.name}
                showSignalMarkers={showSignalMarkers}
                onToggleSignalMarkers={handleToggleSignalMarkers}
                isMobile={isMobile}
                isRefreshingStock={isRefreshingStock}
                onBackMobile={() => setMobileDetailOpen(false)}
                onRefreshStock={handleRefreshStock}
                onOpenRecordTrade={draft => setTradeModalDraft(draft)}
              />
            </section>
          </div>
        ) : activeTab === 'backtest' ? (
          <StrategyBacktestView
            backtestReports={backtestReports}
            selectedStrategyId={activeStrategy}
            onSelectStrategy={setActiveStrategy}
            totalStocksScanned={stocks.length}
            onJumpToStockWithMarkers={(code, stratId) => {
              if (stratId) setActiveStrategy(stratId);
              setShowSignalMarkers(true);
              const target = stocks.find(s => s.code === code);
              setActiveTab('screener');
              if (target) {
                handleSelectStock(target);
              }
            }}
          />
        ) : (
          <TradeJournalView
            trades={trades}
            stockPriceMap={stockPriceMap}
            onOpenNewTrade={() => setTradeModalDraft({})}
            onEditTrade={t => setTradeModalDraft(t)}
            onQuickCloseTrade={handleQuickCloseTrade}
            onJumpToStock={code => {
              const target = stocks.find(s => s.code === code);
              setActiveTab('screener');
              if (target) {
                handleSelectStock(target);
              } else {
                handleRefreshStock(code).then(fetched => {
                  if (fetched) {
                    setSelectedCode(fetched.code);
                    if (isMobile) setMobileDetailOpen(true);
                  }
                });
              }
            }}
            onExportCsv={handleExportCsv}
          />
        )}
      </main>

      {/* 手機版極簡底部導覽列 */}
      {isMobile && !mobileDetailOpen && (
        <nav className="v2-mobile-tabbar v2-mobile-tabbar-3" aria-label="手機主選單">
          <button
            type="button"
            className={`v2-mobile-tab ${activeTab === 'screener' ? 'active' : ''}`}
            onClick={() => setActiveTab('screener')}
          >
            <span className="tab-ic">📊</span>
            <span>選股</span>
          </button>
          <button
            type="button"
            className={`v2-mobile-tab ${activeTab === 'backtest' ? 'active' : ''}`}
            onClick={() => setActiveTab('backtest')}
          >
            <span className="tab-ic">📈</span>
            <span>回測</span>
          </button>
          <button
            type="button"
            className={`v2-mobile-tab ${activeTab === 'journal' ? 'active' : ''}`}
            onClick={() => setActiveTab('journal')}
          >
            <span className="tab-ic">📝</span>
            <span>
              交易紀錄
              {openPositionsCount > 0 ? ` (${openPositionsCount})` : ''}
            </span>
          </button>
        </nav>
      )}

      {/* 交易紀錄新增／編輯彈窗 */}
      {tradeModalDraft !== null && (
        <TradeEntryModal
          initialDraft={tradeModalDraft}
          stockPriceMap={stockPriceMap}
          onSave={handleSaveTrade}
          onDelete={handleDeleteTrade}
          onClose={() => setTradeModalDraft(null)}
        />
      )}

      {/* 右上角設定抽屜 */}
      <SettingsDrawer
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        syncState={syncState}
        onSyncNow={syncCloudSnapshot}
        themeMode={themeMode}
        onChangeTheme={setThemeMode}
        fontScale={fontScale}
        onChangeFontScale={setFontScale}
        dataSourceConfig={dataSourceConfig}
        onSaveDataSourceConfig={cfg => {
          setDataSourceConfig(cfg);
          try {
            localStorage.setItem('chipflow_datasource_config', JSON.stringify(cfg));
          } catch {
            // ignore
          }
        }}
        onExportJson={handleExportJson}
        onImportJson={handleImportJson}
      />

      {/* 輕量 Toast */}
      {toastMsg && <div className="v2-toast">{toastMsg}</div>}
    </div>
  );
}
