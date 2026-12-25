import React, { useState, useEffect, useMemo } from 'react';
import KlineDecisionChart from './KlineDecisionChart';
import {
  fetchSingleBrokerHistoryFromPortal,
  expandCompactBrokerHistory
} from '../services/liveStockService';
import { simulateStockStrategy } from '../services/backtestEngine';
import { isStockKeyBroker, classifyBrokerAttributes } from '../data/mockStocks';

function fmtPrice(v) {
  if (!Number.isFinite(Number(v)) || Number(v) <= 0) return '--';
  const n = Number(v);
  return n >= 100 ? n.toFixed(1) : n.toFixed(2);
}

export default function StockDecisionPanel({
  stock,
  signal,
  activeStrategyId = 'tripleWind',
  activeStrategyName,
  showSignalMarkers = true,
  onToggleSignalMarkers,
  isMobile,
  isRefreshingStock,
  onBackMobile,
  onRefreshStock,
  onOpenRecordTrade
}) {
  const [subchartMode, setSubchartMode] = useState('volume');
  const [brokerSide, setBrokerSide] = useState('buyers'); // 'buyers' | 'sellers'
  const [brokerRange, setBrokerRange] = useState('1'); // '1' | '5'
  const [selectedBroker, setSelectedBroker] = useState(null);
  const [dynamicHistoryMap, setDynamicHistoryMap] = useState({});
  const [loadingBrokerKey, setLoadingBrokerKey] = useState('');

  const signalTrades = useMemo(
    () => (stock ? simulateStockStrategy(stock, activeStrategyId) : []),
    [stock, activeStrategyId]
  );

  // 切換股票時清空前一支股票的分點選擇狀態（防止跨股殘留）
  useEffect(() => {
    setSelectedBroker(null);
    setDynamicHistoryMap({});
    setLoadingBrokerKey('');
  }, [stock?.code]);

  const activeReport = useMemo(() => {
    const reports = stock?.realBrokerReports;
    if (!reports) return null;
    return reports[brokerRange] || reports['1'] || reports['5'] || null;
  }, [stock?.realBrokerReports, brokerRange]);

  const brokerList = useMemo(() => {
    if (!activeReport) return [];
    const list = brokerSide === 'buyers' ? activeReport.buyers : activeReport.sellers;
    return Array.isArray(list) ? list.slice(0, 15) : [];
  }, [activeReport, brokerSide]);

  const selectedBrokerHistory = useMemo(() => {
    if (!selectedBroker) return [];
    const cacheKey = `${stock?.code}_${selectedBroker.name}`;
    if (dynamicHistoryMap[cacheKey]) return dynamicHistoryMap[cacheKey];
    const cloudHist = stock?.realBrokerDailyHistory?.[selectedBroker.name];
    if (Array.isArray(cloudHist) && cloudHist.length > 0) {
      return expandCompactBrokerHistory(cloudHist, stock?.kline || []);
    }
    return [];
  }, [selectedBroker, dynamicHistoryMap, stock]);

  const handleSelectBroker = async broker => {
    setSelectedBroker(broker);
    setSubchartMode('broker');
    const cacheKey = `${stock?.code}_${broker.name}`;
    const hasCloud =
      Array.isArray(stock?.realBrokerDailyHistory?.[broker.name]) &&
      stock.realBrokerDailyHistory[broker.name].length > 0;
    if (hasCloud || dynamicHistoryMap[cacheKey] || !broker.zco0Path) return;

    setLoadingBrokerKey(cacheKey);
    try {
      const fetched = await fetchSingleBrokerHistoryFromPortal(broker.zco0Path, stock?.kline || []);
      if (Array.isArray(fetched) && fetched.length > 0) {
        setDynamicHistoryMap(prev => ({ ...prev, [cacheKey]: fetched }));
      }
    } catch {
      // ignore portal fetch error gracefully
    } finally {
      setLoadingBrokerKey('');
    }
  };

  if (!stock || !signal) {
    return (
      <div className="v2-empty-state">
        <p>請從左側清單選擇一檔股票查看進出場燈號與停損停利位置</p>
      </div>
    );
  }

  const { lamp, hc, tradePlan } = signal;
  const hcZoneLabel = hc >= 75 ? '過熱警戒（禁追高）' : hc <= 25 ? '低檔過冷區' : '健康推升區';
  const hcColor = hc >= 75 ? '#F97316' : hc <= 25 ? '#12B76A' : '#38BDF8';
  const priceChangeClass =
    signal.changePct > 0 ? 'is-up' : signal.changePct < 0 ? 'is-down' : 'is-flat';

  return (
    <div className="v2-decision-panel">
      {/* 頂部個股標頭 */}
      <div className="v2-panel-header">
        <div className="v2-panel-title-wrap">
          {isMobile && (
            <button type="button" className="v2-icon-btn" onClick={onBackMobile} aria-label="返回選股清單">
              ←
            </button>
          )}
          <div>
            <div className="v2-stock-title-row">
              <h2 className="v2-stock-name">{stock.name}</h2>
              <span className="v2-stock-code">{stock.code}</span>
              <span className="v2-stock-tag">{stock.market || '上市'}</span>
              {stock.industry && <span className="v2-stock-tag">{stock.industry}</span>}
            </div>
            <div className="v2-stock-price-row">
              <span className={`v2-big-price ${priceChangeClass}`}>{fmtPrice(signal.close)}</span>
              <span className={`v2-big-change ${priceChangeClass}`}>
                {signal.changePct > 0 ? '+' : ''}
                {Number(signal.changePct || 0).toFixed(2)}%
              </span>
              <span className="v2-sub-meta">量 {Math.round(signal.volume || 0).toLocaleString()} 張</span>
            </div>
          </div>
        </div>

        <div className="v2-panel-actions">
          <button
            type="button"
            className="v2-btn-secondary"
            onClick={() => onRefreshStock(stock.code)}
            disabled={isRefreshingStock}
          >
            {isRefreshingStock ? '更新中...' : '更新分點'}
          </button>
          <button
            type="button"
            className="v2-btn-primary"
            onClick={() =>
              onOpenRecordTrade({
                code: stock.code,
                name: stock.name,
                entryPrice: signal.close,
                strategy: activeStrategyName || '四維順風',
                suggestedReason:
                  signal.lampKey === 'deep_blue'
                    ? '🔵深藍燈共振'
                    : signal.strategies.bollSqueeze.matched
                    ? '📦布林壓縮2倍量'
                    : signal.strategies.warrantHedge.matched
                    ? '⚡權證避險大買'
                    : signal.strategies.keyBrokerDip.matched
                    ? '🎯關鍵分點回補'
                    : ''
              })
            }
          >
            ＋ 記一筆交易
          </button>
        </div>
      </div>

      {/* 1. 決策摘要卡：五色燈號 + HC 冷熱條 + 4 格停損停利價位 */}
      <section className="v2-summary-card">
        <div className="v2-lamp-hc-row">
          <div
            className="v2-lamp-badge-box"
            style={{
              backgroundColor: lamp.bgColor,
              borderColor: lamp.borderColor
            }}
          >
            <span className="v2-lamp-dot" style={{ backgroundColor: lamp.dotColor }} />
            <div>
              <div className="v2-lamp-title" style={{ color: lamp.textColor }}>
                {lamp.badge} · {lamp.label}
              </div>
              <div className="v2-lamp-action">{lamp.action}</div>
            </div>
          </div>

          <div className="v2-hc-meter">
            <div className="v2-hc-head">
              <span>HC 冷熱位階</span>
              <span style={{ color: hcColor }} className="v2-num-strong">
                {hc} · {hcZoneLabel}
              </span>
            </div>
            <div className="v2-hc-track">
              <div
                className="v2-hc-fill"
                style={{ width: `${hc}%`, backgroundColor: hcColor }}
              />
              <span className="v2-hc-tick" style={{ left: '25%' }} />
              <span className="v2-hc-tick" style={{ left: '75%' }} />
            </div>
            <div className="v2-hc-foot">
              <span>PL 位階 {signal.pl}</span>
              <span>月線乖離 {signal.biasMonth > 0 ? '+' : ''}{signal.biasMonth}%</span>
              <span>帶寬 {signal.bwPct}%</span>
            </div>
          </div>
        </div>

        {/* 4 格關鍵操作價位 */}
        <div className="v2-plan-grid">
          <div className="v2-plan-box">
            <div className="v2-plan-label">參考進場</div>
            <div className="v2-plan-value">{fmtPrice(tradePlan.entryPrice)}</div>
            <div className="v2-plan-sub">回測支撐 {fmtPrice(tradePlan.pullbackZone)}</div>
          </div>

          <div className="v2-plan-box is-stop">
            <div className="v2-plan-label">硬停損 (上限 -7%)</div>
            <div className="v2-plan-value is-down">{fmtPrice(tradePlan.hardStopPrice)}</div>
            <div className="v2-plan-sub">風險 {tradePlan.hardStopPct}%</div>
          </div>

          <div className="v2-plan-box is-tp">
            <div className="v2-plan-label">第一停利 (賣 1/3)</div>
            <div className="v2-plan-value is-up">{fmtPrice(tradePlan.takeProfit1Price)}</div>
            <div className="v2-plan-sub">
              +{tradePlan.takeProfit1Pct}% · 盈虧比 {tradePlan.riskRewardRatio}x
            </div>
          </div>

          <div className="v2-plan-box">
            <div className="v2-plan-label">{tradePlan.trailingDefenseLabel}</div>
            <div className="v2-plan-value">{fmtPrice(tradePlan.trailingDefensePrice)}</div>
            <div className="v2-plan-sub">破線結算尾單</div>
          </div>
        </div>

        {/* 進場執行提醒 + 關鍵籌碼標籤 */}
        <div className="v2-signal-pills-row">
          <span className="v2-info-chip">{tradePlan.entryModeHint}</span>
          <span className="v2-info-chip">
            主1日 {signal.main1 > 0 ? '+' : ''}{signal.main1}% / 主5日 {signal.main5 > 0 ? '+' : ''}{signal.main5}%
          </span>
          {signal.dealerHedgeAmtWan !== 0 && (
            <span className={`v2-info-chip ${signal.dealerHedgeAmtWan >= 500 ? 'highlight-up' : ''}`}>
              權證避險 {signal.dealerHedgeAmtWan > 0 ? '+' : ''}
              {signal.dealerHedgeAmtWan.toLocaleString()}萬
            </span>
          )}
          {signal.hasDayTradeWarning && (
            <span className="v2-info-chip highlight-warn">
              ⚠️ 隔日沖佔比 {signal.dayTradeShare}%（{signal.dayTradeNames.join('、')}）開高勿追
            </span>
          )}
        </div>
      </section>

      {/* 2. 乾淨 K 線與單一副圖（含可開關歷史訊號進出點位） */}
      <KlineDecisionChart
        stock={stock}
        signal={signal}
        signalTrades={signalTrades}
        showSignalMarkers={showSignalMarkers}
        onToggleSignalMarkers={onToggleSignalMarkers}
        activeStrategyName={activeStrategyName}
        selectedBrokerName={selectedBroker?.name || ''}
        selectedBrokerHistory={selectedBrokerHistory}
        subchartMode={subchartMode}
        onChangeSubchartMode={setSubchartMode}
        isMobile={isMobile}
      />

      {/* 3. 精簡籌碼與分點確認 */}
      <section className="v2-broker-card">
        <div className="v2-broker-header">
          <div className="v2-broker-title-group">
            <h3>籌碼與關鍵分點確認</h3>
            {signal.smartMoneyBrokers.length > 0 && (
              <span className="v2-smart-pill">
                🎯 低買高賣分點 {signal.smartMoneyBrokers.length} 家
              </span>
            )}
          </div>
          <div className="v2-broker-controls">
            <div className="v2-range-pills">
              <button
                type="button"
                className={`v2-pill-btn ${brokerSide === 'buyers' ? 'active is-up-tab' : ''}`}
                onClick={() => setBrokerSide('buyers')}
              >
                買超前15
              </button>
              <button
                type="button"
                className={`v2-pill-btn ${brokerSide === 'sellers' ? 'active is-down-tab' : ''}`}
                onClick={() => setBrokerSide('sellers')}
              >
                賣超前15
              </button>
            </div>
            <div className="v2-range-pills">
              <button
                type="button"
                className={`v2-pill-btn ${brokerRange === '1' ? 'active' : ''}`}
                onClick={() => setBrokerRange('1')}
              >
                1日
              </button>
              <button
                type="button"
                className={`v2-pill-btn ${brokerRange === '5' ? 'active' : ''}`}
                onClick={() => setBrokerRange('5')}
              >
                5日
              </button>
            </div>
          </div>
        </div>

        {/* 60日低買高賣神準分點清單 */}
        {signal.smartMoneyBrokers.length > 0 && (
          <div className="v2-smart-strip">
            {signal.smartMoneyBrokers.slice(0, 4).map(sb => (
              <button
                key={sb.name}
                type="button"
                className={`v2-smart-chip ${selectedBroker?.name === sb.name ? 'active' : ''}`}
                onClick={() => handleSelectBroker({ name: sb.name })}
              >
                <span>🎯 {sb.name}</span>
                <span className={sb.recent5Net >= 0 ? 'is-up' : 'is-down'}>
                  近5日 {sb.recent5Net > 0 ? '+' : ''}{Math.round(sb.recent5Net)}張
                </span>
              </button>
            ))}
          </div>
        )}

        {/* 前15名分點清單（點選直接聯動上方60日柱狀圖） */}
        {brokerList.length === 0 ? (
          <div className="v2-broker-empty">
            <span>尚無此股即時分點日報表</span>
            <button
              type="button"
              className="v2-btn-secondary"
              onClick={() => onRefreshStock(stock.code)}
              disabled={isRefreshingStock}
            >
              {isRefreshingStock ? '抓取中...' : '立即抓取真實分點'}
            </button>
          </div>
        ) : (
          <div className="v2-broker-list">
            {brokerList.map((b, idx) => {
              const net = Number(b.net ?? (Number(b.buy || 0) - Number(b.sell || 0)));
              const isSelected = selectedBroker?.name === b.name;
              const isTracked = isStockKeyBroker(stock.code, b.name);
              const attr = classifyBrokerAttributes(b.name, idx);
              const isLoadingThis = loadingBrokerKey === `${stock.code}_${b.name}`;
              return (
                <button
                  key={`${b.name}_${idx}`}
                  type="button"
                  className={`v2-broker-row ${isSelected ? 'active' : ''}`}
                  onClick={() => handleSelectBroker(b)}
                >
                  <span className="v2-broker-rank">{idx + 1}</span>
                  <span className="v2-broker-name">
                    {b.name}
                    {isTracked && <em className="v2-tag-mini key">關鍵</em>}
                    {attr.isDayTrade && <em className="v2-tag-mini dt">隔日沖</em>}
                    {isLoadingThis && <em className="v2-tag-mini">讀取中...</em>}
                  </span>
                  <span className="v2-broker-bs">
                    買 {Math.round(b.buy || 0).toLocaleString()} / 賣 {Math.round(b.sell || 0).toLocaleString()}
                  </span>
                  <span className={`v2-broker-net ${net >= 0 ? 'is-up' : 'is-down'}`}>
                    {net > 0 ? '+' : ''}{Math.round(net).toLocaleString()} 張
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
