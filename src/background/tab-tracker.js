/* tab-tracker.js — Astra · Древо Щит · v0.7.4
   Учёт состояния вкладок, категоризация блокировок и антитрекинга в реальном времени (DNR + webRequest + DOM).
*/
import { Request } from '../../vendor/adblocker.bundle.js';
import {
  loadConfig, getHostname, WHITELIST_DOMAINS, isHostInList, resolveEffectiveModules
} from '../shared/config.js';
import { ESTIMATED_BYTES_BY_TYPE, bumpStats, recordTrafficSaved } from './stats.js';
import { getEngine, ID_RANGES } from './adblock-engine.js';
import {
  PRIVACY_STRIPPER_ID_MIN,
  PRIVACY_STRIPPER_ID_MAX,
  PRIVACY_PING_BLOCK_RULE_ID,
  PRIVACY_REFERER_TRIM_RULE_ID,
} from './privacy-stripper.js';

const SCRIPT_BLOCK_ID_MIN = 20000;
const SCRIPT_BLOCK_ID_MAX = 29999;

const tabState = new Map();
const tabAnalysis = new Map();
const seenRequestIds = new Set();

export function getTabState(tabId) {
  return tabState.get(tabId);
}

export function setTabState(tabId, state) {
  tabState.set(tabId, state);
}

export function clearTabData(tabId) {
  tabState.delete(tabId);
  tabAnalysis.delete(tabId);
  chrome.storage.session.remove(`metrics_${tabId}`).catch(() => {});
}

export function resetTabAnalysis(tabId) {
  tabAnalysis.delete(tabId);
}

export function getTabAnalysis(tabId) {
  const base = tabAnalysis.get(tabId) || { requests: [], domBlocks: [] };
  const summary = { ads: 0, trackers: 0, scripts: 0, cleaned: 0 };
  for (const r of base.requests) {
    if (r.category === 'script') summary.scripts += 1;
    else if (r.category === 'privacy') summary.cleaned += 1;
    else if (r.category === 'tracker') summary.trackers += 1;
    else summary.ads += 1;
  }
  return { requests: base.requests, domBlocks: base.domBlocks, summary };
}

export async function getEffectiveModulesForHost(cfg, host) {
  const { userWhitelist = [] } = await chrome.storage.local.get('userWhitelist');
  const isWhitelisted = isHostInList(host, userWhitelist) || isHostInList(host, WHITELIST_DOMAINS);
  return resolveEffectiveModules(cfg, host, isWhitelisted);
}

function classifyFilterCategory(url, type, filterLabel = '') {
  const label = String(filterLabel || '').toLowerCase();
  const u = String(url || '').toLowerCase();
  if (label.includes('очистка url') || label.includes('removeparam') || label.includes('referer')) return 'privacy';
  if (type === 'script' && (label.includes('блокировка js') || label.includes('script-blocker'))) return 'script';
  if (
    type === 'ping' ||
    label.includes('трекер') || label.includes('tracker') || label.includes('privacy') ||
    label.includes('маяч') || label.includes('beacon') ||
    u.includes('analytics') || u.includes('metric') || u.includes('metrika') ||
    u.includes('telemetry') || u.includes('pixel') || u.includes('collect')
  ) {
    return 'tracker';
  }
  return 'ad';
}
function recordBlockedRequest(tabId, url, type, filterLabel, requestId = '', forcedCategory = '') {
  if (!tabId || tabId < 0 || !url) return;
  if (requestId) {
    const dedupKey = `${tabId}:${requestId}`;
    if (seenRequestIds.has(dedupKey)) return;
    seenRequestIds.add(dedupKey);
    if (seenRequestIds.size > 4000) {
      const firstKey = seenRequestIds.values().next().value;
      if (firstKey) seenRequestIds.delete(firstKey);
    }
  }

  const data = tabAnalysis.get(tabId) || { requests: [], domBlocks: [] };
  if (data.requests.some((r) => r.url === url && r.filter === filterLabel)) return;

  const category = forcedCategory || classifyFilterCategory(url, type, filterLabel);
  data.requests.push({
    url,
    type: type || 'other',
    category,
    filter: filterLabel,
  });
  if (data.requests.length > 150) data.requests.shift();
  tabAnalysis.set(tabId, data);

  if (category !== 'privacy') {
    const estBytes = ESTIMATED_BYTES_BY_TYPE[type] || ESTIMATED_BYTES_BY_TYPE.other;
    recordTrafficSaved(estBytes, 1, 0);
  }
  bumpStats(1, false);
}

