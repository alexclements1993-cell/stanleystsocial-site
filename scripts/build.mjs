// Builds public/index.html from src/index.html.
// 1. If a podcast feed URL is set (site-config.json "feedUrl", or the FEED_URL
//    environment variable), fetches it and refreshes data/episodes.json.
// 2. Fills the template with the latest episodes, links and SEO data.
// Run: node scripts/build.mjs            (uses the feed if set)
//      node scripts/build.mjs --offline  (uses data/episodes.json as is)
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const p = (...parts) => path.join(root, ...parts);
const offline = process.argv.includes('--offline');
const feedFile = process.argv.find((a) => a.startsWith('--feed-file='))?.slice(12);

const config = JSON.parse(await readFile(p('site-config.json'), 'utf8'));
const feedUrl = process.env.FEED_URL || config.feedUrl;


// ---------- feed parsing ----------
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export function decode(s = '') {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m)
    .trim();
}
function tag(xml, name) {
  const m = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? decode(m[1]) : '';
}
function attr(xml, name, attribute) {
  const m = xml.match(new RegExp(`<${name}\\s[^>]*${attribute}="([^"]*)"`, 'i'));
  return m ? decode(m[1]) : '';
}

// The guest's name, when a title carries one as its own part:
// "Wyn Masters: Downhill's..." / "A Sports Director... | Sam Bewley" / "... w/ Matthew Keenan".
const HOSTS = /^(max gawn|luke plapp|lucas plapp|plappy|alex clements|campbell flakemore|cambo|max|alex|matt keenan|matthew keenan|keeno)$/i;
const NOT_NAMES = /\b(tour|giro|vuelta|stage|day|unpack|race|rankings|preview|review|recap|summer|weekend|worlds?|olympics?|uae|tdf|tt|social|club|cycling|psychology|lockdown|monaco|tokyo|desert|breakfast|podium|watts|data|season|year|future|interview|maillot|debut|team|classics?|sanremo|san|remo|roubaix|paris|nice|hangover|law|culture|evolution|patagonia|home|tweet|chaos|sorry|nats|strength|ever|update|performance|france|sense|the|my)\b/i;
export function guestOf(title) {
  const parts = title.split(/\s[|–—]\s|\s-\s|:\s|\bw\/\s|\bfeat\.\s|\bft\.\s/).map((x) => x.trim().replace(/^(dr\.?|sir)\s+/i, ''));
  // Two or three capitalised words; "de", "van", "der" and the like allowed between them (Koen de Kort).
  const name = /^[A-Z][\p{L}'’.-]+(?:\s(?:(?:de|van|der|den|di|da|le|la|du)\s)?[A-Z][\p{L}'’.-]+){1,2}$/u;
  return parts.find((x) => name.test(x) && !HOSTS.test(x) && !NOT_NAMES.test(x)) || '';
}

