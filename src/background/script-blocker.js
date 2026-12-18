// script-blocker.js — Astra · Древо Щит · v0.7.4
// Кроссбраузерная блокировка JavaScript на уровне сайта (Chromium DNR + CSP header / Gecko DNR + early meta CSP).

import { loadConfig, isHostInList } from '../shared/config.js';

const SCRIPT_BLOCK_ID_MIN = 20000;
const SCRIPT_BLOCK_ID_MAX = 29999;

function buildScriptRules(targetHosts, includeCspHeaders = true) {
  const rules = [];
  let nextId = SCRIPT_BLOCK_ID_MIN;

  for (const host of targetHosts) {
    rules.push({
      id: nextId++,
      priority: 90,
      action: { type: 'block' },
      condition: {
        initiatorDomains: [host],
        resourceTypes: ['script'],
      },
    });
    if (includeCspHeaders) {
      rules.push({
        id: nextId++,
        priority: 90,
        action: {
          type: 'modifyHeaders',
          responseHeaders: [
            { header: 'Content-Security-Policy', operation: 'set', value: "script-src 'none'" },
          ],
        },
        condition: {
          requestDomains: [host],
          resourceTypes: ['main_frame', 'sub_frame'],
        },
      });
    }
  }
  return rules;
}

export async function syncSiteScriptBlockingRules(providedCfg = null) {
  try {
    const cfg = providedCfg || await loadConfig();
    const { userWhitelist = [] } = await chrome.storage.local.get('userWhitelist');
    const overrides = cfg.siteOverrides || {};
    const targetHosts = [];

    if (cfg.enabled) {
      for (const [rawHost, mods] of Object.entries(overrides)) {
        const host = String(rawHost || '').toLowerCase().replace(/^www\./, '').trim();
        if (!host || !mods || typeof mods !== 'object') continue;
        if (mods.blockScripts === true && !isHostInList(host, userWhitelist)) {
          targetHosts.push(host);
          if (targetHosts.length >= 450) break;
        }
      }
    }

    const oldRules = await chrome.declarativeNetRequest.getDynamicRules();
    const toRemove = oldRules
      .filter((r) => r.id >= SCRIPT_BLOCK_ID_MIN && r.id <= SCRIPT_BLOCK_ID_MAX)
      .map((r) => r.id);

    try {
      await chrome.declarativeNetRequest.updateDynamicRules({
        removeRuleIds: toRemove,
        addRules: buildScriptRules(targetHosts, true),
      });
    } catch {
      await chrome.declarativeNetRequest.updateDynamicRules({
        removeRuleIds: toRemove,
        addRules: buildScriptRules(targetHosts, false),
      });
    }
  } catch (e) {
    console.warn('[Astra] syncSiteScriptBlockingRules:', e.message);
  }
}
