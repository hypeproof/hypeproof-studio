// Read-aloud voice hint (Jay, 2026-11-16), rendered for real (React on the minimal DOM) through the real VoiceProvider and
// ReadAloudButton with a scripted synthesizer:
// - on a Mac whose best Korean voice is the compact Yuna (or only novelty voices), the first reading shows one hint with
//   닫기 and tells the host it was shown; a second reading shows none; 닫기 hides it;
// - none when the host already recorded it, with a premium voice, or off a Mac;
// - the reading itself uses the ranked voice and the host is told the pick;
// - 읽어 주기 목소리 (Jay, 2026-11-16: "고를수있게해주면좋은데"): the settings row lists the installed Korean voices best first with
//   고음질/향상됨/기본 and 추천 on the best (selected by default), never Eddy and the other novelty voices; choosing one tells
//   the host and the next reading uses it; choosing 추천 stores no voice; 들어 보기 reads a sample with that voice and the same
//   button stops it; 소리 끄기 holds the previews; a chosen voice that is gone shows the recommended one selected, says so in
//   the row, and the next reading uses the recommended voice and says so once; nothing renders where read-aloud is not served.
// Run: node scripts/run-tsx-tests.mjs read-aloud-voice
import { act as reactAct, createElement } from "react";
import { click, document, mountPoint } from "./fixtures/mini-dom.mjs";
import { createRoot } from "react-dom/client";
import { VoiceProvider, useVoiceController } from "../webview-ui/src/VoiceProvider";
import { ReadAloudButton, SpeechEnvContext, chosenReadAloudVoice, needsVoiceHint, reportVoicePick, resetReadAloudWindowForTest, setReadAloudVoicePrefs } from "../webview-ui/src/ReadAloudButton";
import { ReadAloudVoiceSetting } from "../webview-ui/src/ReadAloudVoiceSetting";
import { windowOutputMute } from "../src/voiceOutputMute";
import { READ_ALOUD_VOICE_HINT, READ_ALOUD_VOICE_MISSING, READ_ALOUD_VOICE_SAMPLE, READ_ALOUD_VOICE_SETTING_HINT } from "../src/voiceCopy";

