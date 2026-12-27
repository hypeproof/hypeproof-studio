// 읽어 주기 목소리 (Jay, 2026-11-16: "고를수있게해주면좋은데"; CGP-VOICE-R-024 / REQ-CGPV-24): the row in the chat's settings
// dialog that chooses which installed Korean voice reads answers aloud.
//
// - Drawn only where read-aloud is served and a synthesizer exists; otherwise nothing renders and no speech API is touched.
// - One radio per choosable voice, best first (koreanVoiceChoices: the iPhone's ranking, #4309). Each says its quality in
//   words (고음질 / 향상됨 / 기본); the first is marked 추천 and is selected until the learner picks another. Eloquence and
//   novelty voices (Eddy, Flo, Grandma, ...) are not listed.
// - 들어 보기 reads one sample sentence with that voice through the window's one read-aloud hub, so it stops any reading and
//   obeys 소리 끄기 and the voice disclosure, like 읽어 주기.
// - The choice goes to the host (setReadAloudVoice), which keeps it for this computer. Choosing the 추천 voice stores no
//   voice, so a better voice downloaded later is used. A chosen voice that is gone shows the recommended one selected and
//   says so; the next reading says it once more and reads with the recommended voice.
// - A native radio group in a fieldset: arrow keys move the choice, Tab reaches each 들어 보기, and every target is 44px.
import { useContext, useEffect, useId, useState, useSyncExternalStore } from "react";
import { hubFor, chooseReadAloudVoice, SpeechEnvContext } from "./ReadAloudButton";
import { ChatIcon } from "./ChatDetails";
import { useVoice } from "./VoiceProvider";
import { windowOutputMute } from "../../src/voiceOutputMute";
import type { KoreanVoiceChoice, ReadAloud } from "../../src/voiceReadAloud";
import {
  OUTPUT_OFF, READ_ALOUD_VOICE_LABEL, READ_ALOUD_VOICE_MISSING, READ_ALOUD_VOICE_NONE, READ_ALOUD_VOICE_PREVIEW, READ_ALOUD_VOICE_PREVIEW_STOP,
  READ_ALOUD_VOICE_RECOMMENDED, READ_ALOUD_VOICE_SAMPLE, READ_ALOUD_VOICE_SETTING_HINT, READ_ALOUD_VOICE_TIER,
} from "../../src/voiceCopy";

export const PREVIEW_ID_PREFIX = "voice-preview:";

/** `open`: whether the dialog holding the row is open; the row (and a preview in progress) goes away when it closes. */
export function ReadAloudVoiceSetting({ open = true, chosen }: { open?: boolean; chosen?: string | null }) {
  const voice = useVoice();
  const make = useContext(SpeechEnvContext);
  const served = voice.availability.kind === "on" && voice.availability.served.readAloud;
  if (!served || !open) return null;
  const hub = hubFor(make);
  if (!hub.available) return null;
  return <ReadAloudVoiceRow hub={hub} chosen={chosen ?? null} />;
}

/** The label of one voice: its name, its quality in words, and 추천 on the first. */
export function voiceChoiceLabel(c: KoreanVoiceChoice): string {
  return `${c.name} · ${READ_ALOUD_VOICE_TIER[c.tier]}${c.recommended ? ` (${READ_ALOUD_VOICE_RECOMMENDED})` : ""}`;
}

function ReadAloudVoiceRow({ hub, chosen }: { hub: ReadAloud; chosen: string | null }) {
  const voice = useVoice();
  const [choices, setChoices] = useState<KoreanVoiceChoice[]>(() => hub.voiceChoices());
  // The learner's pick in this dialog, ahead of the host's config echo.
  const [local, setLocal] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    const refresh = () => setChoices(hub.voiceChoices());
    refresh();
    return hub.onVoicesChanged(refresh);
  }, [hub]);
  useEffect(() => { setLocal(undefined); }, [chosen]);
  const status = useSyncExternalStore(hub.subscribe, hub.getStatus, hub.getStatus);
  const muted = useSyncExternalStore(windowOutputMute.subscribe, windowOutputMute.getMuted, windowOutputMute.getMuted);
  // A preview still playing when the dialog closes stops with it.
  useEffect(() => () => { const s = hub.getStatus(); if (s.kind === "playing" && s.id.startsWith(PREVIEW_ID_PREFIX)) hub.stop(); }, [hub]);
  const id = useId();
  const legendId = `${id}-legend`, hintId = `${id}-hint`;

  const want = local !== undefined ? local : chosen;
  const found = want ? choices.find((c) => c.uri === want) : undefined;
  const missing = !!want && choices.length > 0 && !found;
  const selected = found?.uri ?? choices[0]?.uri ?? "";
  const hint = choices.length === 0 ? READ_ALOUD_VOICE_NONE : missing ? READ_ALOUD_VOICE_MISSING : READ_ALOUD_VOICE_SETTING_HINT;

  const pick = (c: KoreanVoiceChoice) => {
    const next = c.recommended ? null : c.uri;
    setLocal(next);
    chooseReadAloudVoice(next);
  };
  const preview = (c: KoreanVoiceChoice) => {
    const previewId = PREVIEW_ID_PREFIX + c.uri;
    if (status.kind === "playing" && status.id === previewId) { hub.stop(); return; }
    voice.gate(() => { hub.play(previewId, READ_ALOUD_VOICE_SAMPLE, undefined, c.uri); });
  };

  return (
    <fieldset className="hps-text-size hps-voice-choice" aria-describedby={hintId}>
      <legend id={legendId}>{READ_ALOUD_VOICE_LABEL}</legend>
      {choices.map((c) => {
        const playing = status.kind === "playing" && status.id === PREVIEW_ID_PREFIX + c.uri;
        const label = voiceChoiceLabel(c);
        return (
          <div key={c.uri} className="hps-voice-choice-row" data-tier={c.tier} data-recommended={c.recommended ? "true" : undefined}>
            <label>
              <input type="radio" name={`${id}-voice`} value={c.uri} checked={selected === c.uri} onChange={() => pick(c)} />
              <span>{label}</span>
            </label>
            <button type="button" className="hps-voice-preview" aria-pressed={playing} disabled={muted}
              aria-label={`${label} ${playing ? READ_ALOUD_VOICE_PREVIEW_STOP : READ_ALOUD_VOICE_PREVIEW}${muted ? `, ${OUTPUT_OFF}` : ""}`}
              onClick={() => preview(c)}>
              <ChatIcon kind={playing ? "stop" : "play"} size={16} /><span>{playing ? READ_ALOUD_VOICE_PREVIEW_STOP : READ_ALOUD_VOICE_PREVIEW}</span>
            </button>
          </div>
        );
      })}
      <p id={hintId} className="hps-voice-choice-hint" data-state={choices.length === 0 ? "none" : missing ? "missing" : "listed"}>{hint}</p>
    </fieldset>
  );
}