export function recordDomBlocks(tabId, blocks = []) {
  if (!tabId || !Array.isArray(blocks) || blocks.length === 0) return;
  const data = tabAnalysis.get(tabId) || { requests: [], domBlocks: [] };
  let newlyAdded = 0;

  for (const b of blocks) {
    if (!b || !b.selector) continue;
    if (!data.domBlocks.some((ex) => ex.selector === b.selector)) {
      data.domBlocks.push(b);
      newlyAdded++;
      if (data.domBlocks.length > 100) data.domBlocks.shift();
    }
  }

  if (newlyAdded > 0) {
    recordTrafficSaved(newlyAdded * 18000, 0, newlyAdded);
    bumpStats(newlyAdded, false);
  }
  tabAnalysis.set(tabId, data);
}

function describeDnrRule(rule) {
  if (!rule) return { label: 'DNR · Фильтр рекламы', category: 'ad' };
  if (rule.rulesetId === '_dynamic') {
    if (rule.ruleId === PRIVACY_PING_BLOCK_RULE_ID) {
      return { label: 'DNR · Блокировка трекинг-маячка (ping / beacon)', category: 'tracker' };
    }
    if (rule.ruleId === PRIVACY_REFERER_TRIM_RULE_ID) {
      return { label: 'DNR · Скрытие внешнего Referer', category: 'privacy' };
    }
    if (rule.ruleId >= PRIVACY_STRIPPER_ID_MIN && rule.ruleId <= PRIVACY_STRIPPER_ID_MAX) {
      return { label: 'DNR · Очистка URL от трекер-меток', category: 'privacy' };
    }
    if (rule.ruleId >= SCRIPT_BLOCK_ID_MIN && rule.ruleId <= SCRIPT_BLOCK_ID_MAX) {
      return { label: 'DNR · Блокировка JS на сайте', category: 'script' };
    }
    if (rule.ruleId >= ID_RANGES.URL_PATTERNS.min && rule.ruleId <= ID_RANGES.URL_PATTERNS.max) {
      return { label: `DNR · Паттерн трекера #${rule.ruleId}`, category: 'tracker' };
    }
    if (rule.ruleId >= ID_RANGES.HARDCODED.min && rule.ruleId <= ID_RANGES.HARDCODED.max) {
      return { label: `DNR · Рекламная сеть #${rule.ruleId}`, category: 'ad' };
    }
  } else if (rule.rulesetId) {
    return { label: `DNR · Встроенный фильтр #${rule.ruleId}`, category: '' };
  }
  return { label: `DNR · База фильтров #${rule.ruleId}`, category: '' };
}
export function initTabRequestTracking() {
  try {
    chrome.declarativeNetRequest.setExtensionActionOptions?.({
      displayActionCountAsBadgeText: false,
    }).catch(() => {});
  } catch {}

  if (chrome.declarativeNetRequest.onRuleMatchedDebug) {
    chrome.declarativeNetRequest.onRuleMatchedDebug.addListener((info) => {
      const { request, rule } = info || {};
      if (!request || request.tabId < 0 || !rule) return;
      if (
        rule.rulesetId === '_dynamic' &&
        rule.ruleId >= ID_RANGES.USER_BLOCKLIST.min &&
        rule.ruleId <= ID_RANGES.USER_BLOCKLIST.max
      ) {
        return;
      }
      const desc = describeDnrRule(rule);
      recordBlockedRequest(
        request.tabId,
        request.url,
        request.type,
        desc.label,
        request.requestId || '',
        desc.category
      );
    });
  }

  chrome.webRequest.onBeforeRequest.addListener(
    async (details) => {
      if (details.tabId < 0) return;
      try {
        const cfg = await loadConfig();
        const sourceHost = getHostname(details.initiator || details.documentUrl || '');
        const eff = await getEffectiveModulesForHost(cfg, sourceHost);
        if (!cfg.enabled) return;

        if (details.type === 'script' && eff.blockScripts) {
          recordBlockedRequest(
            details.tabId,
            details.url,
            details.type,
            'Блокировка JS на сайте',
            details.requestId || '',
            'script'
          );
          return;
        }

        if (!eff.ads) return;
        const eng = await getEngine();
        const req = Request.fromRawDetails({
          type: details.type,
          url: details.url,
          sourceUrl: details.initiator || '',
        });

        const { match } = eng.match(req);
        if (match) {
          recordBlockedRequest(
            details.tabId,
            details.url,
            details.type,
            match.toString(),
            details.requestId || ''
          );
        }
      } catch {}
    },
    { urls: ['<all_urls>'] }
  );
}
