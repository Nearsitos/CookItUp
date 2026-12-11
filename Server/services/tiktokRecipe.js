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
  [/\bjal[ae]pe[nñ]o(s?)\b/gi, 'jalapeño$1'],
];

// Swaps playful ingredient names in a caption for the usual ones.
// Keeps the writer's capitals ("Parm" -> "Parmesan", "PARM" -> "PARMESAN").
export function standardNames(text) {
  return PLAYFUL_NAMES.reduce(
    (result, [pattern, name]) =>
      result.replace(pattern, (match, ...groups) => {
        const replaced = name.replace(/\$(\d)/g, (_, n) => groups[Number(n) - 1] ?? '');
        // Whole words in capitals stay in capitals ("PARM" -> "PARMESAN"); a
        // short form ("EVOO", "S&P") becomes ordinary words.
        const words = (value) => value.trim().split(/\s+/).length;
        if (match === match.toUpperCase() && /[A-Z]{2}/.test(match) && words(match) === words(replaced) && !/&/.test(match)) {
          return replaced.toUpperCase();
        }
        return /^[A-Z]/.test(match) ? replaced.charAt(0).toUpperCase() + replaced.slice(1) : replaced;
      }),
    String(text ?? ''),
  );
}

// --- Caption -> recipe ---------------------------------------------------------
const FRACTION = '¼½¾⅓⅔⅛';
const QTY = `(?:\\d+(?:[.,]\\d+)?(?:\\s*\\/\\s*\\d+)?|[${FRACTION}])`;
const UNIT_WORDS = 'Ibs|jars?|box(?:es)?|bags?|sprigs?|cups?|c|tbsps?|tablespoons?|tbs|tsps?|teaspoons?|oz|ounces?|lbs?|pounds?|g|grams?|kg|ml|l|liters?|cloves?|cans?|slices?|sticks?|pinch(?:es)?|dash(?:es)?|bunch(?:es)?|packages?|pkgs?|heads?|pieces?|large|medium|small';
const EMOJI = /\p{Extended_Pictographic}|️|‍/gu;

const SECTION_HEADER = /(?:^|\s)(?:for (?:the )?[^:.!?]{1,40}|ingredients?|you(?:'|’)ll need|what you need|sauce|marinade|dressing|topping|garnish|seasoning)\s*:\s*/gi;
// Where the steps start. Three ways captions write it:
// "Steps:" / "method:" (any capitals, with a colon), "DIRECTIONS" (all
// capitals), or "Directions" followed by a list, an emoji or a line break.
const STEP_WORDS = 'instructions?|directions?|method|steps?|preparation|how to make(?: it)?';
const STEP_HEADERS = [
  new RegExp(`\\b(?:${STEP_WORDS})\\s*:`, 'i'),
  /\b(?:INSTRUCTIONS?|DIRECTIONS?|METHOD|STEPS|PREPARATION|HOW TO MAKE(?: IT)?)\b(?!\s*\d)/,
  /\b(?:Instructions?|Directions?|Method|Steps|Preparation)\b(?=\s*(?:[-–•▪*+➡→]|\p{Extended_Pictographic}|\s{2}|(?:step\s*)?1[.):]))/u,
];
function findStepHeader(text, allCaps) {
  const headers = allCaps ? [new RegExp(STEP_HEADERS[0].source.replace('\\s*:', '\\b'), 'i')] : STEP_HEADERS;
  let best = null;
  for (const pattern of headers) {
    const match = text.match(pattern);
    if (match && (!best || match.index < best.index)) best = { index: match.index, length: match[0].length };
  }
  return best;
}

// A word in capitals, for section titles like "SEASONED FLOUR".
const CAPS_WORD = "[A-Z&][A-Z&'’]*";
const CAPS_RUN = new RegExp(`(^|\\s)((?:${CAPS_WORD}\\s+)*${CAPS_WORD})(?=\\s*(?:[-–•▪*+]\\s|:|$))`, 'g');

// Removes section titles written in capitals ("CHICKEN MARINADE", "SAUCE")
// that sit right before a list. Short single words ("BBQ") stay, and nothing
// is removed when the whole caption is in capitals.
function dropCapsTitles(text, allCaps) {
  if (allCaps) return text;
  return text.replace(CAPS_RUN, (match, space, run) => {
    const words = run.split(/\s+/);
    return words.length >= 2 || words[0].length >= 5 ? `${space}  ` : match;
  });
}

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
  // "juice of 1-2 limes", "bake at 350F for 20 minutes": a number after
  // these words belongs to the same item.
  const endsJoined = /\b(?:of|a|an|about|at|for|to|with|into|by|juice|zest)$/i;
  const merged = [];
  let carry = '';
  const parts = splitOutsideBrackets(text, startsItem).flatMap((part) =>
    // "1 avocado handful of cilantro": amount words without a number start
    // an item too.
    splitOutsideBrackets(part, /\s+(?=(?:a\s+)?(?:handful|splash|pinch|dash|drizzle|squeeze|sprinkle|bunch)\s+of\b)/gi),
  );
  for (const part of parts) {
    if (onlyAmount.test(part)) {
      carry = `${carry}${part} `;
      continue;
    }
    if (merged.length && !carry && endsJoined.test(merged[merged.length - 1])) {
      merged[merged.length - 1] += ` ${part}`;
      continue;
    }
    merged.push(`${carry}${part}`);
    carry = '';
  }
  if (carry.trim()) merged.push(carry.trim());
  return merged;
}

