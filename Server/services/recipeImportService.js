// Reads a recipe from a web page for "Import from a link".
//
// Most recipe sites include the recipe as schema.org "Recipe" data (JSON-LD)
// for search engines, so that is what's read: it doesn't depend on each
// site's layout. Nothing is saved here; the draft goes back to the browser,
// where the person checks it before saving.
//
// The server fetches a URL someone typed, so it only connects to public
// web servers (see isPublicAddress); this check runs again at connect time
// for every redirect, so DNS tricks can't point it at internal machines.
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import zlib from 'node:zlib';
import {
  isTikTokUrl,
  videoIdFromUrl,
  parseTikTokPage,
  parseCaption,
  canonicalTikTokUrl,
  standardNames,
} from './tiktokRecipe.js';
import { createGeminiRecipeService } from './geminiRecipeService.js';

const MAX_BYTES = 3 * 1024 * 1024;
const TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 3;
const USER_AGENT = 'CookItUpRecipeImporter/1.0 (student project; recipe import for personal use)';

// 4xx on purpose: the error handler only shows messages for 4xx responses.
function importError(status, code, message) {
  return { status, code, message, public: true };
}

// --- Address safety ----------------------------------------------------------
function ipv4ToNumber(ip) {
  return ip.split('.').reduce((n, part) => n * 256 + Number(part), 0);
}

const BLOCKED_V4 = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 4], ['240.0.0.0', 4],
].map(([base, bits]) => [ipv4ToNumber(base), bits]);

// True only for addresses on the public internet.
export function isPublicAddress(address) {
  if (net.isIPv4(address)) {
    const n = ipv4ToNumber(address);
    return !BLOCKED_V4.some(([base, bits]) => Math.floor(n / 2 ** (32 - bits)) === Math.floor(base / 2 ** (32 - bits)));
  }
  if (net.isIPv6(address)) {
    const a = address.toLowerCase();
    const mapped = a.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPublicAddress(mapped[1]);
    if (a === '::' || a === '::1') return false;
    if (/^(fc|fd)/.test(a)) return false; // unique local
    if (/^fe[89ab]/.test(a)) return false; // link-local
    if (/^ff/.test(a)) return false; // multicast
    if (/^(64:ff9b:|2001:db8:|2001:0?:|2002:)/.test(a)) return false; // translation, docs, teredo, 6to4
    return true;
  }
  return false;
}

// dns.lookup that refuses non-public addresses; used for every connection.
function safeLookup(hostname, options, callback) {
  dns.lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error);
    const list = Array.isArray(addresses) ? addresses : [{ address: addresses, family: options.family }];
    const allowed = list.filter((item) => isPublicAddress(item.address));
    if (!allowed.length) {
      const blocked = new Error('That address is not a public web site');
      blocked.code = 'BLOCKED_ADDRESS';
      return callback(blocked);
    }
    return options.all ? callback(null, allowed) : callback(null, allowed[0].address, allowed[0].family);
  });
}

// Checks a URL before connecting. Returns a URL object or throws.
export function checkImportUrl(value) {
  let url;
  try {
    url = new URL(String(value));
  } catch {
    throw importError(400, 'INVALID_URL', 'That is not a valid web address');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw importError(400, 'INVALID_URL', 'Only http and https addresses can be imported');
  }
  if (url.username || url.password) throw importError(400, 'INVALID_URL', 'Addresses with a username or password are not allowed');
  if (url.port && !['80', '443'].includes(url.port)) throw importError(400, 'INVALID_URL', 'Only standard web ports are allowed');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    throw importError(400, 'BLOCKED_ADDRESS', 'That address is not a public web site');
  }
  if (net.isIP(host) && !isPublicAddress(host)) throw importError(400, 'BLOCKED_ADDRESS', 'That address is not a public web site');
  if (!net.isIP(host) && !host.includes('.')) throw importError(400, 'BLOCKED_ADDRESS', 'That address is not a public web site');
  return url;
}

