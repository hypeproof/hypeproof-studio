// Read-aloud: the operating system's own voice reads one completed answer. Policy D1: US$0, nothing
// leaves the device. This file never touches the network: the only browser API it calls is
// `speechSynthesis`, and the tests run it with a fake that fails the test if `fetch` is called.
//
// Pure and DOM-free: the synthesizer and the utterance constructor come in through `SpeechEnv`.
import { READ_ALOUD_CODE_SKIPPED } from "./voiceCopy.ts";
import type { OutputMute } from "./voiceOutputMute.ts";

export const READ_ALOUD_LANG = "ko-KR";
/** One utterance per chunk: long utterances are cut off by some engines. */
const CHUNK_MAX = 180;

export interface VoiceLike { lang: string; localService: boolean; name?: string; voiceURI?: string; default?: boolean }
export interface UtteranceLike {
  lang: string; rate: number; voice: VoiceLike | null;
  onend: (() => void) | null; onerror: ((event: { error?: string }) => void) | null;
}
export interface SynthLike {
  speak(utterance: UtteranceLike): void;
  cancel(): void;
  getVoices(): VoiceLike[];
}
export interface SpeechEnv {
  synth: SynthLike | undefined;
  makeUtterance(text: string): UtteranceLike;
  /** The voice the learner chose on this computer (its voiceURI), or null for the recommended one. */
  chosenVoiceUri?(): string | null;
  /** Called when the list of voices changes (the browser fills it late); returns an unsubscribe. */
  onVoicesChanged?(listener: () => void): () => void;
  /** Told once per change of the picked voice: the host keeps its voiceURI and writes one diagnostic line. */
  onVoicePicked?(pick: KoreanVoicePick): void;
}

/**
 * What to say for an answer written in markdown: prose only. Fenced and inline code is not read; if a
 * fenced block was skipped the caller announces that (REQ-CGPV-24: "코드는 건너뛰었어요").
 */
