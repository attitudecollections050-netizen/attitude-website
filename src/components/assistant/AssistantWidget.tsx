"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import { AudioLines, Check, Eye, Mic, MicOff, Palette, Ruler, SendHorizontal, ShoppingBag, Shirt, Sparkles, Volume2, VolumeX, X } from "lucide-react";
import { MAX_MESSAGE_CHARS, basicReply, linkify, type AssistantReply, type ChatTurn, type ProductSuggestion } from "@/lib/assistant/shared";
import { getConsent, browserOptedOut } from "@/lib/analytics/client";
import { SmartImage } from "@/components/ui/SmartImage";
import { cn } from "@/lib/cn";
import { useTranslations } from "next-intl";
import { useMoney } from "@/components/intl/PreferencesProvider";
import { DripBaby } from "./DripBaby";
import { DripStage } from "./DripStage";
import { useCart } from "@/components/cart/CartProvider";
import { onDrip } from "@/lib/assistant/events";
import { audienceOf } from "@/lib/catalog/free-size";
import { WHATSAPP_HANDOFF } from "@/lib/assistant/faq";
import { WhatsAppLink } from "@/components/ui/WhatsAppLink";
import { parseQuery } from "@/lib/assistant/stylist";
import { CHARACTERS, DEFAULT_LOOK, actionLine, asCharacter, sweetWord, type CharacterId, type DripAction, type ModelLook } from "@/lib/assistant/characters";
import { RECOGNITION_LANG, VOICES, canSpeak, englishVoices, getRecognitionCtor, pickVoice, primeVoices, requestMicrophone, saveVoiceName, savedVoiceName, speak, stopSpeaking, type Recognition } from "./voice";

interface Message extends ChatTurn {
  id: string;
  products?: ProductSuggestion[];
  /** "Female 👩 / Male 👨" quick replies, and the request to repeat once answered. */
  choices?: AssistantReply["choices"];
  retry?: string;
}
type Audience = "female" | "male";
const AUD_KEY = "ac_stylist_audience";
const audienceFor = (c: CharacterId): Audience => (c === "haru" ? "female" : "male");