// News on Mondays, interviews on Wednesdays, daily race coverage.
export function kindOf(title, date) {
  if (/social club/i.test(title)) return 'Social Club';
  if (guestOf(title) || /\binterview\b/i.test(title)) return 'Interview';
  if (/\bstage \d+|race daily|rest day|recap|team sheet|unpack|\bday \d|preview|review|wash-?up|tour de france|\bgiro\b|vuelta|\btt\b|nationals|\bnats\b/i.test(title)) return 'Race Daily';
  const day = date instanceof Date && !isNaN(date) ? date.getUTCDay() : -1;
  // Wednesday is interview day, unless the title is about the hosts (Max, Alex) or a data/news show.
  if (day === 3 && !/\bmax\b|max[’']s|gawn|\balex\b|data file/i.test(title)) return 'Interview';
  return 'Social Club';
}

// Big text on the episode tile: the guest's name, else the show.
export function tileOf(title, kind) {
  return guestOf(title) || kind;
}

// Show notes as plain paragraphs: tags stripped, hosting-platform boilerplate and bare links dropped.
export function showNotes(html = '') {
  const text = decode(html
    .replace(/<\/(p|div|li|h\d)>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ''));
  return cleanNotes(text.split(/\n+/));
}
export function cleanNotes(lines = []) {
  return lines.map((t) => t.replace(/[\u200b-\u200d\ufeff]/g, '').replace(/\s+/g, ' ').trim())
    .filter((t) => t && !/support this podcast|anchor\.fm|podcasters\.spotify|send in a voice message|omnystudio|privacy information|^subscribe on\b|^follow (us|the show)\b|^https?:\/\/\S+$|^---+$/i.test(t))
    .slice(0, 12);
}
// itunes:duration is seconds ("3725") or a clock ("1:02:05" / "62:05").
export function minutesOf(d = '') {
  if (!d) return 0;
  const parts = String(d).split(':').map(Number);
  if (parts.some(isNaN)) return 0;
  const secs = parts.length === 1 ? parts[0] : parts.reduce((t, n) => t * 60 + n, 0);
  return Math.round(secs / 60);
}

export function parseFeed(xml) {
  const items = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || [];
  return items.map((item) => {
    const title = tag(item, 'title');
    const date = new Date(tag(item, 'pubDate'));
    const kind = kindOf(title, date);
    return {
      title,
      tile: tileOf(title, kind),
      kind,
      date: isNaN(date) ? '' : date.toISOString().slice(0, 10),
      url: tag(item, 'link') || attr(item, 'enclosure', 'url'),
      summary: showNotes(tag(item, 'description') || tag(item, 'itunes:summary') || tag(item, 'content:encoded')),
      minutes: minutesOf(tag(item, 'itunes:duration')),
      audio: attr(item, 'enclosure', 'url'),
    };
  }).filter((e) => e.title);
}

// YouTube: the channel's public feed lists its latest 15 videos. Each build adds any new ones to
// data/videos.json, so the list grows over time and write-ups pick up their video automatically.
export function parseYouTubeFeed(xml) {
  const entries = xml.match(/<entry>[\s\S]*?<\/entry>/gi) || [];
  return entries.map((e) => ({
    id: (e.match(/<yt:videoId>([\w-]{11})<\/yt:videoId>/) || [])[1],
    title: decode((e.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '').trim(),
    published: ((e.match(/<published>([^<]+)<\/published>/) || [])[1] || '').slice(0, 10),
    short: /\/shorts\//.test(e),
  })).filter((v) => v.id && v.title);
}

async function refreshVideos() {
  const file = p('data', 'videos.json');
  let saved = [];
  try { saved = JSON.parse(await readFile(file, 'utf8')); } catch { /* first run */ }
  const channel = config.youtubeChannelId;
  if (channel && !offline && !feedFile) {
    try {
      const res = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${channel}`);
      if (!res.ok) throw new Error(`YouTube feed returned ${res.status}`);
      const fresh = parseYouTubeFeed(await res.text());
      const known = new Set(saved.map((v) => v.id));
      const added = fresh.filter((v) => !known.has(v.id));
      if (added.length) {
        saved = [...added, ...saved];
        await writeFile(file, JSON.stringify(saved, null, 2) + '\n');
        console.log(`YouTube: ${added.length} new video(s)`);
      }
    } catch (err) { console.warn(`YouTube not updated (${err.message}); using saved videos.`); }
  }
  return saved;
}

// The full-length video for a write-up: its title names the guest and it isn't a Short.
// If there are several (clips), prefer the one whose title reads like the full interview.
export function videoFor(it, videos) {
  const names = [it.guest, ...(it.matchNames || [])].map((n) => n.toLowerCase());
  const hits = videos.filter((v) => !v.short && !/#shorts?\b/i.test(v.title) && names.some((n) => v.title.toLowerCase().includes(n)));
  return hits.find((v) => /interview|joins|sits down|\|/i.test(v.title)) || hits[0];
}

async function refreshEpisodes() {
  let xml;
  if (feedFile) xml = await readFile(feedFile, 'utf8');
  else if (feedUrl && !offline) {
    const res = await fetch(feedUrl, { headers: { 'user-agent': 'stanleystsocial.com site builder' } });
    if (!res.ok) throw new Error(`Feed returned ${res.status}`);
    xml = await res.text();
  } else return null;
  const episodes = parseFeed(xml); // keep every episode: the all-episodes page lists them all
  if (!episodes.length) throw new Error('Feed had no episodes');
  await writeFile(p('data', 'episodes.json'), JSON.stringify(episodes, null, 2) + '\n');
  return episodes;
}

// ---------- rendering ----------
const SITE_NAMES = ['Stanley Street Social', 'Stanley St Social', 'Stanley St. Social podcast'];

export const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtDate = (iso) => iso ? new Date(iso + 'T00:00:00Z').toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '';
const fmtMonth = (iso) => iso ? new Date(iso + 'T00:00:00Z').toLocaleDateString('en-AU', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : '';
export const slugify = (s) => s.toLowerCase().replace(/['’]/g, '').normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const ldJson = (data) => JSON.stringify(data).replace(/</g, '\\u003c');

// Fill {{KEY}} holes. Keys in `raw` are inserted as is (already-built HTML); the rest are escaped.
export function fill(template, values, raw = []) {
  return template.replace(/\{\{(\w+)\}\}/g, (m, key) => {
    if (!(key in values)) throw new Error(`No value for ${m}`);
    return raw.includes(key) ? String(values[key]) : esc(values[key]);
  });
}

async function loadInterviews() {
  const dir = p('data', 'interviews');
  let files = [];
  try { files = (await readdir(dir)).filter((f) => f.endsWith('.json')); } catch { return []; }
  const list = [];
  for (const f of files) {
    const it = JSON.parse(await readFile(path.join(dir, f), 'utf8'));
    for (const k of ['guest', 'headline', 'dek', 'description', 'sections']) {
      if (!it[k] || (Array.isArray(it[k]) && !it[k].length)) throw new Error(`${f}: missing "${k}"`);
    }
    it.slug ||= slugify(it.guest);
    it.sections.forEach((s, i) => { s.id ||= slugify(s.heading) || `part-${i + 1}`; });
    list.push(it);
  }
  return list.sort((a, b) => (b.recorded || '').localeCompare(a.recorded || ''));
}

// Find the feed episode for an interview: its title names the guest.
// Interview episodes first, so a news show that mentions the guest isn't picked.
const namesHit = (it, e) => [it.guest, ...(it.matchNames || [])].some((n) => e.title.toLowerCase().includes(n.toLowerCase()));
const matchEpisode = (it, episodes) =>
  episodes.find((e) => e.kind === 'Interview' && namesHit(it, e)) || episodes.find((e) => namesHit(it, e));
const interviewFor = (e, interviews) => interviews.find((it) =>
  [it.guest, ...(it.matchNames || [])].some((n) => e.title.toLowerCase().includes(n.toLowerCase())));

function card({ href, tile, meta, title }) {
  return `    <a class="ep" href="${esc(href)}">
      <div class="ep__tile" aria-hidden="true"><span class="display">${esc(tile)}</span></div>
      <div class="ep__body"><span class="ep__meta">${esc(meta)}</span><span class="ep__title">${esc(title)}</span></div>
    </a>`;
}

// Accepts a YouTube link in any common form, or a bare video id.
export function youtubeId(v = '') {
  const m = String(v).match(/(?:youtu\.be\/|[?&]v=|\/embed\/|\/shorts\/|\/live\/)([\w-]{11})/);
  if (m) return m[1];
  return /^[\w-]{11}$/.test(String(v).trim()) ? String(v).trim() : '';
}

function videoHtml(id, guest) {
  if (!id) return '';
  return `  <div class="video"><div class="video__frame"><iframe src="https://www.youtube-nocookie.com/embed/${esc(id)}" title="${esc(`Watch: ${guest} on Stanley St. Social`)}" loading="lazy" allow="accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe></div></div>`;
}

function sectionHtml(s) {
  const paras = s.paragraphs.map((t) => `        <p>${esc(t)}</p>`).join('\n');
  const quote = s.quote ? `\n        <blockquote class="pull"><p>${esc(s.quote.text)}</p><cite>${esc(s.quote.by)}</cite></blockquote>` : '';
  return `      <section id="${esc(s.id)}">\n        <h2>${esc(s.heading)}</h2>\n${paras}${quote}\n      </section>`;
}

async function writePage(rel, html) {
  const out = p('public', rel);
  await mkdir(path.dirname(out), { recursive: true });
  await writeFile(out, html);
}

// ---------- races and episode pages ----------
async function loadRaces() {
  let list = [];
  try { list = JSON.parse(await readFile(p('data', 'races.json'), 'utf8')); } catch { return []; }
  return list.map((r) => ({ ...r, re: new RegExp(r.match, 'i'), monthRe: r.monthMatch ? new RegExp(r.monthMatch, 'i') : null }));
}
// Which races an episode is about: its title (or a write-up's tags) names the race, or, for the
// Tour, it's a daily race show in July that doesn't belong to another race.
export function racesFor(e, races, it) {
  const text = [e.title, ...(it?.tags || [])].join(' | ');
  const named = races.filter((r) => r.re.test(text));
  const month = e.date ? Number(e.date.slice(5, 7)) : 0;
  for (const r of races) {
    if (named.includes(r) || !r.months?.includes(month) || !r.monthRe) continue;
    if (e.kind === 'Race Daily' && r.monthRe.test(e.title) && !races.some((o) => o !== r && o.re.test(text))) named.push(r);
  }
  return named;
}
// Short, stable web addresses for episodes: the first words of the title, with the date if two clash.
export function episodeSlugs(episodes) {
  const used = new Set();
  for (const e of [...episodes].sort((a, b) => (a.date || '').localeCompare(b.date || ''))) {
    let base = '';
    for (const w of slugify(e.title).split('-').filter(Boolean).slice(0, 9)) {
      if ((base + '-' + w).length > 70) break;
      base = base ? `${base}-${w}` : w;
    }
    base ||= 'episode';
    let slug = used.has(base) ? `${base}-${e.date || 'x'}` : base;
    for (let n = 2; used.has(slug); n++) slug = `${base}-${n}`;
    used.add(slug);
    e.slug = slug;
  }
}
// The YouTube upload of an episode: a full video posted within a day of it, with a similar title.
const STOP = new Set(['social', 'club', 'stage', 'recap', 'review', 'preview', 'tour', 'france', 'with', 'feat', 'that', 'this', 'from', 'what', 'your']);
const words = (t) => new Set(slugify(t).split('-').filter((w) => w.length > 3 && !STOP.has(w)));
// Pair episodes with their YouTube uploads by title words (and date, when YouTube gave us one).
// Each video goes to at most one episode, best match first.
export function assignVideos(episodes, videos, pinned = {}) {
  const map = new Map(); const used = new Set();
  for (const e of episodes) {
    const key = Object.keys(pinned).find((k) => k !== '_note' && e.title.startsWith(k));
    if (key && !used.has(pinned[key])) { map.set(e, pinned[key]); used.add(pinned[key]); }
  }
  const pairs = [];
  for (const e of episodes) {
    if (map.has(e)) continue;
    const mine = words(e.title);
    if (!mine.size) continue;
    for (const v of videos) {
      if (v.short || used.has(v.id)) continue;
      const theirs = words(v.title);
      const shared = [...theirs].filter((w) => mine.has(w)).length;
      const days = v.published && e.date ? Math.abs(Date.parse(v.published) - Date.parse(e.date)) / 864e5 : null;
      if (days !== null && days > 3) continue;
      if (v.after && (e.date || '') < v.after) continue;
      const ratio = shared / Math.min(mine.size, theirs.size || 1);
      if ((shared >= 2 && ratio >= 0.5) || (shared >= 3 && ratio >= 0.4)) pairs.push({ e, v, score: ratio + shared / 100 + (days !== null ? 1 : 0) });
      else if (days !== null && days <= 1.5 && shared >= 1) pairs.push({ e, v, score: 0.5 + shared / 100 });
    }
  }
  for (const { e, v } of pairs.sort((a, b) => b.score - a.score)) {
    if (map.has(e) || used.has(v.id)) continue;
    map.set(e, v.id); used.add(v.id);
  }
  return map;
}
const watchButton = (vid, data) => vid ? `        <a class="btn btn--ghost" href="https://www.youtube.com/watch?v=${vid}" rel="noopener" data-event="Watch click" ${data}>Watch on YouTube</a>` : '';
const metaCut = (t, n = 155) => t.length <= n ? t : t.slice(0, n - 1).replace(/\s+\S*$/, '') + '…';

async function build() {
  let episodes;
  try {
    episodes = await refreshEpisodes();
    if (episodes) console.log(`Feed: ${episodes.length} episodes`);
  } catch (err) {
    console.warn(`Feed not updated (${err.message}); using the saved episodes.`);
  }
  episodes ??= JSON.parse(await readFile(p('data', 'episodes.json'), 'utf8'));
  // Re-sort saved episodes with the current rules, so a rule change applies everywhere.
  for (const e of episodes) { e.kind = kindOf(e.title, new Date(e.date)); e.tile = tileOf(e.title, e.kind); e.summary = cleanNotes(e.summary); }
  const interviews = await loadInterviews();
  const videos = await refreshVideos();
  const races = await loadRaces();
  episodeSlugs(episodes);
  // Older uploads the YouTube feed no longer lists (it only gives the latest 15).
  try {
    for (const [id, title] of JSON.parse(await readFile(p('data', 'youtube-archive.json'), 'utf8')))
      if (!videos.some((v) => v.id === id)) videos.push({ id, title, short: false, after: '2026-03-01' }); // the channel's full uploads start in March 2026
  } catch {}
  let pinned = {};
  try { pinned = JSON.parse(await readFile(p('data', 'video-overrides.json'), 'utf8')); } catch {}
  const videoOf = assignVideos(episodes, videos, pinned);
  // An episode with a write-up is an interview: show the guest's name on its tile.
  for (const it of interviews) {
    const ep = matchEpisode(it, episodes);
    if (ep) { ep.kind = 'Interview'; ep.tile = it.guest; }
  }
  const links = config.links;
  const site = config.siteUrl;

  const layout = await readFile(p('src', 'layout.html'), 'utf8');
  // Changes whenever the CSS changes, so browsers don't keep a cached old copy.
  const cssVersion = createHash('sha1').update(await readFile(p('public', 'assets', 'styles.css'))).digest('hex').slice(0, 8);
  // Ticker: everyone who's been on the pod. Guests with a write-up link to it.
  const guestNames = [...new Set([
    ...interviews.map((i) => i.guest),
    ...episodes.filter((e) => e.kind === 'Interview' && e.tile !== e.kind).map((e) => e.tile),
    ...(config.pastGuests || []),
  ])];
  const tickerItems = (root) => '<b>On the pod:</b>&nbsp;' + guestNames.map((name) => {
    const it = interviews.find((i) => i.guest === name);
    return it ? `<a href="${root}interviews/${esc(it.slug)}/">${esc(name)}</a>` : `<span>${esc(name)}</span>`;
  }).join('<span class="ticker__sep" aria-hidden="true">/</span>');

  const organization = {
    '@type': 'Organization', '@id': `${site}/#org`, name: 'Stanley St. Social', alternateName: SITE_NAMES,
    url: `${site}/`, logo: `${site}/assets/logo.png`, email: 'stanleystsocial@gmail.com',
    sameAs: Object.entries(links).filter(([k, v]) => ['spotify', 'apple', 'youtube', 'instagram'].includes(k) && /^https?:/.test(v)).map(([, v]) => v),
  };

  // ---- links, analytics and search-engine tags shared by every page ----
  const isLive = (v) => /^https?:\/\//.test(v || '');
  const platforms = [['spotify', 'Spotify'], ['apple', 'Apple Podcasts'], ['youtube', 'YouTube'], ['instagram', 'Instagram']]
    .filter(([k]) => isLive(links[k]));
  const platformLink = ([k, label], arrow) =>
    `<a href="${esc(links[k])}" rel="noopener" data-event="Platform click" data-platform="${esc(label)}">${esc(label)}${arrow ? ' <span aria-hidden="true">↗</span>' : ''}</a>`;
  const analytics = config.analytics || {};
  const verify = config.searchVerification || {};
  const headExtra = (noindex) => [
    noindex ? '<meta name="robots" content="noindex">' : '',
    feedUrl ? `<link rel="alternate" type="application/rss+xml" title="Stanley St. Social podcast" href="${esc(feedUrl)}">` : '',
    verify.google ? `<meta name="google-site-verification" content="${esc(verify.google)}">` : '',
    verify.bing ? `<meta name="msvalidate.01" content="${esc(verify.bing)}">` : '',
    // Plausible: cookie-free, so no consent banner needed.
    analytics.plausibleDomain ? `<script defer data-domain="${esc(analytics.plausibleDomain)}" src="https://plausible.io/js/script.outbound-links.js"></script>\n<script>window.plausible=window.plausible||function(){(window.plausible.q=window.plausible.q||[]).push(arguments)}</script>` : '',
    // Google Analytics 4 (sets cookies: UK/EU visitors would need a consent banner).
    // Consent Mode: no analytics cookies until the visitor accepts (UK/EU rules). Until then Google
    // only gets cookieless pings, which it uses to model the traffic it can't see.
    analytics.ga4Id ? `<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}
var ssConsent=null;try{ssConsent=localStorage.getItem('ss-consent')}catch(e){}
gtag('consent','default',{analytics_storage:ssConsent==='yes'?'granted':'denied',ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied'});
gtag('js',new Date());gtag('config','${esc(analytics.ga4Id)}');</script>
<script async src="https://www.googletagmanager.com/gtag/js?id=${esc(analytics.ga4Id)}"></script>` : '',
  ].filter(Boolean).join('\n');

  // root = relative path back to the site root, so pages work in any folder.
  const page = (root, v) => fill(layout, {
    ...links, siteUrl: site, ROOT: root, CSS_VERSION: cssVersion, TICKER: tickerItems(root), INTERVIEW_COUNT: interviews.length, OG_TYPE: 'website',
    HEAD_EXTRA: headExtra(v.NOINDEX),
    CONSENT: analytics.ga4Id ? `<div class="consent" id="consent" role="region" aria-label="Cookie choice" hidden>
  <p>We use Google Analytics cookies to see which episodes and interviews people read. No ads, nothing sold.</p>
  <div class="consent__btns"><button class="btn btn--orange" type="button" data-consent="yes">Accept</button><button class="btn btn--ghost" type="button" data-consent="no">No thanks</button></div>
</div>` : '', FOOTER_SOCIAL: platforms.filter(([k]) => k !== 'apple').map((x) => '      ' + platformLink(x)).join('\n'),
    ...v,
  }, ['MAIN', 'JSONLD', 'TICKER', 'HEAD_EXTRA', 'FOOTER_SOCIAL', 'CONSENT']);

  // ---- interview pages ----
  const sitemap = [{ loc: `${site}/` }, { loc: `${site}/interviews/` }, { loc: `${site}/episodes/` }];
  const interviewCard = (it, root) => card({
    href: `${root}interviews/${it.slug}/`, tile: it.guest,
    meta: ['Interview', fmtMonth(it.published || it.recorded)].filter(Boolean).join(' · '), title: it.headline,
  });
  // "More interviews": the ones sharing the most tags, then the newest.
  const related = (it) => {
    const mine = new Set((it.tags || []).map((t) => t.toLowerCase()));
    return interviews.filter((o) => o !== it)
      .map((o, i) => ({ o, i, n: (o.tags || []).filter((t) => mine.has(t.toLowerCase())).length }))
      .sort((a, b) => b.n - a.n || a.i - b.i).slice(0, 4).map((x) => x.o);
  };
  const articleTpl = await readFile(p('src', 'interview.html'), 'utf8');
  for (const it of interviews) {
    const ep = matchEpisode(it, episodes);
    const published = it.published || ep?.date || '';
    const url = `${site}/interviews/${it.slug}/`;
    const listenUrl = ep?.url || links.spotify;
    const vid = youtubeId(it.youtube) || (matchEpisode(it, episodes) && videoOf.get(matchEpisode(it, episodes))) || videoFor(it, videos)?.id;
    if (it.youtube && !vid) throw new Error(`${it.slug}: couldn't read a YouTube video from "${it.youtube}"`);
    const main = fill(articleTpl, {
      ...links, ROOT: '../../', GUEST: it.guest, DATE_LABEL: published ? ` · ${fmtDate(published)}` : '',
      HEADLINE: it.headline, DEK: it.dek, LISTEN_URL: listenUrl,
      WATCH_BUTTON: watchButton(vid, `data-guest="${esc(it.guest)}"`), VIDEO: videoHtml(vid, it.guest),
      TOC: it.sections.map((s) => `        <li><a href="#${esc(s.id)}">${esc(s.heading)}</a></li>`).join('\n'),
      SECTIONS: it.sections.map(sectionHtml).join('\n'),
      MORE: related(it).map((o) => interviewCard(o, '../../')).join('\n'),
    }, ['TOC', 'SECTIONS', 'MORE', 'VIDEO', 'WATCH_BUTTON']);
    const ld = {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'Article', headline: it.headline, description: it.description, url, mainEntityOfPage: url,
          ...(published ? { datePublished: published, dateModified: it.updated || published } : {}), inLanguage: 'en-AU',
          about: { '@type': 'Person', name: it.guest, ...(it.guestAka ? { alternateName: it.guestAka } : {}) },
          keywords: [it.guest, ...(it.guestAka || []), ...(it.tags || []), 'Stanley St. Social', 'Stanley Street Social'].join(', '),
          author: { '@id': `${site}/#org` }, publisher: { '@id': `${site}/#org` }, image: `${site}/assets/logo.png`,
          ...(ep?.url ? { associatedMedia: { '@type': 'PodcastEpisode', name: ep.title, url: ep.url } } : {}),
          ...(vid && published ? { video: {
            '@type': 'VideoObject', name: `${it.guest}: ${it.headline}`, description: it.description, uploadDate: published,
            thumbnailUrl: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`, embedUrl: `https://www.youtube-nocookie.com/embed/${vid}`,
            contentUrl: `https://www.youtube.com/watch?v=${vid}`,
          } } : {}),
        },
        organization,
        {
          '@type': 'BreadcrumbList', itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Stanley St. Social', item: `${site}/` },
            { '@type': 'ListItem', position: 2, name: 'Interviews', item: `${site}/interviews/` },
            { '@type': 'ListItem', position: 3, name: it.guest, item: url },
          ],
        },
      ],
    };
    await writePage(`interviews/${it.slug}/index.html`, page('../../', {
      TITLE: `${it.guest}: ${it.headline} | Stanley St. Social`,
      OG_TITLE: `${it.guest}: ${it.headline}`, OG_TYPE: 'article',
      DESCRIPTION: it.metaDescription || it.description, CANONICAL: url, MAIN: main, JSONLD: ldJson(ld),
    }));
    sitemap.push({ loc: url, lastmod: it.updated || published || it.recorded });
  }

  // ---- interviews index ----
  const indexMain = fill(await readFile(p('src', 'interviews.html'), 'utf8'), {
    INTERVIEW_COUNT: interviews.length, CARDS: interviews.map((it) => interviewCard(it, '../')).join('\n'),
  }, ['CARDS']);
  await writePage('interviews/index.html', page('../', {
    TITLE: 'Interviews | Stanley St. Social (Stanley Street Social) cycling podcast',
    OG_TITLE: 'Stanley St. Social interviews',
    DESCRIPTION: `Cycling interviews from the Stanley St. Social podcast with Max Gawn and Luke Plapp: ${interviews.slice(0, 4).map((i) => i.guest).join(', ')} and more.`,
    CANONICAL: `${site}/interviews/`, MAIN: indexMain,
    JSONLD: ldJson({ '@context': 'https://schema.org', '@graph': [organization, {
      '@type': 'CollectionPage', name: 'Interviews', url: `${site}/interviews/`,
      hasPart: interviews.map((it) => ({ '@type': 'Article', headline: it.headline, url: `${site}/interviews/${it.slug}/` })),
    }] }),
  }));

  // ---- episode pages ----
  // Every feed episode without a write-up gets its own page: show notes, player links, video and related episodes.
  // Episodes with a write-up point at the interview page instead.
  // A write-up belongs to one episode (the one matchEpisode picks); a guest's older episodes keep their own pages.
  const writeUpOf = new Map(interviews.map((it) => [matchEpisode(it, episodes), it]).filter(([ep]) => ep));
  for (const e of episodes) { e.it = writeUpOf.get(e); e.races = racesFor(e, races, e.it); }
  const epHref = (e, root) => e.it ? `${root}interviews/${e.it.slug}/` : `${root}episodes/${e.slug}/`;
  const epCard = (e, root) => card({ href: epHref(e, root), tile: e.tile, meta: [e.kind, fmtDate(e.date)].filter(Boolean).join(' · '), title: e.title });
  const episodeTpl = await readFile(p('src', 'episode.html'), 'utf8');
  const raceLinks = (list, root) => list.length ? `      <ul class="race-links">${list.map((r) => `<li><a href="${root}races/${esc(r.slug)}/">${esc(r.short)}</a></li>`).join('')}</ul>` : '';
  const byDate = [...episodes].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  for (const e of episodes) {
    if (e.it) continue;
    const url = `${site}/episodes/${e.slug}/`;
    const vid = videoOf.get(e);
    const notes = (e.summary || []).length ? e.summary : [
      `${e.kind === 'Social Club' ? 'The Social Club, the weekly cycling news show' : e.kind === 'Race Daily' ? 'Race Daily, our daily race coverage' : 'An interview episode'} of Stanley St. Social${e.date ? `, released ${fmtDate(e.date)}` : ''}.`,
    ];
    // More from the same race, else the same show; nearest in time first.
    const pool = e.races.length ? byDate.filter((o) => o !== e && o.races?.some((r) => e.races.includes(r))) : byDate.filter((o) => o !== e && o.kind === e.kind);
    const more = pool.sort((a, b) => Math.abs(Date.parse(a.date) - Date.parse(e.date)) - Math.abs(Date.parse(b.date) - Date.parse(e.date))).slice(0, 4);
    const race = e.races[0];
    const main = fill(episodeTpl, {
      ...links, ROOT: '../../', TITLE: e.title,
      KICKER: [e.kind, fmtDate(e.date), e.minutes ? `${e.minutes} min` : ''].filter(Boolean).join(' · '),
      RACE_LINKS: raceLinks(e.races, '../../'),
      LISTEN_URL: e.url || links.spotify, WATCH_BUTTON: watchButton(vid, `data-episode="${esc(e.title)}"`),
      VIDEO: videoHtml(vid, e.title),
      NOTES: notes.map((t) => `      <p>${esc(t)}</p>`).join('\n'),
      MORE_TITLE: race ? `More ${race.short}` : `More ${e.kind}`,
      MORE_HREF: race ? `../../races/${race.slug}/` : '../', MORE_LINK: race ? `All ${race.short} episodes →` : 'All episodes →',
      MORE: more.map((o) => epCard(o, '../../')).join('\n'),
    }, ['RACE_LINKS', 'VIDEO', 'NOTES', 'MORE', 'WATCH_BUTTON']);
    const desc = metaCut((e.summary || []).filter((t) => t.length > 40).join(' ') || `${e.title}: ${e.kind === 'Race Daily' ? 'race coverage' : e.kind === 'Social Club' ? 'the weekly cycling news show' : 'an interview'} on Stanley St. Social, the Australian cycling podcast with Max Gawn and Luke Plapp.`);
    const ld = { '@context': 'https://schema.org', '@graph': [
      {
        '@type': 'PodcastEpisode', name: e.title, url, description: desc, inLanguage: 'en-AU',
        ...(e.date ? { datePublished: e.date } : {}),
        ...(e.minutes ? { timeRequired: `PT${e.minutes}M` } : {}),
        ...(e.audio ? { associatedMedia: { '@type': 'MediaObject', contentUrl: e.audio } } : {}),
        ...(e.races.length ? { about: e.races.map((r) => ({ '@type': 'SportsEvent', name: r.name })) } : {}),
        partOfSeries: { '@type': 'PodcastSeries', name: 'Stanley St. Social', url: `${site}/` },
        ...(vid ? { video: { '@type': 'VideoObject', name: e.title, description: desc, uploadDate: e.date, thumbnailUrl: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`, embedUrl: `https://www.youtube-nocookie.com/embed/${vid}` } } : {}),
      },
      organization,
      { '@type': 'BreadcrumbList', itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Stanley St. Social', item: `${site}/` },
        { '@type': 'ListItem', position: 2, name: 'Episodes', item: `${site}/episodes/` },
        { '@type': 'ListItem', position: 3, name: e.title, item: url },
      ] },
    ] };
    await writePage(`episodes/${e.slug}/index.html`, page('../../', {
      TITLE: `${e.title} | Stanley St. Social`, OG_TITLE: e.title, OG_TYPE: 'article',
      DESCRIPTION: desc, CANONICAL: url, MAIN: main, JSONLD: ldJson(ld),
    }));
    sitemap.push({ loc: url, lastmod: e.date });
  }

  // ---- race pages ----
  const raceTpl = await readFile(p('src', 'race.html'), 'utf8');
  const liveRaces = races.filter((r) => episodes.filter((e) => e.races.includes(r)).length >= 3);
  for (const r of liveRaces) {
    const list = byDate.filter((e) => e.races.includes(r));
    const years = new Map();
    for (const e of list) { const y = e.date ? e.date.slice(0, 4) : 'Earlier'; if (!years.has(y)) years.set(y, []); years.get(y).push(e); }
    const url = `${site}/races/${r.slug}/`;
    const main = fill(raceTpl, {
      ...links, ROOT: '../../', NAME: r.name, EP_COUNT: list.length,
      INTRO: r.intro.map((t) => `      <p class="article__dek">${esc(t)}</p>`).join('\n'),
      YEARS: [...years].map(([y, eps]) => `<section class="section">\n  <div class="section__head"><h2 class="display">${esc(r.short)} ${esc(y)}</h2><span class="muted">(${eps.length})</span></div>\n  <div class="episodes">\n${eps.map((e) => epCard(e, '../../')).join('\n')}\n  </div>\n</section>`).join('\n'),
    }, ['INTRO', 'YEARS']);
    const ld = { '@context': 'https://schema.org', '@graph': [
      { '@type': 'CollectionPage', name: `${r.name} on Stanley St. Social`, url, description: r.metaDescription, inLanguage: 'en-AU',
        about: { '@type': 'SportsEvent', name: r.name, alternateName: r.aka },
        hasPart: list.slice(0, 50).map((e) => ({ '@type': 'PodcastEpisode', name: e.title, url: epHref(e, `${site}/`), ...(e.date ? { datePublished: e.date } : {}) })) },
      organization,
      { '@type': 'BreadcrumbList', itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Stanley St. Social', item: `${site}/` },
        { '@type': 'ListItem', position: 2, name: 'Races', item: `${site}/races/` },
        { '@type': 'ListItem', position: 3, name: r.name, item: url },
      ] },
    ] };
    await writePage(`races/${r.slug}/index.html`, page('../../', {
      TITLE: r.title, OG_TITLE: `${r.name} | Stanley St. Social`, DESCRIPTION: r.metaDescription, CANONICAL: url, MAIN: main, JSONLD: ldJson(ld),
    }));
    sitemap.push({ loc: url, lastmod: list[0]?.date });
  }
  const racesMain = fill(await readFile(p('src', 'races.html'), 'utf8'), {
    CARDS: liveRaces.map((r) => card({ href: `${r.slug}/`, tile: r.short, meta: `${episodes.filter((e) => e.races.includes(r)).length} episodes`, title: r.name })).join('\n'),
  }, ['CARDS']);
  await writePage('races/index.html', page('../', {
    TITLE: 'Race coverage: Tour Down Under, Tour de France and more | Stanley St. Social',
    OG_TITLE: 'Races on Stanley St. Social',
    DESCRIPTION: 'Stanley St. Social race coverage: the Tour Down Under, Cadel Evans Great Ocean Road Race, Tour de France, Tour de France Femmes, Giro, Vuelta and Worlds.',
    CANONICAL: `${site}/races/`, MAIN: racesMain,
    JSONLD: ldJson({ '@context': 'https://schema.org', '@graph': [organization, { '@type': 'CollectionPage', name: 'Races', url: `${site}/races/` }] }),
  }));
  sitemap.push({ loc: `${site}/races/` });

  // ---- all episodes (the archive) ----
  // Every feed episode, plus any write-up whose episode isn't in the feed yet. Newest first, grouped by year.
  const archive = episodes.map((e) => ({ ...e }));
  for (const it of interviews) {
    if (!archive.some((a) => a.it === it)) archive.push({ title: `${it.guest}: ${it.headline}`, kind: 'Interview', date: it.published || it.recorded || '', url: '', it });
  }
  archive.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const byYear = new Map();
  for (const a of archive) {
    const y = a.date ? a.date.slice(0, 4) : 'Earlier';
    if (!byYear.has(y)) byYear.set(y, []);
    byYear.get(y).push(a);
  }
  const row = (a) => {
    const read = a.it ? `<a class="archive__read" href="../interviews/${esc(a.it.slug)}/">Read</a>` : '';
    const listen = `<a class="archive__listen" href="${esc(a.url || links.spotify)}" rel="noopener">Listen</a>`;
    const text = [a.title, a.kind, a.it?.guest, ...(a.it?.tags || [])].filter(Boolean).join(' ').toLowerCase();
    return `      <li class="archive__row" data-kind="${esc(a.kind)}" data-text="${esc(text)}">
        <span class="archive__date">${esc(a.date ? fmtDate(a.date) : '')}</span>
        <span class="archive__kind">${esc(a.kind)}</span>
        <span class="archive__title">${a.it ? `<a href="../interviews/${esc(a.it.slug)}/">${esc(a.title)}</a>` : a.slug ? `<a href="${esc(a.slug)}/">${esc(a.title)}</a>` : esc(a.title)}</span>
        <span class="archive__links">${read}${listen}</span>
      </li>`;
  };
  const years = [...byYear].map(([y, list]) => `  <div class="archive__year">\n    <h2 class="archive__yhead">${esc(y)} <span class="muted">(${list.length})</span></h2>\n    <ul class="archive__list">\n${list.map(row).join('\n')}\n    </ul>\n  </div>`).join('\n');
  const archiveMain = fill(await readFile(p('src', 'episodes.html'), 'utf8'), {
    EPISODE_COUNT: archive.length, YEARS: years,
    RACE_CHIPS: liveRaces.length ? `  <nav class="race-chips" aria-label="Browse by race">${liveRaces.map((r) => `<a href="../races/${esc(r.slug)}/">${esc(r.short)}</a>`).join('')}</nav>` : '',
  }, ['YEARS', 'RACE_CHIPS']);
  await writePage('episodes/index.html', page('../', {
    TITLE: 'All episodes | Stanley St. Social (Stanley Street Social) cycling podcast',
    OG_TITLE: 'Every Stanley St. Social episode',
    DESCRIPTION: 'Every episode of Stanley St. Social, the Australian cycling podcast with Max Gawn and Luke Plapp: cycling news, interviews and Tour Down Under coverage.',
    CANONICAL: `${site}/episodes/`, MAIN: archiveMain,
    JSONLD: ldJson({ '@context': 'https://schema.org', '@graph': [organization, { '@type': 'CollectionPage', name: 'All episodes', url: `${site}/episodes/` }] }),
  }));

  // ---- homepage ----
  const homeCards = episodes.slice(0, config.episodesOnHomepage || 8).map((e) => {
    const it = e.it;
    return card({
      href: it ? `interviews/${it.slug}/` : `episodes/${e.slug}/`,
      tile: e.tile, meta: [e.kind, fmtDate(e.date)].filter(Boolean).join(' · '), title: e.title,
    });
  }).join('\n');
  const homeLd = {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'WebSite', '@id': `${site}/#site`, name: 'Stanley St. Social', alternateName: SITE_NAMES, url: `${site}/`, publisher: { '@id': `${site}/#org` } },
      organization,
      {
        '@type': 'PodcastSeries', name: 'Stanley St. Social', alternateName: SITE_NAMES,
        description: 'Australian cycling podcast with Max Gawn and Luke Plapp: cycling news and interviews.',
        url: `${site}/`, image: `${site}/assets/logo.png`, inLanguage: 'en-AU',
        actor: [{ '@type': 'Person', name: 'Alex Clements' }, { '@type': 'Person', name: 'Max Gawn' }, { '@type': 'Person', name: 'Luke Plapp' }],
        producer: { '@type': 'Person', name: 'Alex Clements' }, publisher: { '@id': `${site}/#org` },
        ...(feedUrl ? { webFeed: feedUrl } : {}),
        hasPart: episodes.filter((e) => e.url).slice(0, 10).map((e) => ({
          '@type': 'PodcastEpisode', name: e.title, url: e.url, ...(e.date ? { datePublished: e.date } : {}),
        })),
      },
    ],
  };
  const homeMain = fill(await readFile(p('src', 'home.html'), 'utf8'), {
    ...links, ROOT: '', EPISODES: homeCards,
    LISTEN_LINKS: platforms.map((x) => '  ' + platformLink(x, true)).join('\n'),
    // Until tickets/membership are on sale, the buttons point at the register-interest form.
    TICKETS_CTA: isLive(links.tickets)
      ? `    <a class="btn btn--orange" href="${esc(links.tickets)}" rel="noopener" data-event="Tickets click">Get tickets →</a>`
      : '    <a class="btn btn--orange" href="#join" data-event="Register interest" data-interest="Live shows">Register interest →</a>',
    JOIN_CTA: isLive(links.membership)
      ? `    <a class="btn" href="${esc(links.membership)}" rel="noopener" data-event="Membership click">Become a member →</a>`
      : '',
  }, ['EPISODES', 'LISTEN_LINKS', 'TICKETS_CTA', 'JOIN_CTA']);
  await writePage('index.html', page('', {
    TITLE: 'Stanley St. Social (Stanley Street Social) | Cycling Podcast with Max Gawn & Luke Plapp',
    OG_TITLE: 'Stanley St. Social | Cycling News & Interviews',
    DESCRIPTION: 'The Australian cycling podcast with Max Gawn, Luke Plapp and Alex Clements. Cycling news on Mondays, interviews on Wednesdays, race coverage all summer.',
    CANONICAL: `${site}/`, MAIN: homeMain, JSONLD: ldJson(homeLd),
  }));

  // ---- signup thank-you page and 404 (kept out of search) ----
  await writePage('thanks/index.html', page('../', {
    TITLE: "You're on the list | Stanley St. Social", OG_TITLE: "You're on the list", NOINDEX: true,
    DESCRIPTION: 'Thanks for registering your interest in Stanley St. Social.', CANONICAL: `${site}/thanks/`, JSONLD: ldJson({ '@context': 'https://schema.org', ...organization }),
    MAIN: await readFile(p('src', 'thanks.html'), 'utf8'),
  }));
  await writePage('404.html', page('/', {
    TITLE: 'Page not found | Stanley St. Social', OG_TITLE: 'Page not found', NOINDEX: true,
    DESCRIPTION: "That page isn't here.", CANONICAL: `${site}/`, JSONLD: ldJson({ '@context': 'https://schema.org', ...organization }),
    MAIN: await readFile(p('src', '404.html'), 'utf8'),
  }));
  // Netlify: long caching for assets, sensible security headers everywhere.
  await writePage('_headers', [
    '/*', '  X-Content-Type-Options: nosniff', '  Referrer-Policy: strict-origin-when-cross-origin',
    '  X-Frame-Options: SAMEORIGIN', '  Permissions-Policy: camera=(), microphone=(), geolocation=()',
    '/assets/*', '  Cache-Control: public, max-age=604800', '',
  ].join('\n'));

  // ---- robots, sitemap, redirects ----
  const latest = episodes.map((e) => e.date).filter(Boolean).sort().pop() || interviews.map((i) => i.recorded).filter(Boolean).sort().pop() || new Date().toISOString().slice(0, 10);
  await writePage('robots.txt', `User-agent: *\nAllow: /\nSitemap: ${site}/sitemap.xml\n`);
  await writePage('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${
    sitemap.map((u) => `  <url><loc>${u.loc}</loc><lastmod>${u.lastmod || latest}</lastmod></url>`).join('\n')}\n</urlset>\n`);
  // Netlify: send every other domain we own to the main one, keeping the path.
  await writePage('_redirects', (config.redirectDomains || []).map((d) =>
    `https://${d}/* ${site}/:splat 301!`).join('\n') + '\n');
  console.log(`Built home, ${interviews.length} interview pages, ${episodes.filter((e) => !e.it).length} episode pages and ${liveRaces.length} race pages.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await build();