type El = { tagName?: string; localName?: string; checked?: boolean; textContent: string; getAttribute(n: string): string | null; hasAttribute(n: string): boolean; dispatchEvent(e: unknown): unknown; findAll(f: (e: El) => boolean): El[] };
const act: (fn: () => unknown) => Promise<void> = (reactAct as unknown as (fn: () => unknown) => Promise<void>);
const g = globalThis as unknown as { __posted: Array<Record<string, unknown>> };
const V1 = "hps-voice-policy/1";
let fail = 0;
const tests: Array<[string, () => Promise<void>]> = [];
const t = (label: string, fn: () => Promise<void>) => tests.push([label, fn]);
const ok = (v: unknown, m: string) => { if (!v) throw new Error(m); };
const eq = (a: unknown, b: unknown, m = "") => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m} ${JSON.stringify(a)} !== ${JSON.stringify(b)}`); };

const host = mountPoint() as unknown as El;
const root = createRoot(host as unknown as HTMLElement);
const all = (f: (e: El) => boolean) => host.findAll(f);
const byText = (text: string) => all((e) => e.tagName === "BUTTON" && e.textContent.trim() === text)[0];
const posted = (type: string) => g.__posted.filter((m) => m.type === type);
const hint = () => all((e) => (e.getAttribute("class") ?? "").includes("hps-voice-hint") && e.getAttribute("role") === "note")[0];
const setPlatform = (p: string) => Object.defineProperty(globalThis.navigator, "platform", { configurable: true, value: p });

const ko = (name: string, uri: string) => ({ name, lang: "ko-KR", localService: true, voiceURI: uri });
const COMPACT = [ko("Eddy (Korean (South Korea))", "com.apple.eloquence.ko-KR.Eddy"), ko("Yuna", "com.apple.voice.compact.ko-KR.Yuna")];
const PREMIUM = [...COMPACT, ko("Yuna", "com.apple.voice.premium.ko-KR.Yuna")];
let voices = COMPACT;
const spoken: Array<{ text?: string; voice: { voiceURI?: string } | null }> = [];
// A fresh env object per mount, so the window's hub is rebuilt (it is keyed on the env factory).
const envFor = () => () => ({
  synth: { getVoices: () => voices, cancel() {}, speak: (u: { voice: { voiceURI?: string } | null }) => { spoken.push(u); } },
  makeUtterance: (text: string) => ({ text, lang: "", rate: 1, voice: null, onend: null, onerror: null }),
  // The same window prefs the production env (browserSpeechEnv) reads.
  chosenVoiceUri: chosenReadAloudVoice,
  onVoicePicked: reportVoicePick,
});
function Harness({ env, chosen, setting, readAloud = true }: { env: () => unknown; chosen?: string | null; setting?: boolean; readAloud?: boolean }) {
  const controller = useVoiceController({ profile_id: "p", voice: { dictation: true, read_aloud: readAloud, policy_version: V1 } } as never, "s1", true);
  return createElement(VoiceProvider, { controller },
    createElement(SpeechEnvContext.Provider, { value: env as never },
      createElement("div", null,
        setting ? createElement(ReadAloudVoiceSetting, { chosen: chosen ?? null }) : null,
        createElement(ReadAloudButton, { answerId: "a1", content: "첫 답이에요." }), createElement(ReadAloudButton, { answerId: "a2", content: "둘째 답이에요." }))));
}
async function mount(props: { chosen?: string | null; setting?: boolean; readAloud?: boolean } = {}) {
  await act(() => root.render(createElement("div")));
  g.__posted.length = 0; spoken.length = 0;
  await act(() => root.render(createElement(Harness, { env: envFor(), ...props })));
  await act(() => { (globalThis as unknown as { window: { dispatchEvent(e: unknown): void } }).window.dispatchEvent({ type: "message", data: { type: "voiceDisclosureState", acknowledged: [V1] }, bubbles: false }); });
}
const read = (n: number) => act(() => click(all((e) => e.tagName === "BUTTON" && e.textContent.trim() === "읽어 주기")[n] as never));

t("no hint when the host already recorded it (this runs first: the once-per-window flag is still clear)", async () => {
  setPlatform("MacIntel"); voices = COMPACT; setReadAloudVoicePrefs({ readAloudVoiceHintShown: true });
  await mount(); await read(0);
  eq(spoken.at(-1)?.voice?.voiceURI, "com.apple.voice.compact.ko-KR.Yuna", "control: it read with the compact voice");
  eq([hint(), posted("readAloudVoiceHintShown").length], [undefined, 0], "already shown on this computer: no hint, nothing posted");
});

t("the hint rule: only a Mac whose best voice is compact, novelty or none", async () => {
  const pick = (tier: string | null) => ({ voice: null, tier, candidates: 1 }) as never;
  eq([needsVoiceHint(pick("compact"), true), needsVoiceHint(pick("novelty"), true), needsVoiceHint(pick(null), true)], [true, true, true], "a better voice can be downloaded");
  eq([needsVoiceHint(pick("premium"), true), needsVoiceHint(pick("enhanced"), true), needsVoiceHint(pick("other"), true)], [false, false, false], "already good, or not an Apple voice");
  eq([needsVoiceHint(pick("compact"), false), needsVoiceHint(null, true)], [false, false], "off a Mac (Windows: Heami only, a known limit), or before any reading");
});

t("a Mac with only the compact Yuna: one hint on the first reading, recorded on the host; none on the next; 닫기 hides it", async () => {
  setPlatform("MacIntel"); voices = COMPACT; setReadAloudVoicePrefs({});
  await mount();
  await read(0);
  eq(spoken[0]?.voice?.voiceURI, "com.apple.voice.compact.ko-KR.Yuna", "it reads with Yuna, not Eddy");
  eq(posted("readAloudVoicePicked").map((m) => [m.uri, m.tier, m.candidates]), [["com.apple.voice.compact.ko-KR.Yuna", "compact", 2]], "the host is told the pick");
  ok(hint() && hint().textContent.includes(READ_ALOUD_VOICE_HINT), "the hint is shown");
  eq(posted("readAloudVoiceHintShown").length, 1, "the host records it was shown");
  await act(() => click(byText("닫기") as never));
  eq(hint(), undefined, "닫기 hides it");
  await act(() => click(byText("그만 읽기") as never));
  await read(1);
  eq([hint(), posted("readAloudVoiceHintShown").length], [undefined, 1], "never again in this window");
});

t("a premium voice reads where one is installed; Windows reads with Heami", async () => {
  setPlatform("MacIntel"); voices = PREMIUM; setReadAloudVoicePrefs({});
  await mount(); await read(0);
  eq(spoken.at(-1)?.voice?.voiceURI, "com.apple.voice.premium.ko-KR.Yuna", "premium beats compact although both are named Yuna");
  setPlatform("Win32"); voices = [ko("Microsoft Heami - Korean (Korean)", "Microsoft Heami - Korean (Korean)")];
  await mount(); await read(0);
  eq(posted("readAloudVoicePicked").at(-1)?.tier, "other", "Windows: Heami");
});

// ---- 읽어 주기 목소리 ----
const radios = () => all((e) => e.localName === "input" && e.getAttribute("type") === "radio");
const rowLabels = () => all((e) => (e.getAttribute("class") ?? "") === "hps-voice-choice-row").map((r) => r.findAll((e) => e.localName === "label")[0].textContent.trim());
const previews = () => all((e) => (e.getAttribute("class") ?? "").includes("hps-voice-preview"));
const fire = (target: El, type: string) => target.dispatchEvent({ type, bubbles: true, cancelable: true, defaultPrevented: false, timeStamp: Date.now(), preventDefault() { /* */ }, stopPropagation() { /* */ } });
// A browser reflects the `type` attribute to the property; mini-dom does not, and React 18 sets `type` only as an attribute,
// so its change plugin would not see a radio. Reflect it, then click as a browser does (checked first, then the click).
const choose = (i: number) => act(() => { const r = radios()[i] as El & { type?: string }; r.type = "radio"; r.checked = true; fire(r, "click"); });
const choiceHint = () => all((e) => (e.getAttribute("class") ?? "").includes("hps-voice-choice-hint"))[0]?.textContent ?? null;
const ENHANCED = [...PREMIUM, ko("Yuna", "com.apple.voice.enhanced.ko-KR.Yuna"), ko("Grandma (Korean (South Korea))", "com.apple.eloquence.ko-KR.Grandma")];
// The App sets the prefs from the host's config each render; the test plays the host's echo by hand.
const hostEcho = (uri: string | null) => { setReadAloudVoicePrefs({ readAloudVoiceHintShown: true, ...(uri ? { readAloudVoice: uri } : {}) }); };

t("the voice row: installed Korean voices best first, labelled, 추천 selected, novelty voices hidden", async () => {
  resetReadAloudWindowForTest(); setPlatform("MacIntel"); voices = ENHANCED; hostEcho(null);
  await mount({ setting: true });
  eq(rowLabels(), ["Yuna · 고음질 (추천)", "Yuna · 향상됨", "Yuna · 기본"], "three Yuna voices, quality in words, the best marked; Eddy and Grandma are not listed");
  eq(radios().map((r) => r.checked === true), [true, false, false], "the recommended voice is selected before any choice");
  eq(choiceHint(), READ_ALOUD_VOICE_SETTING_HINT);
  eq(previews().map((b) => b.getAttribute("aria-label")), ["Yuna · 고음질 (추천) 들어 보기", "Yuna · 향상됨 들어 보기", "Yuna · 기본 들어 보기"], "each 들어 보기 names its voice for a screen reader");
  const fieldset = all((e) => e.localName === "fieldset" && (e.getAttribute("class") ?? "").includes("hps-voice-choice"))[0];
  ok(fieldset && fieldset.findAll((e) => e.localName === "legend")[0]?.textContent === "읽어 주기 목소리", "a fieldset with its legend: one named radio group");
  eq(new Set(radios().map((r) => r.getAttribute("name"))).size, 1, "one radio group, so the arrow keys move the choice");
});

t("choosing a voice: the host is told, and the next reading uses it; choosing 추천 again stores no voice", async () => {
  resetReadAloudWindowForTest(); setPlatform("MacIntel"); voices = ENHANCED; hostEcho(null);
  await mount({ setting: true });
  await choose(1);
  eq(posted("setReadAloudVoice").map((m) => m.uri), ["com.apple.voice.enhanced.ko-KR.Yuna"], "the host keeps the enhanced voice");
  eq(radios().map((r) => r.checked === true), [false, true, false], "selected at once");
  await read(0);
  eq(spoken.at(-1)?.voice?.voiceURI, "com.apple.voice.enhanced.ko-KR.Yuna", "the reading uses the chosen voice, not the premium one");
  await act(() => click(byText("그만 읽기") as never));
  await choose(0);
  eq(posted("setReadAloudVoice").map((m) => m.uri), ["com.apple.voice.enhanced.ko-KR.Yuna", null], "추천 stores no voice, so a better download is used later");
});

t("들어 보기 reads the sample with that voice; the same button stops it; 소리 끄기 holds the previews", async () => {
  resetReadAloudWindowForTest(); setPlatform("MacIntel"); voices = ENHANCED; hostEcho(null);
  await mount({ setting: true });
  await act(() => click(previews()[2] as never));
  eq([spoken.at(-1)?.text, spoken.at(-1)?.voice?.voiceURI], [READ_ALOUD_VOICE_SAMPLE, "com.apple.voice.compact.ko-KR.Yuna"], "the sample, in the compact voice");
  eq(previews().map((b) => b.getAttribute("aria-pressed")), ["false", "false", "true"], "only that preview is pressed");
  ok(previews()[2].textContent.includes("그만 듣기"), "it reads 그만 듣기 while playing");
  eq(posted("readAloudVoicePicked").length, 0, "a preview is not a reading: nothing reported");
  eq(posted("setReadAloudVoice").length, 0, "nor a choice");
  await act(() => click(previews()[2] as never));
  eq(previews().map((b) => b.getAttribute("aria-pressed")), ["false", "false", "false"], "pressed again: stopped");
  await act(() => { windowOutputMute.set(true); });
  ok(previews().every((b) => b.hasAttribute("disabled")), "소리 끄기 holds every preview");
  eq(previews()[0].getAttribute("aria-label"), "Yuna · 고음질 (추천) 들어 보기, 소리 꺼짐", "with the reason in its name");
  await act(() => { windowOutputMute.set(false); });
});

t("a chosen voice that is gone: the recommended one is selected and the row says so; the next reading uses it and says so once", async () => {
  resetReadAloudWindowForTest(); setPlatform("MacIntel"); voices = ENHANCED; hostEcho("com.apple.voice.enhanced.ko-KR.Sora");
  await mount({ setting: true, chosen: "com.apple.voice.enhanced.ko-KR.Sora" });
  eq(radios().map((r) => r.checked === true), [true, false, false], "the recommended voice is selected");
  eq(choiceHint(), READ_ALOUD_VOICE_MISSING, "the row says the chosen voice is gone");
  await read(0);
  eq(spoken.at(-1)?.voice?.voiceURI, "com.apple.voice.premium.ko-KR.Yuna", "the recommended voice reads");
  const notices = () => all((e) => (e.getAttribute("class") ?? "").includes("hps-voice-missing"));
  eq(notices().length, 1, "said once beside the answer");
  eq(posted("readAloudVoicePicked").at(-1)?.chosenMissing, true, "the diagnostic line knows why");
  await act(() => click(byText("그만 읽기") as never));
  await read(1);
  eq(notices().length, 1, "not said again on the next reading");
  eq(posted("setReadAloudVoice").length, 0, "the choice is kept, in case the voice comes back");
});

t("no voice row where read-aloud is not served; an empty list says so", async () => {
  resetReadAloudWindowForTest(); setPlatform("MacIntel"); voices = ENHANCED; hostEcho(null);
  await mount({ setting: true, readAloud: false });
  eq([radios().length, choiceHint()], [0, null], "not served: nothing");
  voices = [ko("Eddy (Korean (South Korea))", "com.apple.eloquence.ko-KR.Eddy")];
  await mount({ setting: true });
  eq([radios().length, choiceHint()], [0, "이 컴퓨터에는 고를 수 있는 한국어 목소리가 없어요."], "only novelty voices: nothing to choose, said in words");
});

(async () => {
  for (const [label, fn] of tests) {
    try { await fn(); console.log(`  ok   ${label}`); } catch (e) { console.error(`  FAIL ${label}: ${(e as Error).message}`); fail++; }
  }
  void document;
  if (fail) { console.error(`${fail} failed`); process.exit(1); }
  console.log(`read-aloud-voice: ${tests.length} passed`);
  await act(() => root.unmount());
  process.exit(0);
})();
