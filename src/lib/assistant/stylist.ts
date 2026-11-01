// Smart stylist: reads a shopper's message like "carnival brown cream 100k" or
// "black/white male 100k" and pulls out the filters — who it's for, colours, budget,
// occasion and item type. Products are then searched with these FILTERS ONLY, never with
// the whole sentence (searching "to get a drip for carnival…" word for word found nothing).
// Pure functions: shared by the chat widget and the server.

export type Gender = "female" | "male";

export interface StyleQuery {
  gender: Gender | null;
  /** Normalised colour names, e.g. ["brown", "cream"]. */
  colors: string[];
  /** Budget in Naira (e.g. 100000 for "100k"). */
  maxPrice: number | null;
  occasion: string | null;
  /** One product-type word to narrow the search, e.g. "dress", "agbada", "sneakers". */
  item: string | null;
  /** True when the message is a shopping request the stylist should answer with products. */
  isShopping: boolean;
}

// Colour words shoppers use → the colour we search for. Synonyms are matched too.
const COLOR_WORDS: Record<string, string> = {
  black: "black", white: "white", "off white": "white", offwhite: "white", ivory: "cream", cream: "cream", beige: "cream", nude: "cream",
  brown: "brown", chocolate: "brown", coffee: "brown", tan: "brown", camel: "brown", khaki: "brown", mocha: "brown",
  red: "red", blush: "pink", rose: "pink", champagne: "cream", indigo: "blue", sky: "blue", wine: "wine", burgundy: "wine", maroon: "wine", pink: "pink", "baby pink": "pink", "hot pink": "pink", fuchsia: "pink",
  blue: "blue", navy: "blue", "sky blue": "blue", denim: "blue", green: "green", olive: "green", emerald: "green", mint: "green",
  yellow: "yellow", mustard: "yellow", orange: "orange", peach: "orange", purple: "purple", lilac: "purple", lavender: "purple", violet: "purple",
  grey: "grey", gray: "grey", ash: "grey", silver: "silver", gold: "gold", golden: "gold", multicolour: "multi", multicolor: "multi",
};
/** What a colour also goes by in product colour names (searched together). */
export const COLOR_ALIASES: Record<string, string[]> = {
  white: ["white", "off white", "off-white"],
  cream: ["cream", "beige", "ivory", "nude", "champagne", "off white", "off-white"],
  brown: ["brown", "chocolate", "coffee", "tan", "camel", "khaki", "mocha"],
  wine: ["wine", "burgundy", "maroon"],
  pink: ["pink", "fuchsia", "blush", "rose"],
  blue: ["blue", "navy", "denim", "indigo", "sky"],
  green: ["green", "olive", "emerald", "mint"],
  yellow: ["yellow", "mustard"],
  orange: ["orange", "peach"],
  purple: ["purple", "lilac", "lavender", "violet"],
  grey: ["grey", "gray", "ash"],
  gold: ["gold", "golden"],
};

const OCCASIONS: [RegExp, string][] = [
  [/\bcarni(val)?\b/, "carnival"], [/\bowambe\b|\bparty\b|\bparties\b/, "party"], [/\bwedding\b|\btrad(itional)? wedding\b/, "wedding"],
  [/\bchurch\b|\bsunday service\b/, "church"], [/\bbirthday\b|\bbday\b/, "birthday"], [/\bdate( night)?\b|\bdinner\b/, "date"],
  [/\bclub(bing)?\b|\bnight ?out\b/, "club"], [/\bbeach\b|\bvacation\b|\bholiday\b/, "beach"], [/\bwork\b|\boffice\b|\binterview\b/, "work"],
  [/\bschool\b|\bcampus\b|\bclass\b/, "school"], [/\bfestival\b|\bdetty december\b|\bconcert\b/, "festival"], [/\bstreet\b|\bcasual\b|\beveryday\b/, "casual"],
];

// Item words → the one word we narrow the search with. Female / male items also tell us who it's for.
const FEMALE_ITEMS = ["gown", "dress", "skirt", "blouse", "bodycon", "jumpsuit", "crop top", "heels", "sandals", "purse", "handbag", "bag", "corset", "bra", "leggings", "two piece", "matching set"];
const MALE_ITEMS = ["agbada", "senator", "kaftan", "kaftan set", "native", "jalabiya"];
const ITEMS = ["gown", "dress", "skirt", "blouse", "jumpsuit", "top", "shirt", "t-shirt", "tee", "hoodie", "jacket", "joggers", "cargo", "pants", "trousers", "jeans", "shorts", "sneakers", "shoes", "slides", "sandals", "heels", "bag", "agbada", "senator", "kaftan", "set", "jersey", "polo"];

const FEMALE = /\b(babe|sis|sister|girl|girls|female|woman|women|lady|ladies|her|she|wife|gf|girlfriend|queen|baddie|mum|mom|mummy|daughter|niece|aunty|auntie)\b/;
const MALE = /\b(bro|brother|guy|guys|male|man|men|boy|boys|him|he|husband|hubby|bf|boyfriend|king|dad|daddy|son|nephew|uncle|male drip)\b/;

/** "100k" → 100000, "1.5m" → 1500000, "₦85,000" → 85000, "100000" → 100000. */
export function parseBudget(text: string): number | null {
  const t = text.toLowerCase().replace(/,(?=\d{3}\b)/g, "");
  const m = t.match(/(?:₦|ngn|naira|n)?\s*(\d+(?:\.\d+)?)\s*(k|m|million|thousand)\b/) ?? t.match(/(?:₦|ngn\s?|n(?=\d))(\d{4,9})\b/) ?? t.match(/\b(\d{4,9})\b(?!\s*(?:pcs|pieces|cm|kg))/);
  if (!m) return null;
  const n = Number(m[1]);
  const unit = m[2];
  const value = unit === "k" || unit === "thousand" ? n * 1000 : unit === "m" || unit === "million" ? n * 1_000_000 : n;
  return value >= 500 && value <= 100_000_000 ? Math.round(value) : null;
}

