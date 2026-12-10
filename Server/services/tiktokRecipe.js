// Reads a recipe out of a TikTok video's caption.
//
// TikTok pages don't carry recipe data the way recipe sites do, but many
// cooks write the recipe in the caption. The video page includes the
// caption, author and cover as JSON; parseCaption then splits the caption
// into a name, ingredient lines and (when written out) steps. Nothing is
// downloaded from the video itself: the app plays it with TikTok's own
// embedded player and links back to the creator.

const TIKTOK_HOSTS = /^(?:www\.|m\.|vm\.|vt\.)?tiktok\.com$/i;
const SHORT_HOSTS = /^(?:vm\.|vt\.)tiktok\.com$/i;

export function isTikTokUrl(url) {
  try {
    return TIKTOK_HOSTS.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

// Short share links (vm.tiktok.com/abc, tiktok.com/t/abc) have no video id
// until they're followed.
export function isShortTikTokUrl(url) {
  try {
    const parsed = new URL(url);
    return SHORT_HOSTS.test(parsed.hostname) || /^\/t\//.test(parsed.pathname);
  } catch {
    return false;
  }
}

// "https://www.tiktok.com/@cook/video/7446820131843640622?x=1" -> "7446820131843640622"
export function videoIdFromUrl(url) {
  try {
    const match = new URL(url).pathname.match(/\/(?:video|photo|v|player\/v1)\/(\d{8,25})(?:[/.]|$)/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

export function canonicalTikTokUrl(id, handle) {
  return handle ? `https://www.tiktok.com/@${handle}/video/${id}` : `https://www.tiktok.com/video/${id}`;
}

// The video page's embedded JSON -> { id, caption, handle, nickname, cover }
// or null if the page didn't include it (for example a login wall).
export function parseTikTokPage(html) {
  const script = (id) => {
    const match = String(html).match(new RegExp(`<script[^>]*id=["']${id}["'][^>]*>([\\s\\S]*?)</script>`));
    if (!match) return null;
    try {
      return JSON.parse(match[1]);
    } catch {
      return null;
    }
  };
  let item = script('__UNIVERSAL_DATA_FOR_REHYDRATION__')?.__DEFAULT_SCOPE__?.['webapp.video-detail']?.itemInfo?.itemStruct;
  if (!item) {
    const sigi = script('SIGI_STATE');
    const items = sigi?.ItemModule ? Object.values(sigi.ItemModule) : [];
    item = items[0];
  }
  if (!item || typeof item !== 'object') return null;
  const author = typeof item.author === 'object' && item.author ? item.author : { uniqueId: item.author };
  const text = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
  const id = /^\d{8,25}$/.test(String(item.id)) ? String(item.id) : null;
  return {
    id,
    caption: text(item.desc, 5000),
    handle: /^[\w.]{1,40}$/.test(String(author.uniqueId)) ? String(author.uniqueId) : '',
    nickname: text(author.nickname, 80),
    cover: [item.video?.originCover, item.video?.cover, item.video?.dynamicCover].find(
      (url) => typeof url === 'string' && /^https:\/\//.test(url),
    ) || '',
  };
}

// --- Playful names -------------------------------------------------------------
// Cooks on TikTok like joke names ("chicken chest"). These become the usual
// grocery names so they match the pantry. Each entry: [pattern, name].
const PLAYFUL_NAMES = [
  [/\bchicken (?:chest|boob|titty|titties)(s?)\b/gi, 'chicken breast$1'],
  [/\bchix\b/gi, 'chicken'],
  [/\bground cow\b/gi, 'ground beef'],
  [/\b(?:cow|moo) juice\b/gi, 'milk'],
  [/\bkosher ocean\b/gi, 'kosher salt'],
  [/\bs\s?&\s?p\b/gi, 'salt and pepper'],
  [/\bevoo\b/gi, 'extra virgin olive oil'],
  [/\bparm(?:y|ie)?\b/gi, 'parmesan'],
  [/\bmozz\b/gi, 'mozzarella'],
  [/\bspaghet(?:ti)?\b|\bsketti\b|\bpasghetti\b/gi, 'spaghetti'],
  [/\bregiano\b/gi, 'Reggiano'],
  [/\byukons?\b(?!\s+gold)/gi, 'Yukon gold'],
];

// Swaps playful ingredient names in a caption for the usual ones.
export function standardNames(text) {
  return PLAYFUL_NAMES.reduce((result, [pattern, name]) => result.replace(pattern, name), String(text ?? ''));
}

// --- Caption -> recipe ---------------------------------------------------------
const FRACTION = '¼½¾⅓⅔⅛';
const QTY = `(?:\\d+(?:[.,]\\d+)?(?:\\s*\\/\\s*\\d+)?|[${FRACTION}])`;
const UNIT_WORDS = 'cups?|c|tbsps?|tablespoons?|tbs|tsps?|teaspoons?|oz|ounces?|lbs?|pounds?|g|grams?|kg|ml|l|liters?|cloves?|cans?|slices?|sticks?|pinch(?:es)?|dash(?:es)?|bunch(?:es)?|packages?|pkgs?|heads?|pieces?|large|medium|small';
const EMOJI = /\p{Extended_Pictographic}|️|‍/gu;

const SECTION_HEADER = /(?:^|\s)(?:for (?:the )?[^:.!?]{1,40}|ingredients?|you(?:'|’)ll need|what you need|sauce|marinade|dressing|topping|garnish|seasoning)\s*:\s*/gi;
const STEP_HEADER = /\b(?:instructions?|directions?|method|steps?|how to make(?: it)?)\s*:/i;

function clean(text) {
  return text.replace(EMOJI, ' ').replace(/\s+/g, ' ').trim();
}

// Hashtags and stray mentions at the end aren't part of the recipe.
function stripTags(text) {
  return text.replace(/(^|\s)#[^\s#]+/g, ' ');
}

// Splits on a separator only outside brackets, so "Butter (5 1/2 tbsp)"
// stays one item.
function splitOutsideBrackets(text, pattern) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '(' || ch === '[') depth += 1;
    else if ((ch === ')' || ch === ']') && depth > 0) depth -= 1;
    else if (depth === 0) {
      pattern.lastIndex = i;
      const match = pattern.exec(text);
      if (match && match.index === i) {
        parts.push(text.slice(start, i));
        start = i + match[0].length;
        i = start - 1;
      }
    }
  }
  parts.push(text.slice(start));
  return parts.map((part) => part.trim()).filter(Boolean);
}

// "Garlic (5 cloves)" -> "5 cloves Garlic"; "Salt (tt)" -> "Salt"
function moveTrailingAmount(item) {
  const match = item.match(/^(.+?)\s*\(([^()]*)\)$/);
  if (!match) return item;
  const [, name, inside] = match;
  if (/^(tt|to taste|optional)$/i.test(inside.trim())) return name.trim();
  if (new RegExp(`^${QTY}(?:\\s*${QTY})?\\s*(?:${UNIT_WORDS})?\\.?(?:\\s+grated|\\s+chopped|\\s+diced)?$`, 'i').test(inside.trim())) {
    return `${inside.trim()} ${name.trim()}`;
  }
  return item;
}

// One run-on line like "5 potatoes 4 oz butter 1/2 onion diced" -> items,
// split where a new amount starts.
function splitRunOn(text) {
  const startsItem = new RegExp(`\\s+(?=(?:~\\s*)?${QTY}(?:\\s*-\\s*${QTY})?\\s*(?:${UNIT_WORDS}|[A-Za-zÀ-ÿ]))`, 'gi');
  // A piece that's only a number ("1" of "1 ½ cups", "2 to" of "2 to 3
  // cloves") belongs to the next one.
  const onlyAmount = new RegExp(`^(?:~\\s*)?(?:${QTY}\\s*)+(?:to|or|-)?$`, 'i');
  const merged = [];
  let carry = '';
  for (const part of splitOutsideBrackets(text, startsItem)) {
    if (onlyAmount.test(part)) {
      carry = `${carry}${part} `;
      continue;
    }
    merged.push(`${carry}${part}`);
    carry = '';
  }
  if (carry.trim()) merged.push(carry.trim());
  return merged;
}

// Splits an ingredient section into single items.
function ingredientItems(section) {
  // Bullets ("- ", "-3 tbsp", "•") or the double spaces left where the
  // caption had line breaks.
  const bulletOrBreak = /\s+[-–•▪*]\s*|\s{2,}|^[-–•▪*]\s*/g;
  return splitOutsideBrackets(section, bulletOrBreak)
    .flatMap((item) => {
      // "Seasoning: 1 tbsp paprika, 1 tsp cumin" and "3 tbsp oil + 8 garlic cloves"
      const body = item.replace(/^[^:\d]{1,30}:\s*(?=[\d¼½¾⅓⅔⅛~])/, '');
      const parts = splitOutsideBrackets(body, new RegExp(`\\s*(?:,|\\+|&)\\s*(?=(?:~\\s*)?${QTY}\\s*\\S)`, 'g'));
      return parts.length > 1 ? parts : [item];
    })
    // A line break that became a single space: split where a new amount starts.
    .flatMap(splitRunOn)
    .map((item) => moveTrailingAmount(item.replace(/^[-–•▪*~]\s*/, '').replace(/[.;,]$/, '').trim()))
    .filter((item) => item.length > 1 && /[a-z]/i.test(item) && !/:$/.test(item))
    .slice(0, 60)
    .map((item) => item.slice(0, 200));
}

function captionSteps(section) {
  return splitOutsideBrackets(section, /\s+(?=(?:step\s*)?\d{1,2}[.)]\s)/gi)
    .map((step) => step.replace(/^(?:step\s*)?\d{1,2}[.)]\s*/i, '').trim())
    .filter((step) => step.length > 3)
    .slice(0, 40)
    .map((step) => step.slice(0, 600));
}

// The first phrase of the caption, without emoji or "here's how I make it".
function captionTitle(intro) {
  const first = intro.split(/[!?…]|\.(?:\s|$)|\p{Extended_Pictographic}/u)[0] || '';
  return clean(first.split(/,\s*(?:here|this|it|and)\b/i)[0]).slice(0, 120);
}

// caption -> { name, description, ingredientLines, steps }
export function parseCaption(rawCaption) {
  const caption = stripTags(String(rawCaption ?? '')).replace(EMOJI, (m) => (m === '️' || m === '‍' ? '' : ` ${m} `));
  if (!caption.trim()) return { name: '', description: '', ingredientLines: [], steps: [] };

  // Where the steps start: a "Steps:" style header, else the first "1." (a
  // list starting at 1).
  let stepsAt = caption.search(STEP_HEADER);
  if (stepsAt < 0) stepsAt = caption.search(/(?:^|\s)(?:step\s*)?1[.)]\s+[A-Za-z]/i);
  const beforeSteps = stepsAt >= 0 ? caption.slice(0, stepsAt) : caption;
  const stepText = stepsAt >= 0 ? caption.slice(stepsAt).replace(STEP_HEADER, ' ') : '';

  // Where the ingredients start: a header, a bullet, or the first amount.
  const recipeMarker = beforeSteps.match(/\bhere(?:'|’)?s (?:the |my )?recipe\b[^\d¼½¾⅓⅔⅛]*/i);
  const candidates = [
    recipeMarker ? recipeMarker.index + recipeMarker[0].length : -1,
    beforeSteps.search(/\bingredients?\s*:/i),
    beforeSteps.search(/(?:^|\s)for (?:the )?[^:.!?]{1,40}:/i),
    beforeSteps.search(/(?:^|\s)[-•▪]\s*\S/),
    beforeSteps.search(new RegExp(`(?:^|\\s)${QTY}\\s*(?:${UNIT_WORDS})\\b`, 'i')),
  ].filter((index) => index >= 0);
  const ingredientsAt = candidates.length ? Math.min(...candidates) : -1;
  const intro = ingredientsAt >= 0 ? beforeSteps.slice(0, ingredientsAt) : beforeSteps;
  let ingredientText = ingredientsAt >= 0 ? beforeSteps.slice(ingredientsAt) : '';
  ingredientText = ingredientText.replace(SECTION_HEADER, '  ');

  const name = captionTitle(intro.replace(/\bhere(?:'|’)?s the recipe\b.*$/i, ''));
  const description = clean(intro.slice(intro.indexOf(name) + name.length).replace(/^[\s.,!…:-]+/, '').replace(/\bhere(?:'|’)?s the recipe\b.*$/i, '')).slice(0, 500);
  return {
    name,
    description,
    ingredientLines: ingredientItems(ingredientText.replace(EMOJI, ' ')),
    steps: captionSteps(clean(stepText)),
  };
}
