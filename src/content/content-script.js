/* content-script.js — Astra · Древо Щит · v0.7.4
   Компактный входной оркестратор модулей (ui-utils, security-guards, ad-picker, adblock-static, adblock-smart, metrics).
*/
(() => {
  'use strict';
  const A = (window.AstraShield = window.AstraShield || {});
  if (A.orchestratorLoaded) return;
  A.orchestratorLoaded = true;

  const st = A.state;
  let adObserverStarted = false;

  async function injectNoScriptCspEarly() {
    try {
      if (!A.isContextValid()) return;
      const [{ config }, { userWhitelist = [] }] = await Promise.all([
        chrome.storage.sync.get('config'),
        chrome.storage.local.get('userWhitelist'),
      ]);
      if (!config || config.enabled === false) return;
      const host = (st.hostname || location.hostname || '').toLowerCase().replace(/^www\./, '');
      if (!host) return;
      if (userWhitelist.some((d) => host === d || host.endsWith('.' + d))) return;

      const overrides = config.siteOverrides || {};
      let blockJs = !!overrides[host]?.blockScripts;
      if (!blockJs) {
        const parts = host.split('.');
        for (let i = 1; i < parts.length - 1; i++) {
          const parent = parts.slice(i).join('.');
          if (overrides[parent] && typeof overrides[parent].blockScripts === 'boolean') {
            blockJs = overrides[parent].blockScripts;
            break;
          }
        }
      }
      if (blockJs && document.documentElement && !document.getElementById('astra-noscript-csp')) {
        const meta = document.createElement('meta');
        meta.id = 'astra-noscript-csp';
        meta.httpEquiv = 'Content-Security-Policy';
        meta.content = "script-src 'none'";
        document.documentElement.prepend(meta);
      }
    } catch {}
  }

  injectNoScriptCspEarly();

  function stripPingAttributes() {
    try {
      const nodes = document.querySelectorAll('a[ping], area[ping]');
      for (const el of nodes) {
        el.removeAttribute('ping');
      }
    } catch {}
  }

  function runAdblockPass() {
    stripPingAttributes();
    A.injectAdblockCSS();
    A.scanStaticCssHiddenAds();
    A.hideNativeAds();
    A.hideAdIframes();
    A.smartScanAds();
    A.analyzeDomAds();
    if (!adObserverStarted) {
      A.startAdObserver();
      adObserverStarted = true;
    }
  }
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'START_PICK') A.startPickMode({ fromContextMenu: !!msg.fromContextMenu });
    if (msg.type === 'USER_BASE_UPDATED') A.applyUserAdBase();
    if (msg.type === 'SHOW_PHISHING_WARNING') {
      A.renderPhishingOverlay(msg.host || st.hostname, msg.reasons || []);
    }
    if (msg.type === 'HIDE_PHISHING_WARNING') {
      A.hidePhishingOverlay();
    }
    return false;
  });

  if (A.isContextValid() && chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener(async (changes, area) => {
      if (area !== 'sync' || !changes.config) return;
      const cfg = await A.syncRuntimeCfg();
      if (!cfg.enabled || !cfg.modules.ads) {
        A.removeAdblockStyles();
      } else {
        runAdblockPass();
      }
      if (!cfg.enabled || !cfg.modules.phishing) {
        A.hidePhishingOverlay();
      }
    });
  }

  async function init() {
    try {
      if (A.isContextValid()) {
        const { userWhitelist = [] } = await chrome.storage.local.get('userWhitelist');
        const inUser = userWhitelist.some((d) => st.hostname === d || st.hostname.endsWith('.' + d));
        st.isWhitelisted = st.isWhitelisted || inUser;
      }
    } catch {}

    const cfg = await A.syncRuntimeCfg();

    if (cfg.enabled && cfg.modules.phishing && A.isContextValid()) {
      try {
        const res = await chrome.runtime.sendMessage({ type: 'GET_CURRENT_TAB_SECURITY', url: location.href });
        if (res?.isOfficialWhitelist) st.isOfficialWhitelist = true;
        if (res?.risk === 'danger') {
          A.renderPhishingOverlay(res.host || st.hostname, res.reasons || []);
        }
      } catch {}
    }

    if (!cfg.enabled) return;

    await A.applyUserAdBase();

    if (window.top === window.self) {
      if (cfg.modules.clickjacking) A.guardClickjacking();
      if (!st.isWhitelisted) A.checkHttpDowngrade();
      A.scheduleMetrics();
    }

    if (cfg.modules.ads) {
      runAdblockPass();
    }
    if (cfg.modules.phishing) {
      A.scanPagePhishingHeuristics();
    }

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => {
        if (A.state.runtimeCfg.modules.ads) {
          stripPingAttributes();
          A.analyzeDomAds();
        }
        if (A.state.runtimeCfg.modules.phishing) A.scanPagePhishingHeuristics();
      }, { once: true });
    }

    const debouncedHeuristics = A.debounce(() => {
      if (A.state.runtimeCfg.modules.phishing) A.scanPagePhishingHeuristics();
    }, 500);
    new MutationObserver(() => {
      if (A.state.runtimeCfg.modules.ads) {
        stripPingAttributes();
        A.analyzeDomAds();
      }
      debouncedHeuristics();
    }).observe(document.documentElement, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