export function speakableText(markdown: string): { text: string; skippedCode: boolean } {
  let skippedCode = false;
  let text = markdown.replace(/```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)/g, () => { skippedCode = true; return "\n"; });
  text = text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<[^>\n]+>/g, "")
    .replace(/`([^`\n]*)`/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*\d+[.)]\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/^\s*\|?[\s:|-]{3,}\|?\s*$/gm, "")
    .replace(/\|/g, " ")
    .replace(/(\*\*|__|\*|_|~~)/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return { text, skippedCode };
}

/** Sentence-sized pieces no longer than CHUNK_MAX, in order, nothing dropped. */
export function chunkForSpeech(text: string, max = CHUNK_MAX): string[] {
  const out: string[] = [];
  let current = "";
  const push = () => { if (current.trim()) out.push(current.trim()); current = ""; };
  for (const sentence of text.split(/(?<=[.!?。！？])\s+/)) {
    if (sentence.length > max) {
      push();
      for (let i = 0; i < sentence.length; i += max) out.push(sentence.slice(i, i + max).trim());
      continue;
    }
    if (current && current.length + 1 + sentence.length > max) push();
    current = current ? current + " " + sentence : sentence;
  }
  push();
  return out.filter(Boolean);
}

/**
 * Korean voice choice (Jay, 2026-11-16). On macOS Chromium lists every AVSpeechSynthesisVoice sorted by name, and taking the
 * first Korean one read with "Eddy", an Eloquence voice: Jay's Mac lists Eddy, Flo, Grandma, Grandpa, Reed, Rocko, Sandy,
 * Shelley and the compact Yuna for ko_KR. The ranking matches the iPhone's (KoreanVoiceSelection, #4309): premium, then
 * enhanced, then default quality; Eloquence and novelty voices are never chosen and never listed. Among default-quality voices
 * the plain (compact) Yuna comes before any other Korean voice (Windows: Microsoft Heami). Quality is read from the native
 * identifier (voiceURI): compact and premium Yuna can share a display name, so the name never decides the tier.
 */
export type KoreanVoiceTier = "premium" | "enhanced" | "compact" | "other" | "novelty";
const TIER_RANK: Record<KoreanVoiceTier, number> = { premium: 4, enhanced: 3, compact: 2, other: 1, novelty: 0 };
/** Apple's Eloquence voices (ko_KR on Jay's Mac) and novelty voices; matched by name when the URI does not say. */
const NOVELTY_NAMES = new Set(["eddy", "flo", "grandma", "grandpa", "reed", "rocko", "sandy", "shelley", "albert", "bad news", "bahh", "bells", "boing", "bubbles", "cellos", "good news", "jester", "organ", "superstar", "trinoids", "whisper", "wobble", "zarvox"]);
const baseName = (name: string | undefined) => (name ?? "").replace(/\s*\(.*\)\s*$/, "").trim().toLowerCase();

export function koreanVoiceTier(v: VoiceLike): KoreanVoiceTier {
  const uri = (v.voiceURI ?? "").toLowerCase();
  if (uri.includes("com.apple.eloquence") || uri.includes("com.apple.speech.synthesis.voice.") || NOVELTY_NAMES.has(baseName(v.name))) return "novelty";
  if (uri.includes(".premium.") || uri.includes("premium")) return "premium";
  if (uri.includes(".enhanced.") || uri.includes("enhanced")) return "enhanced";
  if (uri.includes(".compact.") || baseName(v.name) === "yuna") return "compact";
  return "other";
}

const isLocalKorean = (v: VoiceLike) => v.localService && /^ko([-_]|$)/i.test(v.lang);

export interface KoreanVoiceChoice { voice: VoiceLike; uri: string; name: string; tier: Exclude<KoreanVoiceTier, "novelty">; recommended: boolean }

/**
 * The voices a learner can choose from, best first: local Korean voices, Eloquence and novelty voices left out, one entry
 * per voiceURI. Order: tier, then the system default, then list order. The first entry is the recommended voice.
 */
export function koreanVoiceChoices(voices: readonly VoiceLike[]): KoreanVoiceChoice[] {
  const seen = new Set<string>();
  const ranked: Array<{ v: VoiceLike; i: number; tier: KoreanVoiceTier }> = [];
  voices.forEach((v, i) => {
    if (!isLocalKorean(v)) return;
    const tier = koreanVoiceTier(v);
    if (tier === "novelty") return;
    const uri = v.voiceURI || v.name || "";
    if (!uri || seen.has(uri)) return;
    seen.add(uri);
    ranked.push({ v, i, tier });
  });
  ranked.sort((a, b) => (TIER_RANK[b.tier] - TIER_RANK[a.tier]) || ((b.v.default ? 1 : 0) - (a.v.default ? 1 : 0)) || (a.i - b.i));
  return ranked.map(({ v, tier }, n) => ({ voice: v, uri: v.voiceURI || v.name || "", name: displayVoiceName(v), tier: tier as KoreanVoiceChoice["tier"], recommended: n === 0 }));
}

/** The OS voice name without its "(Korean (South Korea))" or "- Korean (Korean)" language suffix. */
export function displayVoiceName(v: VoiceLike): string {
  const name = (v.name ?? "").replace(/\s*\(.*\)\s*$/, "").replace(/\s+-\s+Korean\s*$/i, "").trim();
  return name || (v.name ?? "");
}

export interface KoreanVoicePick {
  voice: VoiceLike | null;
  tier: KoreanVoiceTier | null;
  /** How many local Korean voices this device has, novelty voices included (the diagnostic line's count). */
  candidates: number;
  /** The learner chose a voice that this device no longer has; the recommended voice reads instead. */
  chosenMissing: boolean;
}

/**
 * The voice to read with: the learner's choice (`chosenUri`) when this device still has it, otherwise the recommended voice
 * (the first of koreanVoiceChoices). A voice that streams from a server, and an Eloquence or novelty voice, is never chosen.
 * Null when no choosable Korean voice exists (the engine then reads with its own Korean default).
 */
export function chooseKoreanVoice(voices: readonly VoiceLike[], chosenUri?: string | null): KoreanVoicePick {
  const candidates = voices.filter(isLocalKorean).length;
  const choices = koreanVoiceChoices(voices);
  const chosen = chosenUri ? choices.find((c) => c.uri === chosenUri) ?? null : null;
  const pick = chosen ?? choices[0] ?? null;
  return { voice: pick?.voice ?? null, tier: pick?.tier ?? null, candidates, chosenMissing: !!chosenUri && !chosen };
}

/** The voice to read with (see chooseKoreanVoice). */
export function pickKoreanVoice(voices: readonly VoiceLike[], chosenUri?: string | null): VoiceLike | null {
  return chooseKoreanVoice(voices, chosenUri).voice;
}

/**
 * `blocked` (CGP-VOICE-R-028): the engine refused to start sound without a user gesture (`not-allowed`,
 * the speech-synthesis form of the media `NotAllowedError`). Nothing is playing, so it is never shown
 * as speaking; `resume` (a press, which is a gesture) reads on from the first chunk that did not finish.
 */
export type ReadAloudStatus =
  | { kind: "idle" } | { kind: "playing"; id: string } | { kind: "error"; id: string } | { kind: "blocked"; id: string };
export interface ReadAloudStartResult { started: boolean; skippedCode: boolean; note: string | null }
/** Only the final natural onend completes a conversation turn. Stop/replacement/mute never do. */
export type PlaybackOutcome = "completed" | "stopped" | "error";

/**
 * One playback at a time across every answer. `play` for another answer stops the first; `stop` is
 * immediate. Late events from a stopped playback are ignored (a generation counter).
 *
 * CGP-VOICE-R-002: with an `output` switch, muting it stops a reading in the same call and a muted
 * hub starts nothing. The switch is never written here: the microphone and this hub do not touch it.
 */
export class ReadAloud {
  private status: ReadAloudStatus = { kind: "idle" };
  private generation = 0;
  /** What a blocked reading still has to say: the unfinished chunks, in order. Cleared by stop/play/resume. */
  private pending: { id: string; chunks: string[]; preview?: VoiceLike } | null = null;
  private listeners = new Set<() => void>();
  private finished: ((outcome: PlaybackOutcome) => void) | null = null;
  /** The last voice reported through env.onVoicePicked (its voiceURI, else its name). */
  private lastPicked: string | null = null;
  private pick: KoreanVoicePick | null = null;
  /** The voice choice of the last reading (null before the first). */
  get lastPick(): KoreanVoicePick | null { return this.pick; }

  private readonly env: SpeechEnv;
  private readonly output: OutputMute | undefined;
  private readonly unsubscribeOutput: () => void;
  constructor(env: SpeechEnv, output?: OutputMute) {
    this.env = env;
    this.output = output;
    this.unsubscribeOutput = output ? output.subscribe(() => { if (output.getMuted()) this.stop(); }) : () => {};
  }

  /** Stop listening to the output switch (a replaced hub must never cancel a newer one's reading). */
  dispose(): void { this.unsubscribeOutput(); }

  get available(): boolean { return !!this.env.synth; }
  /** The voices a learner can choose from on this device (koreanVoiceChoices); empty without a synthesizer. */
  voiceChoices(): KoreanVoiceChoice[] {
    try { return this.env.synth ? koreanVoiceChoices(this.env.synth.getVoices()) : []; } catch { return []; }
  }
  /** Follow the device's voice list (it fills late in Chromium); a no-op where the engine cannot say. */
  onVoicesChanged(listener: () => void): () => void {
    try { return this.env.onVoicesChanged?.(listener) ?? (() => {}); } catch { return () => {}; }
  }
  getStatus = (): ReadAloudStatus => this.status;
  subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };

  private set(status: ReadAloudStatus) { this.status = status; for (const l of [...this.listeners]) l(); }

  /**
   * `voiceUri` reads with that one voice (the settings' 들어 보기 preview): the pick is not reported or kept, and a voice the
   * device no longer has starts nothing.
   */
  play(id: string, markdown: string, finished?: (outcome: PlaybackOutcome) => void, voiceUri?: string): ReadAloudStartResult {
    const synth = this.env.synth;
    if (!synth) return { started: false, skippedCode: false, note: null };
    if (this.output?.getMuted()) return { started: false, skippedCode: false, note: null };
    const { text, skippedCode } = speakableText(markdown);
    const note = skippedCode ? READ_ALOUD_CODE_SKIPPED : null;
    let preview: VoiceLike | undefined;
    if (voiceUri !== undefined) {
      preview = koreanVoiceChoices(synth.getVoices()).find((c) => c.uri === voiceUri)?.voice;
      if (!preview) return { started: false, skippedCode, note };
    }
    this.stop();
    const chunks = chunkForSpeech(text);
    if (chunks.length === 0) return { started: false, skippedCode, note };
    this.finished = finished ?? null;
    this.speakChunks(id, chunks, preview);
    return { started: true, skippedCode, note };
  }

  /**
   * CGP-VOICE-R-028: after `blocked`, read on from the first chunk that did not finish. Called from a
   * press, so the engine has its user gesture. False (and nothing spoken) when this answer is not
   * blocked, the synthesizer is gone or the speaker switch is off.
   */
  resume(id: string): boolean {
    const synth = this.env.synth;
    const pending = this.pending;
    if (!synth || this.status.kind !== "blocked" || this.status.id !== id || !pending || pending.id !== id) return false;
    if (this.output?.getMuted()) return false;
    this.pending = null;
    this.speakChunks(id, pending.chunks, pending.preview);
    return true;
  }

  private speakChunks(id: string, chunks: string[], preview?: VoiceLike): void {
    const synth = this.env.synth!;
    const generation = ++this.generation;
    let voice: VoiceLike | null;
    if (preview) {
      voice = preview;
    } else {
      const pick = chooseKoreanVoice(synth.getVoices(), this.env.chosenVoiceUri?.() ?? null);
      this.pick = pick;
      voice = pick.voice;
      const picked = voice?.voiceURI ?? voice?.name ?? "";
      if (picked !== this.lastPicked) { this.lastPicked = picked; try { this.env.onVoicePicked?.(pick); } catch { /* reporting never stops a reading */ } }
    }
    const heard = new Set<number>();
    this.set({ kind: "playing", id });
    chunks.forEach((chunk, index) => {
      if (generation !== this.generation) return;
      const utterance = this.env.makeUtterance(chunk);
      utterance.lang = READ_ALOUD_LANG;
      utterance.rate = 1;
      utterance.voice = voice;
      const last = index === chunks.length - 1;
      utterance.onend = () => {
        if (generation !== this.generation) return;
        heard.add(index);
        if (!last) return;
        const done = this.finished; this.finished = null;
        this.set({ kind: "idle" });
        done?.("completed");
      };
      utterance.onerror = (event) => {
        if (generation !== this.generation) return;
        // stop() and a newer play() end the old queue with these; they are not failures.
        if (event?.error === "canceled" || event?.error === "interrupted") { if (this.finished) this.stop(); return; }
        this.generation++;
        const done = this.finished; this.finished = null;
        try { synth.cancel(); } catch { /* ignore */ }
        if (event?.error === "not-allowed") {
          // Autoplay policy: keep what was not heard, so one press can read on from there.
          this.pending = { id, chunks: chunks.filter((_, i) => !heard.has(i)), ...(preview ? { preview } : {}) };
          this.set({ kind: "blocked", id });
          // A later manual resume must not restart a continuous conversation's microphone.
          done?.("error");
          return;
        }
        this.set({ kind: "error", id });
        done?.("error");
      };
      synth.speak(utterance);
    });
  }

  stop(): void {
    this.generation++;
    const done = this.finished; this.finished = null;
    this.pending = null;
    // Nothing playing means nothing to cancel: an idle hub never touches the synthesizer.
    if (this.status.kind === "idle") { done?.("stopped"); return; }
    try { this.env.synth?.cancel(); } catch { /* ignore */ }
    this.set({ kind: "idle" });
    done?.("stopped");
  }
}