// --- Fetching ----------------------------------------------------------------
function requestOnce(url, accept = 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5') {
  return new Promise((resolve, reject) => {
    const client = url.protocol === 'https:' ? https : http;
    const req = client.request(
      url,
      {
        method: 'GET',
        lookup: safeLookup,
        timeout: TIMEOUT_MS,
        headers: {
          'User-Agent': USER_AGENT,
          Accept: accept,
          'Accept-Encoding': 'gzip, deflate, br',
          'Accept-Language': 'en-US,en;q=0.8',
        },
      },
      (res) => resolve(res),
    );
    req.on('timeout', () => req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })));
    req.on('error', reject);
    req.end();
  });
}

function readBody(res, maxBytes = MAX_BYTES) {
  return new Promise((resolve, reject) => {
    const encoding = String(res.headers['content-encoding'] || '').toLowerCase();
    const stream =
      encoding === 'gzip' ? res.pipe(zlib.createGunzip())
        : encoding === 'deflate' ? res.pipe(zlib.createInflate())
          : encoding === 'br' ? res.pipe(zlib.createBrotliDecompress())
            : res;
    const chunks = [];
    let size = 0;
    const timer = setTimeout(() => {
      res.destroy();
      reject(importError(422, 'IMPORT_TIMEOUT', 'That page took too long to load'));
    }, TIMEOUT_MS);
    stream.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        clearTimeout(timer);
        res.destroy();
        reject(importError(413, 'PAGE_TOO_LARGE', 'That page is too large to import'));
        return;
      }
      chunks.push(chunk);
    });
    stream.on('end', () => {
      clearTimeout(timer);
      resolve(Buffer.concat(chunks));
    });
    stream.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

// Fetches a page's HTML, following up to 3 redirects (each one checked).
export async function fetchPage(startUrl) {
  let url = checkImportUrl(startUrl);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    let res;
    try {
      res = await requestOnce(url);
    } catch (error) {
      if (error.code === 'BLOCKED_ADDRESS') throw importError(400, 'BLOCKED_ADDRESS', 'That address is not a public web site');
      if (error.code === 'ETIMEDOUT') throw importError(422, 'IMPORT_TIMEOUT', 'That page took too long to load');
      throw importError(422, 'IMPORT_UNREACHABLE', "Couldn't reach that site. Check the address.");
    }
    if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
      res.resume();
      url = checkImportUrl(new URL(res.headers.location, url).href);
      continue;
    }
    if (res.statusCode === 401 || res.statusCode === 403 || res.statusCode === 429) {
      res.resume();
      throw importError(422, 'IMPORT_BLOCKED', "That site didn't allow importing. Try copying the recipe in by hand.");
    }
    if (res.statusCode !== 200) {
      res.resume();
      throw importError(422, 'IMPORT_FAILED', `That page couldn't be loaded (error ${res.statusCode})`);
    }
    if (!/html/i.test(String(res.headers['content-type'] || ''))) {
      res.resume();
      throw importError(422, 'NOT_A_WEB_PAGE', "That link isn't a web page");
    }
    return { html: (await readBody(res)).toString('utf8'), finalUrl: url.href };
  }
  throw importError(422, 'TOO_MANY_REDIRECTS', 'That page redirected too many times');
}

// A TikTok cover picture as a data: URL, so it keeps working after TikTok's
// signed picture link expires. Only TikTok's own picture servers.
const COVER_HOSTS = /(^|\.)(tiktokcdn(-us|-eu)?\.com|ibyteimg\.com)$/i;
const COVER_TYPES = /^image\/(jpeg|png|webp)$/i;
const MAX_COVER_BYTES = 1.5 * 1024 * 1024;

export async function fetchCover(coverUrl) {
  const url = checkImportUrl(coverUrl);
  if (url.protocol !== 'https:' || !COVER_HOSTS.test(url.hostname)) return '';
  const res = await requestOnce(url, 'image/jpeg,image/png,image/webp;q=0.9');
  const type = String(res.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (res.statusCode !== 200 || !COVER_TYPES.test(type)) {
    res.resume();
    return '';
  }
  const body = await readBody(res, MAX_COVER_BYTES);
  return `data:${type};base64,${body.toString('base64')}`;
}

// --- Reading the recipe -------------------------------------------------------
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', frac12: '½', frac14: '¼', frac34: '¾', deg: '°' };

function cleanText(value, max = 500) {
  return String(value ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#x[\da-f]+|#\d+|[a-z]+\d*);/gi, (match, code) => {
      if (code[0] === '#') {
        const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1));
        return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ' ';
      }
      return ENTITIES[code.toLowerCase()] ?? match;
    })
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function isRecipe(node) {
  const type = node?.['@type'];
  return Array.isArray(type) ? type.some((t) => String(t).toLowerCase() === 'recipe') : String(type).toLowerCase() === 'recipe';
}

