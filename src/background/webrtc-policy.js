/* webrtc-policy.js — Astra · Древо Щит · v0.7.4
   Управление сетевой политикой браузера privacy.network.webRTCIPHandlingPolicy
   для предотвращения утечек локального и публичного IP на уровне сетевого стека.
*/
import { loadConfig } from '../shared/config.js';

function getWebrtcPolicySetting() {
  const api = globalThis.browser?.privacy?.network || globalThis.chrome?.privacy?.network;
  return api?.webRTCIPHandlingPolicy || null;
}

function callPrivacyMethod(setting, method, arg) {
  return new Promise((resolve) => {
    try {
      const res = setting[method](arg, () => {
        void chrome.runtime?.lastError;
        resolve();
      });
      if (res && typeof res.then === 'function') {
        res.then(resolve).catch(() => resolve());
      }
    } catch {
      resolve();
    }
  });
}

function getControlState(setting) {
  return new Promise((resolve) => {
    try {
      const res = setting.get({}, (details) => {
        void chrome.runtime?.lastError;
        resolve(details || null);
      });
      if (res && typeof res.then === 'function') {
        res.then(resolve).catch(() => resolve(null));
      }
    } catch {
      resolve(null);
    }
  });
}

export async function syncWebrtcNetworkPolicy(providedCfg = null) {
  const setting = getWebrtcPolicySetting();
  if (!setting) return false;

  const cfg = providedCfg || await loadConfig();
  const shouldEnforce = Boolean(cfg?.enabled && cfg?.modules?.webrtcShield);

  const state = await getControlState(setting);
  const loc = state?.levelOfControl;
  if (loc === 'not_controllable' || loc === 'controlled_by_other_extensions') {
    return false;
  }

  if (shouldEnforce) {
    if (state?.value !== 'disable_non_proxied_udp') {
      await callPrivacyMethod(setting, 'set', { value: 'disable_non_proxied_udp' });
    }
    return true;
  }

  if (loc === 'controlled_by_this_extension') {
    await callPrivacyMethod(setting, 'clear', {});
  }
  return false;
}