// Splits an ingredient section into single items.
// "oregano, cumin, paprika, and black pepper" -> one item each. Only for a
// list without amounts, so "1 jar of chickpeas, rinsed and pat dry" stays.
function splitPlainList(item) {
  if (new RegExp(`^(?:~\\s*)?${QTY}`).test(item)) return [item];
  const pieces = splitOutsideBrackets(item, /\s*,\s*(?:and\s+|or\s+)?/g);
  if (pieces.length < 3 || pieces.some((piece) => piece.split(/\s+/).length > 4)) return [item];
  return pieces;
}

function ingredientItems(section) {
  // Bullets ("- ", "-3 tbsp", "•") or the double spaces left where the
  // caption had line breaks. A short label before a colon ("marinade:",
  // "chickpeas:") starts a new group.
  const bulletOrBreak = /\s+[-–•▪*+]\s*|\s{2,}|^[-–•▪*+]\s*|(?:^|\s+)[A-Za-z][\w'’&-]{1,24}:\s*/g;
  return splitOutsideBrackets(section, bulletOrBreak)
    .flatMap((item) => {
      // "Seasoning: 1 tbsp paprika, 1 tsp cumin" and "3 tbsp oil + 8 garlic cloves"
      const body = item.replace(/^[^:\d]{1,30}:\s*(?=[\d¼½¾⅓⅔⅛~])/, '');
      const parts = splitOutsideBrackets(body, new RegExp(`\\s*(?:,|\\+|&)\\s*(?=(?:~\\s*)?${QTY}\\s*\\S)`, 'g'));
      return parts.length > 1 ? parts : [item];
    })
    // A line break that became a single space: split where a new amount starts.
    .flatMap(splitRunOn)
    .flatMap(splitPlainList)
    .map((item) => moveTrailingAmount(item.replace(/^[-–•▪*+~]\s*/, '').replace(/^(?:and|or)\s+/i, '').replace(/[.;,:]$/, '').trim()))
    .filter((item) => item.length > 1 && /[a-z]/i.test(item) && !/:$/.test(item))
    .slice(0, 60)
    .map((item) => item.slice(0, 200));
}

// "MAKE THE SAUCE Roast garlic…" -> "Make the sauce: Roast garlic…"
function stepTitle(step) {
  const match = step.match(new RegExp(`^((?:${CAPS_WORD}\\s+)*${CAPS_WORD}):?\\s+(?=[A-Z][a-z])`));
  if (!match || !/[A-Z]{2}/.test(match[1])) return step;
  const title = match[1].toLowerCase();
  return `${title.charAt(0).toUpperCase()}${title.slice(1)}: ${step.slice(match[0].length)}`;
}

function captionSteps(section) {
  // The number ("1.", "2)", "+ STEP 3:") is the separator, and is dropped.
  const numbered = /(?:^|\s+)(?:[-–•▪*+]\s*)?(?:step\s*)?\d{1,2}[.):]\s+/gi;
  let parts = splitOutsideBrackets(section, numbered);
  // No numbers: steps written as a bulleted list.
  if (parts.length < 2) parts = splitOutsideBrackets(section, /(?:^|\s+)[-–•▪*+]\s+|\s{2,}/g);
  // One block of several sentences: one step per sentence.
  if (parts.length === 1 && (parts[0].match(/[.!?](?:\s|$)/g) || []).length >= 3) {
    parts = parts[0].split(/(?<=[.!?])\s+(?=[A-Z])/);
  }
  return parts
    .map((step) => step.replace(/^[-–•▪*+]\s*/, '').replace(/^(?:step\s*)?\d{1,2}[.):]\s*/i, '').trim())
    .map(stepTitle)
    .map((step) => step.charAt(0).toUpperCase() + step.slice(1))
    .filter((step) => step.length > 3)
    .slice(0, 40)
    .map((step) => step.slice(0, 600));
}

// The first phrase of the caption, without emoji or "here's how I make it".
function captionTitle(intro) {
  const first = intro.split(/[!?…]|\.(?:\s|$)|\p{Extended_Pictographic}/u)[0] || '';
  return clean(first.split(/,\s*(?:here|this|it|and)\b/i)[0]).replace(/\s+recipe$/i, '').slice(0, 120);
}