// Finds the first Recipe object anywhere in the JSON-LD (arrays, @graph,
// mainEntity...).
function findRecipe(node, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 6) return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findRecipe(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (isRecipe(node)) return node;
  for (const key of ['@graph', 'mainEntity', 'mainEntityOfPage', 'itemListElement', 'item']) {
    const found = findRecipe(node[key], depth + 1);
    if (found) return found;
  }
  return null;
}

// ISO 8601 durations like "PT1H15M" -> 75
export function minutesFromDuration(value) {
  const match = /^P(?:(\d+)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:\d+(?:\.\d+)?S)?)?$/i.exec(String(value ?? '').trim());
  if (!match) return null;
  const minutes = Number(match[1] || 0) * 1440 + Number(match[2] || 0) * 60 + Number(match[3] || 0);
  return minutes > 0 ? Math.round(minutes) : null;
}

function firstNumber(value) {
  const match = String(Array.isArray(value) ? value[0] : value ?? '').match(/\d+(?:\.\d+)?/);
  return match ? Number(match[0]) : null;
}

function imageUrl(value, baseUrl) {
  const candidates = (Array.isArray(value) ? value : [value]).map((item) =>
    typeof item === 'string' ? item : item?.url || item?.contentUrl || item?.['@id'],
  );
  for (const candidate of candidates) {
    try {
      const url = new URL(String(candidate), baseUrl);
      // https only, and nothing that could break out of CSS url('...') in the
      // app (brackets are fine inside the quotes; many image addresses use them).
      if (url.protocol === 'https:' && !/[\s'"<>\\]/.test(url.href) && url.href.length <= 1990) return url.href;
    } catch {
      /* try the next one */
    }
  }
  return '';
}

function instructionSteps(value, depth = 0) {
  if (!value || depth > 4) return [];
  if (typeof value === 'string') {
    return value.split(/\r?\n|(?<=\.)\s{2,}/).map((step) => cleanText(step, 600)).filter(Boolean);
  }
  if (Array.isArray(value)) return value.flatMap((item) => instructionSteps(item, depth + 1));
  if (typeof value === 'object') {
    if (value.itemListElement) return instructionSteps(value.itemListElement, depth + 1); // HowToSection
    return [cleanText(value.text || value.name, 600)].filter(Boolean); // HowToStep
  }
  return [];
}

// "Jane Doe", { name: "Jane Doe" } or a list of either -> "Jane Doe"
function authorName(author) {
  const first = Array.isArray(author) ? author[0] : author;
  if (typeof first === 'string') return cleanText(first, 80);
  if (first && typeof first === 'object') return cleanText(first.name, 80);
  return '';
}

// HTML -> recipe draft, or null when the page has no recipe data.
export function parseRecipeFromHtml(html, baseUrl) {
  const blocks = [...String(html).matchAll(/<script[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)];
  for (const [, raw] of blocks) {
    let data;
    try {
      data = JSON.parse(raw.trim());
    } catch {
      continue;
    }
    const recipe = findRecipe(data);
    if (!recipe) continue;
    const name = cleanText(recipe.name || recipe.headline, 120);
    const ingredientLines = (Array.isArray(recipe.recipeIngredient) ? recipe.recipeIngredient : recipe.ingredients || [])
      .map((line) => cleanText(line, 200))
      .filter(Boolean)
      .slice(0, 60);
    const steps = instructionSteps(recipe.recipeInstructions).slice(0, 40);
    if (!name || !ingredientLines.length) continue;
    const time =
      minutesFromDuration(recipe.totalTime) ??
      ((minutesFromDuration(recipe.prepTime) ?? 0) + (minutesFromDuration(recipe.cookTime) ?? 0) || null);
    // "Breakfast, Brunch, Main course" -> "Breakfast"
    const category = String((Array.isArray(recipe.recipeCategory) ? recipe.recipeCategory[0] : recipe.recipeCategory) ?? '').split(',')[0];
    return {
      name,
      image: imageUrl(recipe.image, baseUrl),
      time,
      servings: firstNumber(recipe.recipeYield),
      calories: firstNumber(recipe.nutrition?.calories),
      category: cleanText(category, 40),
      description: cleanText(recipe.description, 500),
      author: authorName(recipe.author),
      ingredientLines,
      steps,
    };
  }
  return null;
}

// Gemini tidies a caption when the server has a key; otherwise (or if it
// fails) the caption is split by rules in tiktokRecipe.js.
function defaultCaptionOrganizer() {
  if (!process.env.GEMINI_API_KEY?.trim()) return null;
  const gemini = createGeminiRecipeService();
  return (caption) => gemini.organizeCaption({ caption });
}

function handleFromUrl(url) {
  try {
    return new URL(url).pathname.match(/^\/@([\w.]{1,40})(?:\/|$)/)?.[1] ?? '';
  } catch {
    return '';
  }
}

export function createRecipeImportService({
  fetcher = fetchPage,
  coverFetcher = fetchCover,
  captionOrganizer = defaultCaptionOrganizer(),
} = {}) {
  // TikTok: the recipe comes from the caption, and the video itself is
  // played in TikTok's embedded player. If TikTok didn't send the caption to
  // the server, the person can paste it in (caption).
  async function importTikTok(url, caption) {
    checkImportUrl(url);
    let id = videoIdFromUrl(url);
    let finalUrl = url;
    let page = null;
    if (!caption || !id) {
      try {
        const result = await fetcher(url);
        finalUrl = result.finalUrl;
        page = parseTikTokPage(result.html);
      } catch (error) {
        if (!id) throw error;
      }
    }
    id = id || page?.id || videoIdFromUrl(finalUrl);
    if (!id) {
      throw importError(422, 'NOT_A_TIKTOK_VIDEO', "That TikTok link isn't for a single video. Open the video and copy its link.");
    }
    const handle = page?.handle || handleFromUrl(finalUrl) || handleFromUrl(url);
    const base = {
      author: handle ? `@${handle}` : '',
      sourceUrl: canonicalTikTokUrl(id, handle),
      video: { provider: 'tiktok', id },
      time: null,
      servings: null,
      calories: null,
      category: '',
    };
    // Playful names ("chicken chest") become the usual ones first, so both
    // Gemini and the caption rules see "chicken breast".
    const text = standardNames(String(caption || page?.caption || '').trim());
    if (!text) {
      return {
        recipe: { ...base, name: '', image: '', description: '', ingredientLines: [], steps: [] },
        needsCaption: true,
      };
    }
    let parsed = null;
    if (captionOrganizer) {
      try {
        parsed = await captionOrganizer(text);
      } catch {
        parsed = null;
      }
    }
    if (!parsed?.ingredientLines?.length) parsed = parseCaption(text);
    let image = '';
    if (page?.cover) {
      try {
        image = await coverFetcher(page.cover);
      } catch {
        image = '';
      }
    }
    return {
      recipe: {
        ...base,
        name: parsed.name || (handle ? `Recipe from @${handle}` : 'TikTok recipe'),
        image,
        description: parsed.description || '',
        ingredientLines: parsed.ingredientLines,
        steps: parsed.steps,
      },
      needsCaption: false,
    };
  }

  return {
    async importFromUrl(url, { caption = '' } = {}) {
      if (isTikTokUrl(url)) return importTikTok(url, caption);
      const { html, finalUrl } = await fetcher(url);
      const recipe = parseRecipeFromHtml(html, finalUrl);
      if (!recipe) {
        throw importError(422, 'NO_RECIPE_FOUND', "Couldn't find a recipe on that page. Try the page for one recipe, or add it by hand.");
      }
      return { recipe };
    },
  };
}
