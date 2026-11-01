// ATTITUDE mini HARU / JIN — shared between the chat widget and the server.
import type { CharacterId, DripAction } from "./characters";
import { STORE_FAQ } from "./faq";

export const ASSISTANT_NAME = "ATTITUDE mini HARU";
export const MAX_MESSAGE_CHARS = 800;
export const MAX_HISTORY = 16;

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export interface ProductSuggestion {
  name: string;
  slug?: string;
  /** Sizes/colours that can go straight into the cart from the chat. */
  variants?: { id: string; label: string; inStock: boolean }[];
  href: string;
  price: string;
  wasPrice: string | null;
  /** Kobo amounts so the chat card can show the shopper's display currency. */
  priceMinor?: number;
  wasPriceMinor?: number | null;
  image: string | null;
  inStock: boolean;
}

export interface AssistantReply {
  reply: string;
  products: ProductSuggestion[];
  /** Animation for the character to play (see characters.ts). */
  action?: DripAction | null;
  /** The stylist who answered (Haru = female, Jin = male); the chat switches tab to them. */
  character?: CharacterId;
  /** Quick-reply buttons, e.g. Female 👩 / Male 👨 when we can't tell who the drip is for. */
  choices?: { label: string; value: "female" | "male" }[];
}

/** Clean, family-friendly jokes used by basic mode (no AI key needed). */
export const JOKES = [
  "Why did the dress break up with the hanger? It felt too hung up on the relationship! 😂",
  "My jeans and I have a lot in common — we both get a little tight after the holidays. 👖",
  "Why did the sneaker go to therapy? It had too many sole problems! 👟",
  "What did the handbag say to the purse? “You complete my look… and my snacks.” 👜",
  "I told my wardrobe a secret. Now it won’t stop closet-ing about it! 🤭",
  "Why don’t T-shirts ever win arguments? They always get pressed! 👕",
  "My heels and I are like Lagos traffic — slow, stylish and full of attitude. 👠",
  "Why was the belt arrested? It held up a pair of trousers! 🚔",
  "What’s a DJ’s favourite fabric? Remix-cotton, obviously! 🎧",
  "I wanted to buy camouflage pants… but I couldn’t find any! 🙈",
];

/** Fun questions the assistant can ask shoppers (basic mode). */
export const FUN_QUESTIONS = [
  "Quick one! 💗 If your outfit today was a song, what song would it be?",
  "Sneakers or heels — which one is more *you*? 👟👠",
  "Pink, black or white: what's your power colour this season?",
  "Are you dressing for a party, work, church, or just to slay at home? 💅",
  "Be honest: how many bags is “too many bags”? I say there's no such thing! 👜",
  "What's one piece in your wardrobe you can't live without?",
];

/** Text that is safe to read aloud: no emojis, markdown or URLs. */
export function speakable(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\((\/[^)\s]*)\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/(^|\s)\/[\w\-/?=&]+/g, "$1")
    .replace(/[*_#`~>]/g, "")
    .replace(/\p{Extended_Pictographic}|️|‍/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Splits text into plain parts and internal links ([label](/path) or bare /path). */
export function linkify(text: string): ({ type: "text"; value: string } | { type: "link"; label: string; href: string })[] {
  const out: ({ type: "text"; value: string } | { type: "link"; label: string; href: string })[] = [];
  const re = /\[([^\]]{1,80})\]\((\/[\w\-/?=&%.]*)\)|(^|[\s(])(\/(?:shop|products|collections|search|cart|checkout|track-order|contact|faq|feedback|account|about|shipping-policy|returns-policy|privacy-policy|terms)[\w\-/?=&%]*)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m[1]) {
      if (m.index > last) out.push({ type: "text", value: text.slice(last, m.index) });
      out.push({ type: "link", label: m[1], href: m[2] });
    } else {
      const start = m.index + m[3].length;
      if (start > last) out.push({ type: "text", value: text.slice(last, start) });
      const href = m[4].replace(/[.,!?)]+$/, "");
      out.push({ type: "link", label: href, href });
      last = start + href.length;
      re.lastIndex = last;
      continue;
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ type: "text", value: text.slice(last) });
  return out;
}

/**
 * Basic mode: friendly scripted answers used when no AI key is configured
 * (or the AI is unavailable). It only states things that are always true
 * about this site and points to the right page.
 */
export function basicReply(input: string, seed = Date.now(), character: CharacterId = "haru"): string {
  const jin = character === "jin";
  const t = input.toLowerCase();
  const pick = <T,>(arr: T[]) => arr[Math.abs(seed) % arr.length];
  if (/joke|funny|laugh|make me (smile|happy)/.test(t)) return `${pick(JOKES)}\n\nWant another one? Just say “joke” again! 😄`;
  if (/question|quiz|ask me|bored|play/.test(t)) return pick(FUN_QUESTIONS);
  if (/track|where is my order|order status|my order/.test(t)) return "You can check your order anytime on [Track your order](/track-order) — you'll need your order number and the email you used. 📦";
  if (/deliver|shipping|ship|dispatch|how long/.test(t)) return `${STORE_FAQ.delivery} 🚚 More details on our [Shipping policy](/shipping-policy).`;
  if (/return|refund|exchange/.test(t)) return "No stress! Our [Returns & refunds](/returns-policy) page explains how returns and exchanges work. 💗";
  if (/pay|paystack|card|transfer/.test(t)) return `${STORE_FAQ.payment} 🔒`;
  if (/contact|phone|email|whatsapp|human|talk to/.test(t)) return "You can reach the Attitude Collections team on our [Contact page](/contact). 💌";
  if (/size|fit/.test(t)) return `${STORE_FAQ.size} 📏`;
  if (/feedback|review|complain/.test(t)) return "I'd love to hear it! Share your experience with hearts on our [Feedback page](/feedback). 💗";
  // Never search the whole sentence (it finds nothing): shopping messages go to the stylist
  // search with filters; this is only the backup when that can't be reached.
  if (/(?:find|looking for|want|need|show me|buy)\s/.test(t)) return `Let's find your drip! 🛍️ Tell me the colour, your budget and who it's for, like “brown & cream female 100k”, or browse [the whole shop](/shop).`;
  if (/who are you|what('s| is) your name|are you (haru|jin)|your name/.test(t))
    return jin
      ? "I am Jin! 😎 DJ ATTITUDE mini JIN, your fit buddy for the Attitude men's collection. I'm not Haru — she's my teammate for the women's side."
      : "I am Haru! 💖 DJ ATTITUDE mini HARU, your drip bestie for the Attitude women's collection. I'm not Jin — he's my teammate for the men's side.";
  if (/^(hi|hello|hey|yo|good (morning|afternoon|evening))/.test(t))
    return jin
      ? "I am Jin! 😎 I can find your fit from the men's collection, help with sizes, explain delivery and returns, or tell you a joke. What are we shopping for today, fam?"
      : "I am Haru! 💖 I can find your fit from the women's collection, help with sizes, explain delivery and returns, or tell you a joke. What are we shopping for today, cutie?";
  if (/men|women|bag|shoe|sneaker|dress|shirt|top|jean/.test(t)) return `Let's shop! 🛍️ Tell me the colour and your budget, like “black & white 100k”, or browse [the whole shop](/shop).`;
  return jin
    ? "Tell me what you're looking for, bro: colour, budget and the vibe (e.g. “black & white male 100k”) and I'll pull up the drips 🔥"
    : "Tell me what you're looking for, sis: colour, budget and the occasion (e.g. “carnival brown & cream 100k”) and I'll pull up the drips 💖";
}