// caption -> { name, description, ingredientLines, steps }
export function parseCaption(rawCaption) {
  // A pasted caption keeps its line breaks; they separate items like the
  // double spaces TikTok leaves.
  const caption = stripTags(String(rawCaption ?? '').replace(/[ \t]*\r?\n\s*/g, '  ')).replace(EMOJI, (m) => (m === '️' || m === '‍' ? '' : ` ${m} `));
  if (!caption.trim()) return { name: '', description: '', ingredientLines: [], steps: [] };

  // Where the steps start: a "Steps:" style header, else the first "1." (a
  // list starting at 1).
  const allCaps = caption === caption.toUpperCase();
  const header = findStepHeader(caption, allCaps);
  const stepsAt = header ? header.index : caption.search(/(?:^|\s)(?:[-–•▪*+]\s*)?(?:step\s*)?1[.):]\s+[A-Za-z]/i);
  const beforeSteps = stepsAt >= 0 ? caption.slice(0, stepsAt) : caption;
  const stepText = stepsAt >= 0 ? caption.slice(stepsAt + (header ? header.length : 0)) : '';

  // Where the ingredients start: a header, a bullet, or the first amount.
  const recipeMarker = beforeSteps.match(/\bhere(?:'|’)?s (?:the |my )?recipe\b[^\d¼½¾⅓⅔⅛]*/i);
  const candidates = [
    recipeMarker ? recipeMarker.index + recipeMarker[0].length : -1,
    beforeSteps.search(/\b(?:ingredients?(?:\s+you(?:'|’)ll\s+need)?|you(?:'|’)ll\s+need|what\s+you(?:'|’)ll\s+need|what\s+you\s+need)\s*:/i),
    allCaps ? -1 : beforeSteps.search(/\b(?:INGREDIENTS?|Ingredients?)\b/),
    beforeSteps.search(/(?:^|\s)for (?:the )?[^:.!?]{1,40}:/i),
    beforeSteps.search(/(?:^|\s)[-•▪+]\s*\S/),
    beforeSteps.search(new RegExp(`(?:^|\\s)${QTY}\\s*(?:${UNIT_WORDS})\\b`, 'i')),
  ].filter((index) => index >= 0);
  const ingredientsAt = candidates.length ? Math.min(...candidates) : -1;
  const intro = ingredientsAt >= 0 ? beforeSteps.slice(0, ingredientsAt) : beforeSteps;
  let ingredientText = ingredientsAt >= 0 ? beforeSteps.slice(ingredientsAt) : '';
  ingredientText = dropCapsTitles(
    ingredientText
      .replace(/^\s*(?:ingredients?(?:\s+you(?:'|’)ll\s+need)?|what\s+you(?:'|’)ll\s+need)\s*:?/i, '  ')
      .replace(SECTION_HEADER, '  '),
    allCaps,
  );

  const name = captionTitle(intro.replace(/\bhere(?:'|’)?s the recipe\b.*$/i, ''));
  const description = clean(intro.slice(intro.indexOf(name) + name.length).replace(/^[\s.,!…:-]+/, '').replace(/^recipe\b[\s.,!:-]*/i, '').replace(/\bhere(?:'|’)?s the recipe\b.*$/i, '')).slice(0, 500);
  // A cooking step written among the ingredients ("bake in the oven at 350F
  // for 20 minutes") goes to the steps.
  const isStep = (item) =>
    /^(?:bake|cook|mix|combine|stir|preheat|roast|fry|air fry|grill|toss|serve|marinate|whisk|boil|simmer|sear|let|place|pour|blend|heat|assemble|refrigerate|chill|rest)\b(?!\s+of\b)/i.test(item) &&
    item.split(/\s+/).length >= 4;
  const allItems = ingredientItems(ingredientText.replace(EMOJI, ' '));
  const straySteps = allItems.filter(isStep).map((step) => step.charAt(0).toUpperCase() + step.slice(1));

  // A caption in all capitals reads better as ordinary text.
  const tidy = (text) => {
    if (!allCaps) return text;
    const lower = text.toLowerCase();
    return lower.charAt(0).toUpperCase() + lower.slice(1);
  };
  return {
    name: tidy(name).charAt(0).toUpperCase() + tidy(name).slice(1),
    description: tidy(description),
    ingredientLines: allItems.filter((item) => !isStep(item)).map(tidy),
    // Emoji between steps ("➡️ Rinse ➡️ Boil") work as bullets.
    steps: [...straySteps, ...captionSteps(stepText.replace(EMOJI, (m) => (m === '\uFE0F' || m === '\u200D' ? '' : ' • ')).replace(/[ \t]{3,}/g, '  ').trim())].map(tidy),
  };
}