// Haru and Jin each keep their own conversation (v2: older shared chats are cleared).
const chatKey = (c: CharacterId) => `ac_mascot_chat_v2_${c}`;
const OLD_CHAT_KEYS = ["ac_drip_chat", "ac_mini_chat"];
const CHAR_KEY = "ac_drip_character";
const LOOK_KEY = "ac_drip_look";
const GREETED_KEY = "ac_mini_greeted";
const VOICE_KEY = "ac_mini_voice";
const welcome = (c: CharacterId): Message => ({
  id: "welcome",
  role: "assistant",
  content:
    c === "haru"
      ? "Hi I'm Haru! 💖 Welcome to Attitude Collections, cutie. Tell me your size, style and budget and I'll find your perfect fit, match your top with your pants, and answer anything about the store!"
      : "Yo, I'm Jin! 😎 Welcome to Attitude Collections, fam. Tell me your height, fit (baggy, slim, vintage) and budget — I'll find your fit, check your size and match the whole look.",
});
const CHIPS = [
  { label: "Style me ✨", text: "Style me! Ask me what you need to know to pick my fit." },
  { label: "Baggy & cargo pants 👖", text: "Show me baggy and cargo pants" },
  { label: "Hoodies & shirts 👕", text: "Show me hoodies, shirts and jerseys" },
  { label: "My size? 📏", text: "Help me find my size" },
  { label: "Delivery to Lagos/Abuja 🚚", text: "How long does delivery take to Lagos and Abuja?" },
  { label: "Check my combo 😂", text: "I want to wear yellow pants with a red shirt. Be honest and fix my combo!" },
];
const GREET: Record<CharacterId, string> = {
  haru: "Hey bestie, I'm Haru! Let's find your slay fit 💖",
  jin: "Yo bro, I'm Jin! Let's get your drip right 🔥",
};
const FREE_SIZE_LINE: Record<CharacterId, string> = {
  haru: "Bestie, good news! This one is FREE SIZE 💖 It fits S, M, L, XL (UK 6–14) because it's super stretchy. It will hug your body perfectly!",
  jin: "Bro, this one is ONE SIZE, free size — stretchy so it fits you, no stress on size!",
};
/** Browsers only allow speech once the visitor has tapped or typed on the page. */
const hasBeenActive = () => (typeof navigator !== "undefined" && (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation?.hasBeenActive) ?? false;
/** How long a one-off action plays before the character relaxes again. */
const ACTION_MS = 3600;

/** Pages where the chat stays out of the way (payment and account flows, admin). */
const hiddenOn = (path: string) => /^\/(checkout|admin|order)(\/|$)/.test(path);

function load<T>(key: string, fallback: T): T {
  try {
    const raw = sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function save(key: string, value: unknown) {
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch {}
}
const uid = () => Math.random().toString(36).slice(2, 10);

export function AssistantWidget({ whatsapp = null }: { whatsapp?: string | null }) {
  const pathname = usePathname();
  const reduce = useReducedMotion();
  // Window labels follow the shopper's language; Dj Attitude Mini herself chats in English.
  const t = useTranslations("assistant");
  const [open, setOpen] = useState(false);
  const [character, setCharacter] = useState<CharacterId>("haru");
  const [looks, setLooks] = useState<Record<CharacterId, ModelLook>>(DEFAULT_LOOK);
  const [customize, setCustomize] = useState(false);
  const [stage, setStage] = useState<{ action: DripAction; key: number; caption: string | null; images: (string | null)[] }>({ action: "pose", key: 0, caption: null, images: [] });
  const [popup, setPopup] = useState(false);
  const [chats, setChats] = useState<Record<CharacterId, Message[]>>({ haru: [welcome("haru")], jin: [welcome("jin")] });
  const messages = chats[character];
  const setChat = useCallback((who: CharacterId, update: (prev: Message[]) => Message[]) => setChats((all) => ({ ...all, [who]: update(all[who]) })), []);
  const [input, setInput] = useState("");
  const [pending, setPending] = useState(false);
  const [mode, setMode] = useState<"ai" | "basic" | "unknown">("unknown");
  const [voiceOn, setVoiceOn] = useState(false);
  // null = never chosen (then short announcements like "free size!" are read aloud), false = muted.
  const [voicePref, setVoicePref] = useState<boolean | null>(null);
  const [manualPick, setManualPick] = useState(false);
  // Who the shopper is dressing, once known (a tab they picked or their "Female/Male" answer).
  const [audience, setAudienceState] = useState<Audience | null>(null);
  const setAudience = useCallback((a: Audience | null) => {
    setAudienceState(a);
    save(AUD_KEY, a);
  }, []);
  const swapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [talking, setTalking] = useState(false);
  const [listening, setListening] = useState(false);
  const [micSupported, setMicSupported] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(false);
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  const [voicePicker, setVoicePicker] = useState<{ name: string; lang: string }[] | null>(null);
  const [voiceName, setVoiceName] = useState<string | null>(null);
  const [greeting, setGreeting] = useState(false);
  const [restored, setRestored] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const recRef = useRef<Recognition | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const launcherRef = useRef<HTMLButtonElement>(null);

  // Restore the conversation for this browser tab.
  useEffect(() => {
    const t = setTimeout(() => {
      const c = asCharacter(load<string>(CHAR_KEY, "haru"));
      setCharacter(c);
      setLooks({ ...DEFAULT_LOOK, ...load<Partial<Record<CharacterId, ModelLook>>>(LOOK_KEY, {}) });
      setChats({ haru: load<Message[]>(chatKey("haru"), [welcome("haru")]), jin: load<Message[]>(chatKey("jin"), [welcome("jin")]) });
      try {
        OLD_CHAT_KEYS.forEach((k) => sessionStorage.removeItem(k));
      } catch {}
      setAudienceState(load<Audience | null>(AUD_KEY, null));
      const pref = load<boolean | null>(VOICE_KEY, null);
      setVoicePref(pref);
      setVoiceOn(Boolean(pref));
      setMicSupported(Boolean(getRecognitionCtor()));
      setSpeechSupported(canSpeak());
      primeVoices();
      setRestored(true);
    }, 0);
    return () => clearTimeout(t);
  }, []);
  // Save only after restoring, so the first render can't overwrite the saved chat.
  useEffect(() => {
    if (!restored) return;
    save(chatKey("haru"), chats.haru.slice(-30));
    save(chatKey("jin"), chats.jin.slice(-30));
  }, [chats, restored]);
  const toggleVoice = (next: boolean) => {
    setVoiceOn(next);
    setVoicePref(next);
    save(VOICE_KEY, next);
  };
  useEffect(() => {
    if (!restored) return;
    save(CHAR_KEY, character);
    save(LOOK_KEY, looks);
  }, [character, looks, restored]);

  // The character's moves: play an action, then relax back into a street pose.
  const perform = useCallback((action: DripAction, caption: string | null = null, images: (string | null)[] = []) => {
    setStage((s) => ({ action, key: s.key + 1, caption, images }));
  }, []);
  useEffect(() => {
    if (stage.action === "pose" || stage.action === "idle") return;
    const loops = stage.action === "dance" || stage.action === "celebrate" || stage.action === "strut";
    const t = setTimeout(() => setStage((s) => ({ ...s, action: "pose", caption: null })), loops ? ACTION_MS * 1.6 : ACTION_MS);
    return () => clearTimeout(t);
  }, [stage.action, stage.key]);
  // Pop up beside the chat button when something happens while the chat is closed.
  const flash = useCallback(
    (action: DripAction, caption: string | null = null) => {
      perform(action, caption);
      setPopup(true);
    },
    [perform],
  );
  useEffect(() => {
    if (!popup) return;
    const t = setTimeout(() => setPopup(false), ACTION_MS);
    return () => clearTimeout(t);
  }, [popup, stage.key]);
  const say = useCallback(
    (text: string, who?: CharacterId) => {
      speak(text, { onStart: () => setTalking(true), onEnd: () => setTalking(false) }, who ?? character);
    },
    [character],
  );

  /** Swaps mascots with a little hand-off: the current one waves "Jin got you!", then the other says hi. Returns the delay. */
  const autoSwitch = useCallback(
    (next: CharacterId, quiet = false) => {
      if (next === character) return 0;
      if (swapTimer.current) clearTimeout(swapTimer.current);
      if (quiet) {
        setCharacter(next);
        return 0;
      }
      const handoff = next === "jin" ? "Jin got you! 👋" : "Haru got you! 👋";
      if (open) perform("wave", handoff);
      else flash("wave", handoff);
      swapTimer.current = setTimeout(() => {
        setCharacter(next);
        if (open) perform("wave", GREET[next]);
        else flash("wave", GREET[next]);
        if (voiceOn) speak(GREET[next], { onStart: () => setTalking(true), onEnd: () => setTalking(false) }, next);
      }, 1500);
      return 1500;
    },
    [character, open, perform, flash, voiceOn],
  );

  useEffect(
    () =>
      onDrip((e) => {
        if (e.type === "open_chat") {
          setCharacter(e.character);
          setManualPick(true);
          setOpen(true);
          perform("wave", GREET[e.character]);
          return;
        }
        if (e.type === "context") {
          const next: CharacterId | null = e.audience === "women" ? "haru" : e.audience === "men" ? "jin" : null;
          const who = next ?? character;
          const delay = next && next !== character ? autoSwitch(next) : 0;
          if (e.freeSize) {
            setTimeout(() => {
              const line = FREE_SIZE_LINE[who];
              if (open) perform("celebrate", line);
              else flash("celebrate", line);
              if (voiceOn || (voicePref === null && hasBeenActive())) say(line, who);
            }, delay + (delay ? 2600 : 0));
          }
          return;
        }
        const action: DripAction = e.type === "add_to_cart" ? (character === "haru" ? "blow_kiss" : "dab") : "celebrate";
        const line = e.type === "add_to_cart" ? actionLine("dab", character) : actionLine("celebrate", character);
        if (open) perform(action, line);
        else flash(action, line);
      }),
    [flash, perform, open, character, voiceOn, voicePref, autoSwitch, say],
  );

  // Women's pages get Haru, men's pages get Jin; elsewhere Haru (unless the shopper picked Jin).
  // Product pages report their side through a "context" event instead.
  useEffect(() => {
    if (!restored || pathname.startsWith("/products/")) return;
    const side = audienceOf(pathname);
    const t = setTimeout(() => {
      if (side === "women") autoSwitch("haru");
      else if (side === "men") autoSwitch("jin");
      else if (!manualPick && character !== "haru") autoSwitch("haru", true);
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- react to page changes only
  }, [pathname, restored]);

  // A one-time hello bubble, after the cookie question has been answered.
  useEffect(() => {
    if (load<boolean>(GREETED_KEY, false)) return;
    const t = setInterval(() => {
      if (getConsent() === null && !browserOptedOut()) return;
      clearInterval(t);
      setGreeting(true);
      save(GREETED_KEY, true);
    }, 7000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: reduce ? "auto" : "smooth" });
  }, [messages, pending, reduce]);

  const stopAll = useCallback(() => {
    stopSpeaking();
    setTalking(false);
    recRef.current?.abort();
    setListening(false);
  }, []);
  useEffect(() => stopAll, [stopAll]);
  const closePanel = useCallback(() => {
    stopAll();
    setOpen(false);
    flash("wave");
  }, [stopAll, flash]);

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => inputRef.current?.focus(), 250);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        stopAll();
        setOpen(false);
        launcherRef.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      clearTimeout(t);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, stopAll]);



  const send = useCallback(
    async (raw: string, opts: { spoken?: boolean; audience?: Audience; serverText?: string } = {}) => {
      const text = raw.trim().slice(0, MAX_MESSAGE_CHARS);
      if (!text || pending) return;
      stopSpeaking();
      const userMsg: Message = { id: uid(), role: "user", content: text };
      // What the server reads as the request (e.g. the original "brown cream 100k" after the shopper taps "Female").
      const asked = (opts.serverText ?? text).slice(0, MAX_MESSAGE_CHARS);
      // Shopping requests always go to the stylist search (it works even without the AI).
      const shopping = parseQuery(asked).isShopping;
      // The reply belongs to whoever was asked, even if the shopper switches mascots meanwhile.
      const who = character;
      const next = [...messages, userMsg];
      setChat(who, () => next);
      setInput("");
      setPending(true);
      perform("think", "");
      const speakReply = voiceOn || opts.spoken;

      const answerBasic = () => {
        const reply = basicReply(text, Date.now(), who);
        setMode("basic");
        return { reply, products: [] as ProductSuggestion[] };
      };

      let result: AssistantReply;
      if (mode === "basic" && !shopping) {
        await new Promise((r) => setTimeout(r, 450));
        result = answerBasic();
      } else {
        try {
          const history = next.filter((m) => m.id !== "welcome").map(({ role, content }) => ({ role, content }));
          history[history.length - 1] = { role: "user", content: asked };
          const res = await fetch("/api/assistant", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ character: who, audience: opts.audience ?? audience, messages: history }),
          });
          const data = (await res.json().catch(() => ({}))) as Partial<AssistantReply> & { offline?: boolean; error?: string };
          if (res.ok && typeof data.reply === "string") {
            if (!shopping || mode !== "basic") setMode("ai");
            result = { reply: data.reply, products: data.products ?? [], action: data.action ?? null, character: data.character, choices: data.choices };
          } else if (data.offline) {
            result = answerBasic();
          } else {
            result = { reply: data.error ?? "Oops, my turntable skipped! 🎧 Please try again.", products: [] };
          }
        } catch {
          result = answerBasic();
        }
      }
      const replyMsg: Message = { id: uid(), role: "assistant", content: result.reply, products: result.products, choices: result.choices, retry: result.choices?.length ? asked : undefined };
      const answeredBy = result.character ?? who;
      if (answeredBy !== who) {
        // Haru handles female drips, Jin male: the request and the answer move to the right tab.
        setChat(who, (prev) => prev.filter((m) => m.id !== userMsg.id));
        setChat(answeredBy, (prev) => [...prev, userMsg, replyMsg]);
        setManualPick(true);
        autoSwitch(answeredBy, true);
      } else {
        setChat(who, (prev) => [...prev, replyMsg]);
      }
      if (result.character && result.products.length) setAudience(audienceFor(result.character));
      setPending(false);
      const act = result.action ?? (result.products.length ? "strut" : "pose");
      // Now and then the mascot adds a sweet thank-you in her speech bubble.
      const sweet = act !== "think" && act !== "roast" && Math.random() < 0.3 ? sweetWord(who, Date.now()) : null;
      perform(act, sweet, result.products.slice(0, 2).map((p) => p.image));
      if (speakReply) say(result.reply, answeredBy);
    },
    [messages, mode, pending, say, voiceOn, character, perform, setChat, audience, setAudience, autoSwitch],
  );

  /** The shopper answered "Female or Male?": remember it and run their request with the right stylist. */
  const choose = useCallback(
    (value: Audience, label: string, retry?: string) => {
      setAudience(value);
      void send(label, { audience: value, serverText: retry ?? label });
    },
    [send, setAudience],
  );

  /** Top tabs: HARU 👩 (female drips) | JIN 👨 (male drips). */
  const pickTab = useCallback(
    (c: CharacterId) => {
      if (c === character) return;
      setCharacter(c);
      setManualPick(true);
      setAudience(audienceFor(c));
      perform("wave", c === "jin" ? "Yo, I'm Jin! 😎 Let's get your male drip right 🔥" : "Hi I'm Haru! 💖 Let's find your slay fit, sis!");
      if (voiceOn) speak(c === "jin" ? "Yo, I'm Jin! Let's find your fit." : "Hi I'm Haru! Let's find your fit, sis!", { onStart: () => setTalking(true), onEnd: () => setTalking(false) }, c);
    },
    [character, perform, setAudience, voiceOn],
  );

  const toggleMic = async () => {
    if (listening) {
      recRef.current?.stop();
      return;
    }
    const Ctor = getRecognitionCtor();
    if (!Ctor) return;
    stopSpeaking();
    setVoiceNote(null);
    // Ask for the microphone first so the browser shows its "Allow microphone" prompt.
    const access = await requestMicrophone();
    if (access !== "granted") {
      setVoiceNote(access === "unavailable" ? t("noMic") : t("micBlocked"));
      return;
    }
    const rec = new Ctor();
    rec.lang = RECOGNITION_LANG;
    rec.interimResults = true;
    rec.continuous = false;
    let finalText = "";
    rec.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) finalText += r[0].transcript;
        else interim += r[0].transcript;
      }
      setInput((finalText + interim).slice(0, MAX_MESSAGE_CHARS));
    };
    rec.onerror = (e) => {
      setListening(false);
      if (e.error === "not-allowed" || e.error === "service-not-allowed") setVoiceNote(t("micBlocked"));
      else if (e.error === "no-speech") setVoiceNote(t("noSpeech"));
    };
    rec.onend = () => {
      setListening(false);
      if (finalText.trim()) {
        toggleVoice(true); // a voice chat gets voice replies
        void send(finalText, { spoken: true });
      }
    };
    recRef.current = rec;
    try {
      rec.start();
      setListening(true);
    } catch {
      setListening(false);
    }
  };

  if (hiddenOn(pathname)) return null;
  const showChips = messages.filter((m) => m.role === "user").length < 2 && !pending;

  return (
    <>
      <AnimatePresence>
        {greeting && !open && (
          <m.div
            initial={{ opacity: 0, y: 10, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.95 }}
            className="fixed bottom-[5.6rem] right-4 z-[52] w-60 rounded-2xl rounded-br-sm border border-pale bg-white p-3.5 pr-8 text-sm shadow-[0_18px_40px_-18px_rgba(217,79,145,0.6)] sm:right-6"
            role="status"
          >
            <button type="button" onClick={() => setGreeting(false)} className="absolute right-1.5 top-1.5 grid size-7 place-items-center rounded-full text-muted hover:bg-neutral" aria-label={t("dismiss")}>
              <X className="size-3.5" />
            </button>
            <p className="font-semibold">{t("greetTitle", { name: CHARACTERS[character].name })}</p>
            <p className="mt-0.5 text-xs text-muted">{t("greetBody")}</p>
            <button type="button" onClick={() => { setGreeting(false); setOpen(true); }} className="mt-2 text-xs font-semibold text-rose-deep underline underline-offset-4">{t("chatWithMe")}</button>
          </m.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {popup && !open && (
          <m.div
            initial={{ opacity: 0, y: 12, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.9 }}
            className="pointer-events-none fixed bottom-[5.6rem] right-4 z-[52] w-64 overflow-hidden rounded-3xl border-2 border-white shadow-[0_18px_40px_-12px_rgba(255,20,147,0.7)] sm:right-6"
            role="status"
            data-testid="drip-popup"
          >
            <DripStage compact character={character} look={looks[character]} action={stage.action} playKey={stage.key} caption={stage.caption} images={stage.images} />
          </m.div>
        )}
      </AnimatePresence>

      <m.button
        ref={launcherRef}
        type="button"
        onClick={() => { setGreeting(false); if (open) closePanel(); else setOpen(true); }}
        aria-expanded={open}
        aria-controls="dj-mini-panel"
        aria-label={open ? t("closeNamed", { name: CHARACTERS[character].name }) : t("chatWith", { name: CHARACTERS[character].name })}
        className={cn(
          "fixed bottom-4 right-4 z-[52] size-16 rounded-full bg-white p-[3px] transition sm:right-6",
          character === "haru" ? "shadow-[0_0_0_3px_#FFB6D9,0_0_24px_6px_rgba(255,182,217,0.9)]" : "shadow-[0_0_0_3px_#E94E8A,0_0_24px_6px_rgba(233,78,138,0.7)]",
        )}
        data-testid="mascot-launcher"
        animate={reduce || open ? undefined : { y: [0, -5, 0] }}
        transition={{ duration: 2.8, repeat: Infinity, ease: "easeInOut" }}
        whileTap={{ scale: 0.92 }}
      >
        {!reduce && !open && (
          <m.span aria-hidden className="absolute inset-0 rounded-full" style={{ boxShadow: `0 0 0 3px ${CHARACTERS[character].color}` }} animate={{ scale: [1, 1.35], opacity: [0.9, 0] }} transition={{ duration: 1.8, repeat: Infinity, ease: "easeOut" }} />
        )}
        {/* Haru is the head assistant; Jin takes the circle on men's pages or when chosen. */}
        <AnimatePresence mode="wait" initial={false}>
          <m.span key={character} className="block size-full" initial={{ rotateY: 90, opacity: 0 }} animate={{ rotateY: 0, opacity: 1 }} exit={{ rotateY: -90, opacity: 0 }} transition={{ duration: 0.3 }}>
            <DripBaby variant="head" character={character} talking={talking && !open} className="size-full" />
          </m.span>
        </AnimatePresence>
        {!open && <span className="absolute -right-0.5 -top-0.5 grid size-5 place-items-center rounded-full bg-rose text-[0.6rem] font-bold text-white shadow" aria-hidden>AI</span>}
      </m.button>

      <AnimatePresence>
        {open && (
          <m.section
            ref={panelRef}
            id="dj-mini-panel"
            role="dialog"
            aria-modal="false"
            aria-label={t("chatAria", { name: CHARACTERS[character].name })}
            initial={{ opacity: 0, y: 24, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 24, scale: 0.96 }}
            transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
            style={{ transformOrigin: "bottom right" }}
            className="fixed inset-x-2 bottom-[5.5rem] top-16 z-[53] flex flex-col overflow-hidden rounded-3xl border border-pale bg-white shadow-[0_30px_80px_-24px_rgba(37,25,35,0.45)] sm:inset-x-auto sm:right-6 sm:top-auto sm:h-[min(38rem,calc(100dvh-8rem))] sm:w-[24rem]"
          >
            <header className={cn("flex items-center gap-2 px-3 py-2", character === "haru" ? "bg-gradient-to-br from-[#FFE3F1] to-[#FFB6D9] text-plum" : "bg-gradient-to-br from-[#E94E8A] to-[#8E1B54] text-white")} data-theme-character={character}>
              <span className="size-12 shrink-0 rounded-full bg-white p-0.5 shadow-[0_0_0_2px_rgba(255,255,255,0.8)]">
                <DripBaby variant="head" character={character} talking={talking} className="size-full" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[0.8rem] font-extrabold leading-tight tracking-wide" data-testid="mascot-name">
                  {CHARACTERS[character].name}
                  {character === "haru" ? " 💖" : " 🔥"}
                </p>
                <p className="truncate text-[0.62rem] font-semibold leading-tight opacity-90">{CHARACTERS[character].tagline}</p>
                <p className="flex items-center gap-1.5 text-[0.68rem] opacity-80">
                  <span className={cn("size-1.5 rounded-full", mode === "basic" ? "bg-amber-300" : "bg-emerald-400")} aria-hidden />
                  {listening ? t("listening") : talking ? t("talking") : mode === "basic" ? t("basicMode") : t("aiMode")}
                </p>
              </div>
              <button type="button" onClick={closePanel} aria-label={t("close")} className="grid size-9 place-items-center rounded-full opacity-80 transition hover:bg-white/20 hover:opacity-100">
                <X className="size-5" />
              </button>
            </header>
            <div role="tablist" aria-label={t("stylistTabs")} className="grid shrink-0 grid-cols-2 gap-1 border-b border-[#FFD1E8] bg-white p-1" data-testid="stylist-tabs">
              {(["haru", "jin"] as const).map((c) => (
                <button
                  key={c}
                  type="button"
                  role="tab"
                  aria-selected={character === c}
                  onClick={() => pickTab(c)}
                  className={cn(
                    "flex items-center justify-center gap-1.5 rounded-xl py-1.5 text-xs font-extrabold tracking-wide transition",
                    character === c ? (c === "haru" ? "bg-[#FFB6D9] text-plum shadow-sm" : "bg-[#E94E8A] text-white shadow-sm") : "text-muted hover:bg-pale",
                  )}
                  data-testid={`tab-${c}`}
                >
                  <span className="size-6 rounded-full bg-white p-px">
                    <DripBaby variant="head" character={c} className="size-full" />
                  </span>
                  {c === "haru" ? "HARU 👩" : "JIN 👨"}
                </button>
              ))}
            </div>
            {voicePicker && (
              <div className="border-b border-line bg-white px-3 py-3" role="group" aria-label={t("chooseVoice")}>
                <p className="px-1 text-xs font-semibold">{t("pickVoice")} <span className="font-normal text-muted">{t("englishVoices")}</span></p>
                {voicePicker.length === 0 ? (
                  <p className="mt-2 px-1 text-xs text-muted">{t("noVoices")}</p>
                ) : (
                  <ul className="mt-2 flex max-h-36 flex-wrap gap-1.5 overflow-y-auto">
                    {voicePicker.map((v) => (
                      <li key={v.name}>
                        <button
                          type="button"
                          onClick={() => {
                            saveVoiceName(v.name, character);
                            setVoiceName(v.name);
                            void speak(`${CHARACTERS[character].intro} Do you like my voice?`, { onStart: () => setTalking(true), onEnd: () => setTalking(false) }, character);
                          }}
                          aria-pressed={voiceName === v.name}
                          className={cn("flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs transition", voiceName === v.name ? "border-rose bg-pale font-semibold text-rose-deep" : "border-line hover:border-rose")}
                        >
                          {voiceName === v.name && <Check className="size-3" aria-hidden />}
                          {v.name.replace(/^(Microsoft|Google)\s+/i, "").replace(/\s*-\s*English.*$/i, "").replace(/\s*\(Natural\)/i, "").slice(0, 28)}
                          <span className="text-[0.6rem] text-muted">{v.lang.replace("_", "-")}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <div className="relative shrink-0">
              {/* Switch mascot, model look and voice controls sit on the stage, so the full name fits in the header. */}
              <div className={cn("absolute right-1.5 top-1.5 z-10 flex items-center gap-0.5 rounded-2xl px-1 py-0.5 backdrop-blur", character === "haru" ? "bg-white/50 text-plum" : "bg-black/20 text-white")}>

              <button
                type="button"
                onClick={() => setCustomize((v) => !v)}
                aria-expanded={customize}
                aria-label={t("modelLook")}
                title={t("modelLook")}
                className="grid size-9 place-items-center rounded-full opacity-85 transition hover:bg-white/20 hover:opacity-100"
              >
                <Palette className="size-4" />
              </button>
              {speechSupported && (
                <button
                  type="button"
                  onClick={() => {
                    if (voicePicker) return setVoicePicker(null);
                    const voices = window.speechSynthesis.getVoices();
                    const gender = VOICES[character].gender;
                    setVoiceName(pickVoice(voices, savedVoiceName(character), gender)?.name ?? null);
                    setVoicePicker(englishVoices(voices, gender).slice(0, 8).map((v) => ({ name: v.name, lang: v.lang })));
                  }}
                  aria-expanded={Boolean(voicePicker)}
                  aria-label={t("chooseVoice")}
                  title={t("chooseVoice")}
                  className="grid size-9 place-items-center rounded-full opacity-80 transition hover:bg-white/20 hover:opacity-100"
                >
                  <AudioLines className="size-4" />
                </button>
              )}
              {speechSupported && (
                <button
                  type="button"
                  onClick={() => { if (voiceOn) stopSpeaking(); toggleVoice(!voiceOn); }}
                  aria-pressed={voiceOn}
                  aria-label={voiceOn ? t("voiceStop") : t("voiceStart")}
                  title={voiceOn ? t("voiceOn") : t("voiceOff")}
                  className="grid size-9 place-items-center rounded-full opacity-80 transition hover:bg-white/20 hover:opacity-100"
                >
                  {voiceOn ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />}
                </button>
              )}
              </div>
              <DripStage character={character} look={looks[character]} action={stage.action} playKey={stage.key} caption={stage.caption} images={stage.images} talking={talking} listening={listening} className="h-36 border-b-2 border-white" />
            </div>
            {customize && (
              <ModelCustomizer
                look={looks[character]}
                onChange={(look) => {
                  setLooks((l) => ({ ...l, [character]: look }));
                  perform("spin", character === "haru" ? "New look! Do you like it, cutie? 💖" : "New look, who's this? 😎");
                }}
              />
            )}

            <div ref={listRef} className={cn("flex-1 space-y-3 overflow-y-auto px-3 py-4", character === "haru" ? "bg-[#FFF5FA]" : "bg-[#FFE6EF]")} aria-live="polite" aria-relevant="additions">
              {messages.map((msg) => (
                <MessageBubble
                  key={msg.id}
                  msg={msg}
                  whatsapp={whatsapp}
                  character={character}
                  look={looks[character]}
                  onListen={speechSupported ? () => say(msg.content) : undefined}
                  onChoose={(value, label) => choose(value, label, msg.retry)}
                  onTryOn={(p) => perform("try_on", null, [p.image])}
                  onSize={(p) => {
                    perform("measure");
                    void send(`What size should I get in ${p.name}? Ask me what you need (height, weight, waist, fit) and help me choose.`);
                  }}
                  onMatch={(p) => {
                    perform("think", "");
                    void send(`What goes well with ${p.name}? Suggest pieces from the store to complete the fit.`);
                  }}
                />
              ))}
              {pending && (
                <div className="flex items-end gap-2" role="status">
                  <m.span className="size-9 shrink-0" animate={reduce ? undefined : { y: [0, -7, 0], rotate: [0, -6, 6, 0] }} transition={{ duration: 0.6, repeat: Infinity }} data-testid="typing-mascot">
                    <DripBaby variant="head" character={character} className="size-full" />
                  </m.span>
                  <span className="flex items-center gap-1 rounded-2xl rounded-bl-sm bg-white px-3.5 py-3 shadow-sm">
                    <span className="sr-only">{t("typing", { name: CHARACTERS[character].name })}</span>
                    {[0, 1, 2].map((i) => (
                      <m.span key={i} className="size-1.5 rounded-full bg-rose" animate={reduce ? undefined : { y: [0, -4, 0] }} transition={{ duration: 0.6, repeat: Infinity, delay: i * 0.12 }} aria-hidden />
                    ))}
                  </span>
                </div>
              )}
              {showChips && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {CHIPS.map((c) => (
                    <button key={c.label} type="button" onClick={() => void send(c.text)} className="rounded-full border border-rose/40 bg-white px-3 py-1.5 text-xs font-semibold text-rose-deep transition hover:border-rose hover:bg-pale">
                      {c.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <form
              onSubmit={(e) => { e.preventDefault(); void send(input); }}
              className="border-t border-line bg-white p-2.5"
            >
              {voiceNote && <p className="mb-2 px-1 text-xs text-danger" role="alert">{voiceNote}</p>}
              <div className="flex items-end gap-2">
                {micSupported && (
                  <button
                    type="button"
                    onClick={() => void toggleMic()}
                    aria-pressed={listening}
                    aria-label={listening ? t("micStop") : t("micStart")}
                    className={cn("relative grid size-11 shrink-0 place-items-center rounded-full transition", listening ? "bg-rose text-white" : "bg-pale text-rose-deep hover:bg-rose hover:text-white")}
                  >
                    {listening && !reduce && <m.span className="absolute inset-0 rounded-full bg-rose" animate={{ scale: [1, 1.5], opacity: [0.5, 0] }} transition={{ duration: 1, repeat: Infinity }} aria-hidden />}
                    {listening ? <MicOff className="relative size-5" /> : <Mic className="relative size-5" />}
                  </button>
                )}
                <label className="sr-only" htmlFor="dj-mini-input">{t("messageLabel", { name: CHARACTERS[character].name })}</label>
                <textarea
                  id="dj-mini-input"
                  ref={inputRef}
                  rows={1}
                  value={input}
                  maxLength={MAX_MESSAGE_CHARS}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void send(input);
                    }
                  }}
                  placeholder={listening ? t("speakNow") : t("placeholder")}
                  className="max-h-28 min-h-11 flex-1 resize-none rounded-2xl border border-line bg-neutral px-3.5 py-2.5 text-sm outline-none transition focus:border-rose focus:bg-white"
                />
                <button type="submit" disabled={!input.trim() || pending} aria-label={t("send")} className={cn("grid size-11 shrink-0 place-items-center rounded-full text-white transition hover:brightness-110 disabled:opacity-40", character === "haru" ? "bg-gradient-to-br from-[#FFB6D9] to-[#F06AA8]" : "bg-gradient-to-br from-[#E94E8A] to-[#A3195B]")}>
                  <SendHorizontal className="size-5" />
                </button>
              </div>
              <p className="mt-1.5 px-1 text-[0.65rem] leading-snug text-muted">
                {mode === "basic" ? t("basicNote") : t("aiNote")} {t("privacyNote")}
                {micSupported ? ` ${t("voiceNote")}` : ""}
              </p>
            </form>
          </m.section>
        )}
      </AnimatePresence>
    </>
  );
}

function MessageBubble({
  msg,
  whatsapp,
  character,
  look,
  onListen,
  onTryOn,
  onSize,
  onMatch,
  onChoose,
}: {
  msg: Message;
  onChoose?: (value: Audience, label: string) => void;
  whatsapp: string | null;
  character: CharacterId;
  look: ModelLook;
  onListen?: () => void;
  onTryOn: (p: ProductSuggestion) => void;
  onSize: (p: ProductSuggestion) => void;
  onMatch: (p: ProductSuggestion) => void;
}) {
  const mine = msg.role === "user";
  const t = useTranslations("assistant");
  return (
    <div className={cn("flex items-end gap-2", mine && "justify-end")}>
      {!mine && <span className="size-7 shrink-0"><DripBaby variant="head" character={character} look={look} className="size-full" /></span>}
      <div className={cn("max-w-[82%]", mine && "text-right")}>
        <div className={cn("inline-block whitespace-pre-line rounded-2xl px-3.5 py-2.5 text-left text-sm leading-relaxed shadow-sm", mine ? cn("rounded-br-sm text-white", character === "haru" ? "bg-gradient-to-br from-[#FF9CCB] to-[#E5609F]" : "bg-gradient-to-br from-[#E94E8A] to-[#A3195B]") : "rounded-bl-sm border border-[#FFD1E8] bg-white text-plum")}>
          {mine
            ? msg.content
            : linkify(msg.content).map((part, i) =>
                part.type === "text" ? (
                  <span key={i}>{part.value.replace(/\*\*([^*]+)\*\*/g, "$1")}</span>
                ) : (
                  <Link key={i} href={part.href} className="font-semibold text-rose-deep underline underline-offset-2">
                    {part.label}
                  </Link>
                ),
              )}
        </div>
        {!mine && WHATSAPP_HANDOFF.test(msg.content) && (
          <div className="mt-2" data-testid="whatsapp-handoff">
            {whatsapp ? (
              <WhatsAppLink number={whatsapp} variant="pill" label={t("whatsappConnect")} message="Hi Attitude Collections! Haru sent me — I have a question 💖" />
            ) : (
              <Link href="/contact" className="inline-flex items-center gap-1.5 rounded-full bg-[#25D366] px-3.5 py-2 text-xs font-bold text-white">
                {t("whatsappConnect")}
              </Link>
            )}
          </div>
        )}
        {!mine && msg.choices && msg.choices.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5" data-testid="who-for">
            {msg.choices.map((c) => (
              <button
                key={c.value}
                type="button"
                onClick={() => onChoose?.(c.value, c.label)}
                className={cn("rounded-full px-4 py-2 text-xs font-extrabold text-white shadow-sm transition hover:brightness-110", c.value === "female" ? "bg-gradient-to-r from-[#FF9CCB] to-[#E5609F]" : "bg-gradient-to-r from-[#E94E8A] to-[#8E1B54]")}
                data-testid={`choose-${c.value}`}
              >
                {c.label}
              </button>
            ))}
          </div>
        )}
        {!mine && msg.products && msg.products.length > 0 && (
          <ul className="mt-2 flex gap-2 overflow-x-auto pb-1">
            {msg.products.map((p) => (
              <ProductCard key={p.href} p={p} onTryOn={onTryOn} onSize={onSize} onMatch={onMatch} />
            ))}
          </ul>
        )}
        {!mine && onListen && msg.id !== "welcome" && (
          <button type="button" onClick={onListen} className="mt-1 inline-flex items-center gap-1 text-[0.65rem] font-semibold text-muted hover:text-rose-deep" aria-label={t("listenAria")}>
            <Volume2 className="size-3" aria-hidden /> {t("listen")}
          </button>
        )}
      </div>
    </div>
  );
}

/** A product from the chat with the four quick buttons: Try On, My Size?, Match This, Add to Cart. */
function ProductCard({ p, onTryOn, onSize, onMatch }: { p: ProductSuggestion; onTryOn: (p: ProductSuggestion) => void; onSize: (p: ProductSuggestion) => void; onMatch: (p: ProductSuggestion) => void }) {
  const t = useTranslations("assistant");
  const money = useMoney();
  const cart = useCart();
  const [picking, setPicking] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const options = (p.variants ?? []).filter((v) => v.inStock);
  const add = async (variantId: string) => {
    setPicking(false);
    const r = await cart.add(variantId, 1, { openDrawer: false });
    setNote(r.ok ? t("added") : r.error);
  };
  const btn = "flex items-center justify-center gap-1 rounded-lg px-1 py-1.5 text-[0.62rem] font-bold leading-none transition";
  return (
    <li className="w-40 shrink-0" data-testid="chat-product">
      <div className="overflow-hidden rounded-xl border border-[#FFD1E8] bg-white text-left">
        <Link href={p.href} className="block">
          <div className="relative aspect-square bg-pale">
            <SmartImage src={p.image} alt={p.name} fill sizes="160px" className="object-cover" />
          </div>
          <div className="p-2 pb-1">
            <p className="line-clamp-2 text-[0.7rem] font-semibold leading-snug">{p.name}</p>
            <p className="mt-0.5 text-[0.7rem] tabular-nums">
              {p.priceMinor != null ? money.format(p.priceMinor) : p.price}
              {p.wasPrice && <s className="ml-1 text-muted">{p.wasPriceMinor != null ? money.format(p.wasPriceMinor) : p.wasPrice}</s>}
            </p>
            {!p.inStock && <p className="text-[0.6rem] text-danger">{t("soldOut")}</p>}
          </div>
        </Link>
        <div className="grid grid-cols-2 gap-1 p-1.5 pt-0">
          <Link href={p.href} className={cn(btn, "col-span-2 bg-plum py-2 text-[0.68rem] text-white hover:bg-black")} data-testid="view-drip">
            <Eye className="size-3" aria-hidden /> {t("viewDrip")}
          </Link>
          <button type="button" onClick={() => onTryOn(p)} className={cn(btn, "bg-[#FFE3F1] text-[#C2185B] hover:bg-[#FFD1E8]")}>
            <Sparkles className="size-3" aria-hidden /> {t("tryOn")}
          </button>
          <button type="button" onClick={() => onSize(p)} className={cn(btn, "bg-[#FFE3F1] text-[#C2185B] hover:bg-[#FFD1E8]")}>
            <Ruler className="size-3" aria-hidden /> {t("mySize")}
          </button>
          <button type="button" onClick={() => onMatch(p)} className={cn(btn, "bg-[#FFE3F1] text-[#C2185B] hover:bg-[#FFD1E8]")}>
            <Shirt className="size-3" aria-hidden /> {t("matchThis")}
          </button>
          {options.length ? (
            <button
              type="button"
              disabled={cart.pending}
              onClick={() => (options.length === 1 ? void add(options[0].id) : setPicking((v) => !v))}
              aria-expanded={options.length > 1 ? picking : undefined}
              className={cn(btn, "bg-gradient-to-r from-[#FF3EA5] to-[#C2185B] text-white hover:brightness-110 disabled:opacity-50")}
              data-testid="chat-add"
            >
              <ShoppingBag className="size-3" aria-hidden /> {t("addToCart")}
            </button>
          ) : (
            <Link href={p.href} className={cn(btn, "bg-gradient-to-r from-[#FF3EA5] to-[#C2185B] text-white hover:brightness-110")}>
              <ShoppingBag className="size-3" aria-hidden /> {p.inStock ? t("addToCart") : t("view")}
            </Link>
          )}
        </div>
        {picking && (
          <div className="border-t border-[#FFD1E8] p-1.5" role="group" aria-label={t("pickSize")}>
            <p className="px-0.5 text-[0.6rem] font-semibold text-muted">{t("pickSize")}</p>
            <div className="mt-1 flex flex-wrap gap-1">
              {options.map((v) => (
                <button key={v.id} type="button" onClick={() => void add(v.id)} className="rounded-full border border-[#FF8CC6] px-2 py-0.5 text-[0.62rem] font-semibold text-[#C2185B] hover:bg-[#FFE3F1]">
                  {v.label}
                </button>
              ))}
            </div>
          </div>
        )}
        {note && <p className="px-2 pb-1.5 text-[0.6rem] font-semibold text-[#C2185B]" role="status">{note}</p>}
      </div>
    </li>
  );
}

/** The shopper can change the character's build and height (virtual model look). */
function ModelCustomizer({ look, onChange }: { look: ModelLook; onChange: (look: ModelLook) => void }) {
  const t = useTranslations("assistant");
  const chip = (on: boolean) => cn("rounded-full border px-2.5 py-1 text-[0.65rem] font-semibold transition", on ? "border-[#FF1493] bg-[#FFE3F1] text-[#C2185B]" : "border-line hover:border-[#FF8CC6]");
  return (
    <div className="space-y-2 border-b border-[#FFD1E8] bg-white px-3 py-2.5 text-xs" data-testid="model-customizer">
      <div className="flex items-center gap-2">
        <span className="w-14 shrink-0 font-semibold">{t("build")}</span>
        <div className="flex flex-wrap gap-1">
          {(["slim", "regular", "thick"] as const).map((b) => (
            <button key={b} type="button" aria-pressed={look.build === b} onClick={() => onChange({ ...look, build: b })} className={chip(look.build === b)}>
              {t(`build_${b}`)}
            </button>
          ))}
        </div>
      </div>
      <div className="flex items-center gap-2">
        <span className="w-14 shrink-0 font-semibold">{t("height")}</span>
        <div className="flex flex-wrap gap-1">
          {(["short", "average", "tall"] as const).map((h) => (
            <button key={h} type="button" aria-pressed={look.height === h} onClick={() => onChange({ ...look, height: h })} className={chip(look.height === h)}>
              {t(`height_${h}`)}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