export function parseColors(text: string): string[] {
  const t = ` ${text.toLowerCase().replace(/[^a-z\s]/g, " ").replace(/\s+/g, " ")} `;
  // Find every colour word with where it appears, longer names first ("off white" before "white").
  const hits: { at: number; color: string }[] = [];
  const taken: [number, number][] = [];
  for (const word of Object.keys(COLOR_WORDS).sort((a, b) => b.length - a.length)) {
    let from = 0;
    for (let at = t.indexOf(` ${word} `, from); at !== -1; at = t.indexOf(` ${word} `, from)) {
      from = at + 1;
      if (taken.some(([s0, e0]) => at + 1 < e0 && at + 1 + word.length > s0)) continue; // part of a longer name
      taken.push([at + 1, at + 1 + word.length]);
      hits.push({ at, color: COLOR_WORDS[word] });
    }
  }
  // In the order the shopper wrote them.
  const out: string[] = [];
  for (const h of hits.sort((a, b) => a.at - b.at)) if (!out.includes(h.color)) out.push(h.color);
  return out.slice(0, 4);
}

export function parseGender(text: string): Gender | null {
  const t = text.toLowerCase();
  const female = FEMALE.test(t) || FEMALE_ITEMS.some((w) => new RegExp(`\\b${w}s?\\b`).test(t));
  const male = MALE.test(t) || MALE_ITEMS.some((w) => new RegExp(`\\b${w}s?\\b`).test(t));
  if (female && !male) return "female";
  if (male && !female) return "male";
  return null;
}

export function parseQuery(text: string): StyleQuery {
  const t = text.toLowerCase();
  const colors = parseColors(t);
  const maxPrice = parseBudget(t);
  const occasion = OCCASIONS.find(([re]) => re.test(t))?.[1] ?? null;
  const item = ITEMS.find((w) => new RegExp(`\\b${w.replace("-", "[- ]?")}s?\\b`).test(t)) ?? null;
  const gender = parseGender(t);
  const wantsDrip = /\b(drip|outfit|fit|look|wear|cloth|clothes|clothing|style|slay|buy|need|want|looking for|show me|find|get me|recommend|suggest)\b/.test(t);
  // Colour or budget (or an occasion / item with a shopping word) means: show products.
  const isShopping = colors.length > 0 || maxPrice !== null || item !== null || (occasion !== null && wantsDrip) || (gender !== null && wantsDrip);
  return { gender, colors, maxPrice, occasion, item, isShopping };
}

/** "100k" style budget for replies. */
export function budgetLabel(naira: number): string {
  if (naira >= 1_000_000) return `${+(naira / 1_000_000).toFixed(2)}m`;
  if (naira >= 1000) return `${+(naira / 1000).toFixed(1)}k`;
  return `₦${naira}`;
}

/** "brown & cream" / "black, white & red". */
export function colorLabel(colors: string[]): string {
  if (colors.length <= 1) return colors[0] ?? "";
  return `${colors.slice(0, -1).join(", ")} & ${colors[colors.length - 1]}`;
}

/** The question when we can't tell who the drip is for. */
export const WHO_IS_IT_FOR = "Is this drip for you or for babe? Female or Male? 👩👨";

/**
 * The stylist's opening line, e.g. "Got you sis! For carnival brown & cream under 100k, I found 3 drips for you 💖"
 * or "Got you bro! Black & white male drips under 100k — I found 3 for you 🔥".
 */
export function stylistLine(q: Pick<StyleQuery, "gender" | "colors" | "maxPrice" | "occasion" | "item">, found: number, relaxed: "none" | "colors" | "budget" | "all"): string {
  const sis = q.gender !== "male";
  const hi = sis ? "Got you sis!" : "Got you bro!";
  const what = [q.occasion, colorLabel(q.colors), q.item ? (q.item.endsWith("s") ? q.item : `${q.item}s`) : sis ? "" : "male drips"].filter(Boolean).join(" ").trim();
  const budget = q.maxPrice ? ` under ${budgetLabel(q.maxPrice)}` : "";
  const end = sis ? "💖" : "🔥";
  if (found === 0) return `${sis ? "Aww sis" : "Ah bro"}, nothing matches ${what || "that"}${budget} right now 😢 Let me connect you to WhatsApp so the team can help you right away! 💖`;
  const n = found === 1 ? "1 piece" : `${found} ${sis ? "drips" : "fits"}`;
  if (relaxed === "none") {
    if (sis) return `${hi} For ${what || "you"}${budget}, I found ${n} for you ${end}`;
    const cap = what ? what[0].toUpperCase() + what.slice(1) : "Drips";
    return `${hi} ${cap}${budget} — I found ${n} for you ${end}`;
  }
  const missed = relaxed === "colors" ? `${colorLabel(q.colors)} isn't in stock${budget} right now` : relaxed === "budget" ? `nothing ${colorLabel(q.colors)} is under ${budgetLabel(q.maxPrice ?? 0)} yet` : "no exact match yet";
  return `${hi} ${missed[0].toUpperCase()}${missed.slice(1)}, so here are the closest ${n} ${end}`;
}

/** A colour plus everything it also goes by (for searching product colour names). */
export function colorSearchTerms(colors: string[]): string[] {
  return [...new Set(colors.flatMap((c) => COLOR_ALIASES[c] ?? [c]))];
}
