import { isNative } from "./api";
import { isAnswer } from "./answers";
import { whereAmI } from "./place";
import type { CallState, Lang, Text3 } from "./types";

/**
 * Close people who get an SMS when the caller asks for help. Kept on this device only: never shared with a team or a server.
 * The Android app sends the SMS itself (FamilyPlugin.java). A website may not, so it opens the message ready to send.
 */
export interface Person {
  name: string;
  phone: string;
}
export interface Spot {
  lat: number;
  lng: number;
}
export const MOST = 5;
export const FAMILY_KEY = "jv.family";

export function family(): Person[] {
  try {
    const list = JSON.parse(window.localStorage.getItem(FAMILY_KEY) || "[]") as Person[];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}
export function saveFamily(list: Person[]): void {
  window.localStorage.setItem(FAMILY_KEY, JSON.stringify(list.slice(0, MOST)));
}

/** Whose SMS went out for the last call. Kept on this device, like the numbers. */
export interface Told {
  call: string;
  names: string[];
  place: boolean;
}
export const TOLD_KEY = "jv.told";
export function saveTold(t: Told): void {
  window.localStorage.setItem(TOLD_KEY, JSON.stringify(t));
}
export function toldAbout(call: string): Told | null {
  const t = JSON.parse(window.localStorage.getItem(TOLD_KEY) || "null") as Told | null;
  return t?.call === call ? t : null;
}

/** A checked person, or an error the person can act on. */
export function person(name: string, phone: string, others: Person[]): Person {
  const clean = phone.replace(/[\s().-]/g, "");
  if (!name.trim()) throw new Error("Type their name.");
  if (!/^\+?[0-9]{10,13}$/.test(clean)) throw new Error("Type the full mobile number, 10 digits.");
  if (others.some((p) => p.phone.slice(-10) === clean.slice(-10))) throw new Error("This number is already added.");
  if (others.length >= MOST) throw new Error(`You can add ${MOST} people.`);
  return { name: name.trim().slice(0, 30), phone: clean };
}

// ---- the message ----

const PROBLEM: Record<string, Text3> = {
  pph: { en: "bleeding after delivery", hi: "डिलीवरी के बाद खून बहना", or: "ପ୍ରସବ ପରେ ରକ୍ତସ୍ରାବ" },
  not_breathing: { en: "not breathing", hi: "सांस नहीं चल रही", or: "ନିଶ୍ୱାସ ଚାଲୁନାହିଁ" },
  unconscious: { en: "unconscious", hi: "बेहोशी", or: "ବେହୋସ" },
  convulsion: { en: "fits", hi: "दौरा", or: "ବାତ" },
  snakebite: { en: "snakebite", hi: "सांप ने काटा", or: "ସାପ କାମୁଡ଼ା" },
  chest_pain: { en: "chest pain", hi: "सीने में दर्द", or: "ଛାତି ଯନ୍ତ୍ରଣା" },
  maternal_danger: { en: "danger in pregnancy", hi: "गर्भावस्था में खतरा", or: "ଗର୍ଭାବସ୍ଥାରେ ବିପଦ" },
  fever: { en: "fever", hi: "बुखार", or: "ଜ୍ୱର" },
  minor_cut: { en: "small cut", hi: "छोटा घाव", or: "ଛୋଟ କ୍ଷତ" },
  diarrhoea: { en: "loose motions or vomiting", hi: "दस्त या उल्टी", or: "ଝାଡ଼ା କିମ୍ବା ବାନ୍ତି" },
  bleeding: { en: "bleeding", hi: "खून बहना", or: "ରକ୍ତ ବାହାରୁଛି" },
  burn: { en: "burn", hi: "जलना", or: "ପୋଡ଼ିଯିବା" },
  poison: { en: "poison swallowed", hi: "ज़हर निगला", or: "ବିଷ ଖାଇବା" },
  choking: { en: "choking", hi: "गले में कुछ अटका", or: "ତଣ୍ଟିରେ କିଛି ଲାଗିଛି" },
  drowning: { en: "drowning", hi: "डूबना", or: "ପାଣିରେ ବୁଡ଼ିବା" },
  electric_shock: { en: "electric shock", hi: "बिजली का झटका", or: "ବିଜୁଳି ଆଘାତ" },
  stroke: { en: "possible stroke", hi: "लकवे का शक", or: "ପକ୍ଷାଘାତ ସନ୍ଦେହ" },
  heat_stroke: { en: "heat stroke", hi: "लू लगना", or: "ଅଂଶୁଘାତ" },
  animal_bite: { en: "animal bite", hi: "जानवर ने काटा", or: "ପଶୁ କାମୁଡ଼ା" },
  breathing: { en: "trouble breathing", hi: "सांस की तकलीफ", or: "ନିଶ୍ୱାସ କଷ୍ଟ" },
};
type Words = { asked: string; urgent: string; problem: string; words: string; place: string; moved: string; call: string; test: string };
const SAY: Record<Lang, Words> = {
  en: {
    asked: "{name} asked for emergency help.",
    urgent: "URGENT!",
    problem: "Problem",
    words: "Message",
    place: "Place",
    moved: "{name} is here now",
    call: "Please call now. This app has not called 112.",
    test: "This is a test from {name}. You will get an SMS here if they ask for emergency help.",
  },
  hi: {
    asked: "{name} ने आपातकालीन मदद मांगी है।",
    urgent: "बहुत ज़रूरी!",
    problem: "समस्या",
    words: "संदेश",
    place: "जगह",
    moved: "{name} अभी यहां हैं",
    call: "अभी फोन करें। ऐप ने 112 को फोन नहीं किया है।",
    test: "यह {name} की ओर से जांच संदेश है। आपातकालीन मदद मांगने पर यहां एसएमएस आएगा।",
  },
  or: {
    asked: "{name} ଜରୁରୀ ସାହାଯ୍ୟ ମାଗିଛନ୍ତି।",
    urgent: "ବହୁତ ଜରୁରୀ!",
    problem: "ସମସ୍ୟା",
    words: "ସନ୍ଦେଶ",
    place: "ସ୍ଥାନ",
    moved: "{name} ଏବେ ଏଠାରେ ଅଛନ୍ତି",
    call: "ଏବେ ଫୋନ କରନ୍ତୁ। ଆପ 112କୁ ଫୋନ କରିନାହିଁ।",
    test: "ଏହା {name}ଙ୍କ ତରଫରୁ ପରୀକ୍ଷା ସନ୍ଦେଶ। ସେ ଜରୁରୀ ସାହାଯ୍ୟ ମାଗିଲେ ଏଠାକୁ ଏସଏମଏସ ଆସିବ।",
  },
};
const START = "JeevanVaani:";
const link = (s: Spot) => `https://maps.google.com/?q=${s.lat.toFixed(5)},${s.lng.toFixed(5)}`;

/** What the family reads: who, what, where. The words come from the saved call, so names and numbers are already removed. */
export function helpText(state: CallState, name: string, lang: Lang, spot: Spot | null): string {
  const t = SAY[lang];
  const end = lang === "en" ? "." : "।";
  const problem = PROBLEM[state.assessment?.script_id || ""]?.[lang];
  const said = state.transcript.filter((l) => !isAnswer(l)).map((l) => l.text).join(", ");
  const words = said.length > 90 ? `${said.slice(0, 87)}...` : said;
  const heard = [state.extraction?.location_text, state.extraction?.landmark].filter(Boolean).join(", ");
  const place = spot ? link(spot) : heard;
  return [
    START,
    state.incident?.level === "RED" && t.urgent,
    t.asked.replace("{name}", name),
    problem && `${t.problem}: ${problem}${end}`,
    words && `${t.words}: "${words}"${end}`,
    place && `${t.place}: ${place}`, // no full stop: some phones would make it part of the link
    t.call,
  ]
    .filter(Boolean)
    .join(" ");
}
export const placeText = (name: string, lang: Lang, spot: Spot) => `${START} ${SAY[lang].moved.replace("{name}", name)}: ${link(spot)}`;
export const testText = (name: string, lang: Lang) => `${START} ${SAY[lang].test.replace("{name}", name)}`;

/** Opens the phone's own messages with everything filled in. */
export function smsLink(people: Person[], text: string): string {
  const numbers = people.map((p) => p.phone).join(",");
  const apple = /iPhone|iPad|Macintosh/.test(navigator.userAgent);
  return apple ? `sms:/open?addresses=${numbers}&body=${encodeURIComponent(text)}` : `sms:${numbers}?body=${encodeURIComponent(text)}`;
}

// ---- sending ----

interface FamilyPlugin {
  allow(): Promise<{ granted: boolean }>;
  send(o: { numbers: string[]; text: string }): Promise<{ sent: string[] }>;
}
let found: FamilyPlugin | null = null;
// Wrapped in an object: a plugin answers every name, so a promise would mistake it for another promise.
async function plugin(): Promise<{ sms: FamilyPlugin }> {
  if (!found) {
    const { registerPlugin } = await import("@capacitor/core");
    found ||= registerPlugin<FamilyPlugin>("Family");
  }
  return { sms: found };
}

/** Asks for SMS and location now, at a calm moment, so no question gets in the way in an emergency. */
export async function allowFamily(): Promise<void> {
  if (!isNative()) return;
  await (await plugin()).sms.allow().catch(() => undefined); // asked again when an SMS is sent
  await whereAmI(4000, Infinity).catch(() => undefined);
}

/** The people whose SMS left this phone. Android app only. */
export async function sendSms(people: Person[], text: string): Promise<Person[]> {
  const { sent } = await (await plugin()).sms.send({ numbers: people.map((p) => p.phone), text });
  return people.filter((p) => sent.includes(p.phone));
}

export const spotNow = (): Promise<Spot | null> =>
  whereAmI().then(
    ({ coords }) => ({ lat: coords.latitude, lng: coords.longitude }),
    () => null,
  );
