// reputation.js — Astra · Древо Щит · v0.7.4
// Загрузка открытых баз фишинга/вредоносов через резервные CDN-зеркала (без ключей и дубликатов).

const u = (s) => s.replace(/\s+/g, "");

const FEEDS = [
  {
    name: "OpenPhish",
    isUrlList: true,
    mirrors: [
      u("https: / / openphish.com / feed.txt"),
      u("https: / / cdn.jsdelivr.net / gh / openphish / public_feed@main / feed.txt"),
    ],
  },
  {
    name: "Spam404",
    isUrlList: false,
    mirrors: [
      u("https: / / cdn.jsdelivr.net / gh / Spam404 / lists@master / main-blacklist.txt"),
      u("https: / / fastly.jsdelivr.net / gh / Spam404 / lists@master / main-blacklist.txt"),
      u("https: / / ://githubusercontent.com / Spam404 / lists / master / main-blacklist.txt"),
    ],
  },
  {
    name: "DigitalSide",
    isUrlList: false,
    mirrors: [
      u("https: / / cdn.jsdelivr.net / gh / davidonzo / Threat-Intel@master / lists / latestdomains.txt"),
      u("https: / / fastly.jsdelivr.net / gh / davidonzo / Threat-Intel@master / lists / latestdomains.txt"),
      u("https: / / ://githubusercontent.com / davidonzo / Threat-Intel / master / lists / latestdomains.txt"),
    ],
  },
  {
    name: "PhishingArmy",
    isUrlList: false,
    mirrors: [
      u("https: / / phishing.army / download / phishing_army_blocklist.txt"),
      u("https: / / cdn.jsdelivr.net / gh / mitchellkrogza / Phishing.Database@master / phishing-domains-ACTIVE.txt"),
      u("https: / / fastly.jsdelivr.net / gh / mitchellkrogza / Phishing.Database@master / phishing-domains-ACTIVE.txt"),
    ],
  },
  {
    name: "URLhaus",
    isUrlList: true,
    mirrors: [
      u("https: / / urlhaus.abuse.ch / downloads / text_online /"),
      u("https: / / cdn.jsdelivr.net / gh / stamparm / ipsum@master / levels / 3.txt"),
    ],
  },
];

const DOMAIN_RE = /^[a-z0-9.-]+\.[a-z]{2,}$/;
const MAX_FEED_HOSTS = 250000;

async function fetchFirstWorkingMirror(mirrors) {
  for (const url of mirrors) {
    try {
      const resp = await fetch(url, {
        signal: AbortSignal.timeout(20000),
        headers: { "User-Agent": "Astra-Browser-Extension/0.7.4" },
        cache: "no-store",
      });
      if (!resp.ok) continue;
      const text = await resp.text();
      if (text && text.length >= 80 && !/^\s*<!doctype\s+html/i.test(text) && !/^\s*<html/i.test(text)) {
        return text;
      }
    } catch {}
  }
  return null;
}
export async function fetchThreatFeeds() {
  const allHosts = new Set();
  let okSources = 0;

  for (const feed of FEEDS) {
    if (allHosts.size >= MAX_FEED_HOSTS) break;
    const text = await fetchFirstWorkingMirror(feed.mirrors);
    if (!text) {
      console.warn(`[Astra] Все зеркала фида ${feed.name} временно недоступны.`);
      continue;
    }

    okSources += 1;
    for (let line of text.split(/\r?\n/)) {
      if (allHosts.size >= MAX_FEED_HOSTS) break;
      line = line.trim();
      if (!line || line.startsWith('#') || line.startsWith('//') || line.startsWith('!')) continue;

      if (feed.isUrlList) {
        try {
          const parsed = new URL(line);
          const h = parsed.hostname.toLowerCase().replace(/^www\./, "");
          if (h && DOMAIN_RE.test(h)) allHosts.add(h);
        } catch {}
      } else {
        const cleanToken = line.split(/\s+/).at(0);
        const domain = cleanToken.split('/').at(0).toLowerCase().replace(/^www\./, "");
        if (domain && DOMAIN_RE.test(domain)) allHosts.add(domain);
      }
    }
  }

  return {
    hosts: Array.from(allHosts),
    okSources,
    totalSources: FEEDS.length,
  };
}

export function checkThreatFeed(host, feedCollection) {
  if (!host || !feedCollection) return false;
  const h = host.toLowerCase().replace(/^www\./, "");
  const isSet = feedCollection instanceof Set;
  const has = (d) => (isSet ? feedCollection.has(d) : Array.isArray(feedCollection) && feedCollection.includes(d));

  if (has(h)) return true;
  const parts = h.split('.');
  for (let i = 1; i < parts.length - 1; i++) {
    const parent = parts.slice(i).join('.');
    if (has(parent)) return true;
  }
  return false;
}

export function aggregateRisk({ brandSim, ageDays, threatListed }) {
  const reasons = [];
  let risk = "ok";

  if (brandSim && brandSim.matched && !brandSim.exact) {
    risk = "danger";
    reasons.push(brandSim.reason || `Домен похож на «${brandSim.target}»`);
  }
  if (threatListed) {
    risk = "danger";
    reasons.push("Домен найден в открытых базах фишинга");
  }
  if (ageDays !== undefined && ageDays !== null && ageDays < 30) {
    if (risk === "ok") risk = "warn";
    reasons.push(`Домен зарегистрирован ${ageDays} дн. назад`);
  }
  return { risk, reasons };
}
