import React, { useState, useRef } from 'react';
import {
  DEFAULT_BROKER_PROXY_URL,
  getCustomBrokerProxyUrl
} from '../services/liveStockService';

export default function SettingsDrawer({
  isOpen,
  onClose,
  syncState,
  onSyncNow,
  themeMode,
  onChangeTheme,
  fontScale,
  onChangeFontScale,
  dataSourceConfig,
  onSaveDataSourceConfig,
  onExportJson,
  onImportJson
}) {
  const [proxyUrl, setProxyUrl] = useState(() => getCustomBrokerProxyUrl() || DEFAULT_BROKER_PROXY_URL);
  const [finmindToken, setFinmindToken] = useState(dataSourceConfig?.finmindToken || '');
  const [savedNotice, setSavedNotice] = useState('');
  const fileInputRef = useRef(null);

  if (!isOpen) return null;

  const handleSaveProxy = e => {
    e.preventDefault();
    try {
      const clean = proxyUrl.trim().replace(/\/+$/, '');
      if (clean) {
        localStorage.setItem('mainbuy_custom_broker_proxy', clean);
      } else {
        localStorage.removeItem('mainbuy_custom_broker_proxy');
      }
    } catch {
      // ignore
    }
    onSaveDataSourceConfig({
      ...dataSourceConfig,
      finmindToken: finmindToken.trim()
    });
    setSavedNotice('已儲存連線設定');
    setTimeout(() => setSavedNotice(''), 2000);
  };

  const handleImportFile = e => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = ev => {
      try {
        const parsed = JSON.parse(String(ev.target?.result || '[]'));
        if (Array.isArray(parsed)) {
          onImportJson(parsed);
        }
      } catch {
        // ignore invalid json
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <div className="v2-drawer-backdrop" onClick={onClose}>
      <aside className="v2-drawer" onClick={e => e.stopPropagation()}>
        <div className="v2-drawer-head">
          <h3>系統與資料設定</h3>
          <button type="button" className="v2-icon-btn" onClick={onClose} aria-label="關閉設定">
            ✕
          </button>
        </div>

        <div className="v2-drawer-body">
          {/* 資料同步狀態 */}
          <div className="v2-setting-block">
            <div className="v2-setting-title">官方資料同步</div>
            <div className="v2-sync-box">
              <div>
                <div className="v2-sync-date">
                  最新交易日：{syncState.latestDate || '載入中...'}
                </div>
                <div className="v2-sync-sub">
                  已載入 {syncState.syncedCount || 0} 檔 · 100% 證交所／櫃買／分點真實資料
                </div>
              </div>
              <button
                type="button"
                className="v2-btn-primary"
                onClick={onSyncNow}
                disabled={syncState.status === 'syncing'}
              >
                {syncState.status === 'syncing' ? '同步中...' : '立即同步'}
              </button>
            </div>
          </div>

          {/* 顯示偏好 */}
          <div className="v2-setting-block">
            <div className="v2-setting-title">顯示外觀</div>
            <div className="v2-setting-row">
              <span>深淺配色</span>
              <div className="v2-seg-toggle">
                <button
                  type="button"
                  className={themeMode === 'dark' ? 'active' : ''}
                  onClick={() => onChangeTheme('dark')}
                >
                  深炭黑
                </button>
                <button
                  type="button"
                  className={themeMode === 'light' ? 'active' : ''}
                  onClick={() => onChangeTheme('light')}
                >
                  極簡白
                </button>
              </div>
            </div>
            <div className="v2-setting-row">
              <span>閱讀字級</span>
              <div className="v2-seg-toggle">
                <button
                  type="button"
                  className={fontScale === 'standard' ? 'active' : ''}
                  onClick={() => onChangeFontScale('standard')}
                >
                  標準字級
                </button>
                <button
                  type="button"
                  className={fontScale === 'xlarge' ? 'active' : ''}
                  onClick={() => onChangeFontScale('xlarge')}
                >
                  特大字
                </button>
              </div>
            </div>
          </div>

          {/* 分點代理與資料源 */}
          <form className="v2-setting-block" onSubmit={handleSaveProxy}>
            <div className="v2-setting-title">Cloudflare Worker 分點代理</div>
            <label className="v2-field">
              <span>專屬代理網址</span>
              <input
                type="url"
                value={proxyUrl}
                onChange={e => setProxyUrl(e.target.value)}
                placeholder={DEFAULT_BROKER_PROXY_URL}
              />
            </label>
            <label className="v2-field">
              <span>FinMind Token（選填）</span>
              <input
                type="password"
                value={finmindToken}
                onChange={e => setFinmindToken(e.target.value)}
                placeholder="未填寫亦可直接使用公開資料"
              />
            </label>
            <div className="v2-setting-save-row">
              <button type="submit" className="v2-btn-secondary">
                儲存連線設定
              </button>
              {savedNotice && <span className="v2-saved-msg">{savedNotice}</span>}
            </div>
          </form>

          {/* 交易紀錄備份還原 */}
          <div className="v2-setting-block">
            <div className="v2-setting-title">交易紀錄本機備份</div>
            <p className="v2-setting-desc">
              交易紀錄保存在您的瀏覽器本機，更換裝置或清除快取前可匯出 JSON 備份。
            </p>
            <div className="v2-backup-btns">
              <button type="button" className="v2-btn-secondary" onClick={onExportJson}>
                匯出 JSON 備份
              </button>
              <button
                type="button"
                className="v2-btn-secondary"
                onClick={() => fileInputRef.current?.click()}
              >
                匯入 JSON 還原
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json"
                style={{ display: 'none' }}
                onChange={handleImportFile}
              />
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
}
