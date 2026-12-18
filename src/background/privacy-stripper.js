// privacy-stripper.js — Astra · Древо Щит · v0.7.4
// Сетевая очистка следящих параметров из URL (utm_*, fbclid, gclid, yclid, ysclid и др.),
// блокировка трекинг-маячков (a[ping] / navigator.sendBeacon) и скрытие внешнего Referer через DNR.

import { loadConfig, WHITELIST_DOMAINS } from '../shared/config.js';

export const PRIVACY_STRIPPER_ID_MIN = 30000;
export const PRIVACY_STRIPPER_ID_MAX = 30999;
export const PRIVACY_PING_BLOCK_RULE_ID = PRIVACY_STRIPPER_ID_MIN + 1;
export const PRIVACY_REFERER_TRIM_RULE_ID = PRIVACY_STRIPPER_ID_MIN + 2;

const TRACKING_QUERY_PARAMS = [
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id',
  'fbclid', 'gclid', 'dclid', 'msclkid',
  'yclid', 'ysclid', 'ymclid', '_openstat', 'etext',
  'mc_cid', 'mc_eid', 'igshid', 'si', 'ref_src', 'vero_id', 'wickedid',
];

const PAYMENT_AND_AUTH_SAFE_DOMAINS = [
  'yookassa.ru', 'robokassa.ru', 'cloudpayments.ru', 'pay.yandex.ru', 'sbp.nspk.ru',
  'oplata.tinkoff.ru', 'securepayments.sberbank.ru', '3ds.payment.ru',
  'esia.gosuslugi.ru', 'oauth.yandex.ru', 'https://vk.com', 'https://google.com',
];

function collectDisabledAdsHosts(siteOverrides) {
  if (!siteOverrides || typeof siteOverrides !== 'object') return [];
  const disabled = [];
  for (const [host, mods] of Object.entries(siteOverrides)) {
    if (mods && mods.ads === false) {
      const clean = String(host || '').toLowerCase().replace(/^www\./, '').trim();
      if (clean) disabled.push(clean);
    }
  }
  return disabled;
}

export async function syncPrivacyStripperRules(providedCfg = null) {
  try {
    const cfg = providedCfg || await loadConfig();
    const { userWhitelist = [] } = await chrome.storage.local.get('userWhitelist');
    const siteDisabled = collectDisabledAdsHosts(cfg.siteOverrides);
    const excludedDomains = Array.from(new Set([...WHITELIST_DOMAINS, ...userWhitelist, ...siteDisabled]))
      .map((d) => String(d || '').toLowerCase().replace(/^www\./, '').trim())
      .filter(Boolean);

    const refererSafeDomains = Array.from(new Set([...excludedDomains, ...PAYMENT_AND_AUTH_SAFE_DOMAINS]));

    const newRules = [];
    if (cfg.enabled && cfg.modules?.ads) {
      newRules.push({
        id: PRIVACY_STRIPPER_ID_MIN,
        priority: 30,
        action: {
          type: 'redirect',
          redirect: {
            transform: {
              queryTransform: {
                removeParams: TRACKING_QUERY_PARAMS,
              },
            },
          },
        },
        condition: {
          urlFilter: '*',
          excludedRequestDomains: excludedDomains,
          resourceTypes: ['main_frame', 'sub_frame', 'xmlhttprequest', 'ping'],
        },
      });

      newRules.push({
        id: PRIVACY_PING_BLOCK_RULE_ID,
        priority: 35,
        action: { type: 'block' },
        condition: {
          urlFilter: '*',
          excludedInitiatorDomains: excludedDomains,
          excludedRequestDomains: excludedDomains,
          resourceTypes: ['ping'],
        },
      });

      newRules.push({
        id: PRIVACY_REFERER_TRIM_RULE_ID,
        priority: 25,
        action: {
          type: 'modifyHeaders',
          requestHeaders: [
            { header: 'referer', operation: 'remove' },
          ],
        },
        condition: {
          urlFilter: '*',
          domainType: 'thirdParty',
          excludedInitiatorDomains: refererSafeDomains,
          excludedRequestDomains: refererSafeDomains,
          resourceTypes: ['main_frame', 'sub_frame', 'script', 'image', 'xmlhttprequest', 'other'],
        },
      });
    }

    const oldRules = await chrome.declarativeNetRequest.getDynamicRules();
    const toRemove = oldRules
      .filter((r) => r.id >= PRIVACY_STRIPPER_ID_MIN && r.id <= PRIVACY_STRIPPER_ID_MAX)
      .map((r) => r.id);

    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: toRemove,
      addRules: newRules,
    });
  } catch (e) {
    console.warn('[Astra] syncPrivacyStripperRules:', e.message);
  }
}
