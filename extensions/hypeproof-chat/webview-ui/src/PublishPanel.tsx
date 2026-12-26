// "사용자 테스트용으로 공개" panel (cr-publish, #1393; CR-17–CR-22, CR-39, CR-64, CR-73, CR-81).
//
// Draws what the host computed (`PublishView`) and sends the student's own actions back. It
// decides nothing: whether the version is verified (CR-81), what is in the published set,
// the refusal of a file, the links and their QR codes are the host's and the Service's. A
// disabled button here is a picture, not a lock (the host and the Service refuse by name).
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { ChatIcon } from "./ChatDetails";
import { useDialogFocus } from "./dialogFocus";
import { imeComposing } from "./imeGuard";
import type { PublishForm, PublishLinkView, PublishStart, PublishView } from "../../src/publishView";
import { EXPIRY_CHOICES, METHOD_CHOICES, SHARING_UNKNOWN } from "../../src/publishView";

import { activePublishLink, publishSharing } from "../../src/publishSharing";
import { VersionStatsTiles } from "./VersionStatsTiles";
import { PUBLISH_NOTICE_ACK, PUBLISH_NOTICE_LINES, PUBLISH_NOTICE_TITLE } from "../../src/publishNotice";

const VERIFIED_LINE: Record<PublishView["verification"]["state"], string> = {
  verified: "검증됨 · 이 버전은 기대 조건을 모두 통과했어요",
  failed: "검증 안 됨 · 통과하지 못한 조건이 있어요",
  incomplete: "검증 안 됨 · 확인되지 않은 조건이 있어요",
  needs_recheck: "검증 안 됨 · 파일이 바뀐 뒤 아직 다시 테스트하지 않았어요",
  not_verified: "검증 안 됨 · 이 버전은 아직 테스트하지 않았어요",
};
const LINK_STATE: Record<string, string> = { live: "열림", revoked: "꺼짐", expired: "기간 끝남" };
const shortId = (id: string | null) => (id ? id.replace(/^sha256:/, "").slice(0, 8) : "—");
const day = (ms: number) => new Date(ms).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

/** The day and hour a link of `days` made now ends, written out. */
const endOf = (days: number, now: number) => new Date(now + days * 86_400_000).toLocaleString("ko-KR", { month: "long", day: "numeric", weekday: "short", hour: "numeric" });

function ExpiryPicker(props: { value: number | null; now: number; onChange(v: number): void; name: string }) {
  return (
    <div className="hps-publish-expiry" role="radiogroup" aria-label="링크 기간">
      <span>링크를 언제까지 열어 둘까요?</span>
      {EXPIRY_CHOICES.map((d) => (
        <label key={d}>
          <input type="radio" name={props.name} checked={props.value === d} onChange={() => props.onChange(d)} data-testid={`${props.name}-${d}`} />
          <span><strong>{d}일 동안</strong> <small>{endOf(d, props.now)}까지</small></span>
        </label>
      ))}
    </div>
  );
}

/**
 * CGP-ART-D-012: the responsibility notice, drawn where the learner pressed publish. 알겠어요 sends
 * the pending action with the notice version; 취소 sends nothing. Focus moves to 알겠어요 when it
 * opens and back to the control that opened it when it closes.
 */
export function PublishNoticeSheet(props: { onAcknowledge(): void; onCancel(): void; busy: boolean }) {
  const ack = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  useEffect(() => { ack.current?.focus(); }, []);
  return (
    <div className="hps-publish-notice" role="group" aria-labelledby={titleId} data-testid="publish-notice"
      onKeyDown={(e) => { if (e.key === "Escape" && !imeComposing(e)) { e.stopPropagation(); props.onCancel(); } }}>
      <strong id={titleId}>{PUBLISH_NOTICE_TITLE}</strong>
      <ul>
        {PUBLISH_NOTICE_LINES.map((line) => <li key={line} data-testid="publish-notice-line">{line}</li>)}
      </ul>
      <div className="hps-publish-notice-actions">
        <button type="button" ref={ack} className="hps-publish-notice-ack" data-testid="publish-notice-ack" disabled={props.busy} onClick={props.onAcknowledge}>{PUBLISH_NOTICE_ACK}</button>
        <button type="button" className="hps-publish-notice-cancel" data-testid="publish-notice-cancel" onClick={props.onCancel}>취소</button>
      </div>
    </div>
  );
}

/** The last characters of a link's address: four, or as many as it takes to differ from the other links, never the whole address. */
function linkTail(url: string, all: readonly (string | null)[]): string {
  const end = (u: string, n: number) => u.replace(/\/+$/, "").slice(-n);
  let n = 4;
  while (n < 12 && all.some((u) => u && u !== url && end(u, n) === end(url, n))) n++;
  return end(url, n);
}

/**
 * REQ-STUDIO-LINK-BUTTON: the link a person can show now, never behind a fold. The one just made; otherwise the newest of the
 * page as it is now; otherwise the newest of an earlier version, which keeps showing that version (`old`).
 */
export function linkToShow(view: PublishView, made: string | null, now: number): { link: PublishLinkView; versionId: string; old: boolean } | null {
  if (!view.available || view.read_failed || view.new_link_refusal) return null;
  // Experiments come newest first, the links of one experiment oldest first.
  const live = view.experiments.flatMap((e) => [...e.links].reverse().filter((l) => activePublishLink(l, now)).map((link) => ({ link, versionId: e.product_version_id, old: !!view.version.id && e.product_version_id !== view.version.id })));
  return live.find((l) => made !== null && l.link.share_url === made) ?? live.find((l) => !l.old) ?? live[0] ?? null;
}

/** The links that still show an earlier version, newest first. They stay as they are until the person switches one off. */
export function earlierLinks(view: PublishView, now: number): PublishLinkView[] {
  return view.experiments.filter((e) => !!view.version.id && e.product_version_id !== view.version.id).flatMap((e) => [...e.links].reverse().filter((l) => activePublishLink(l, now)));
}

/** Whose words the form starts with. Always a proposal: every line can be changed. */
const START_NOTE: Record<PublishStart["source"], string> = {
  test: "지난번 테스트에 적은 문장이에요.",
  hypothesis: "가설은 전에 적은 것이고, 나머지는 Studio의 제안이에요.",
  brief: "가설은 brief.md에 적은 것이고, 나머지는 Studio의 제안이에요.",
  studio: "Studio가 제안하는 문장이에요.",
};
const NO_START: PublishStart = { source: "studio", hypothesis_id: "", hypothesis: "", question: "", method: METHOD_CHOICES[0].id, criteria: "" };

export function PublishPanel(props: {
  view: PublishView;
  error: string | null;
  errorLines: string[];
  shareUrl: string | null;
  busy: boolean;
  onManifest(paths: string[]): void;
  onSubmit(form: PublishForm): void;
  onLink(experimentId: string, channel: string, expiresInDays: number, noticeVersion?: string): void;
  onRevoke(linkId: string): void;
  /** CGP-ART-R-013: open one experiment's evidence (the sources of a count). */
  onOpenEvidence?(experimentId: string): void;
  onCopy?(versionId: string, linkId?: string): void;
  /** How often the person asked for this form; each time it comes into view (REQ-STUDIO-LINK-BUTTON). */
  opened?: number;
  /** The link that was just copied. */
  copied?: string | null;
  onRefresh?(): void;
  onClose(): void;
}) {
  // REQ-STUDIO-FOCUS-RESTORE: host-opened inline panel; closing returns focus, never to <body>.
  const panel = useRef<HTMLElement>(null);
  useDialogFocus(panel, { open: true, kind: "inline", initialFocus: "idle" });
  const { view } = props;
  const [now, setNow] = useState(Date.now());
  const refresh = useRef(props.onRefresh);
  refresh.current = props.onRefresh;
  useEffect(() => {
    const clock = setInterval(() => setNow(Date.now()), 1000);
    const poll = setInterval(() => refresh.current?.(), 15000);
    const focus = () => { setNow(Date.now()); refresh.current?.(); };
    window.addEventListener('focus', focus);
    return () => { clearInterval(clock); clearInterval(poll); window.removeEventListener('focus', focus); };
  }, []);
  const versions = [...new Set([view.version.id, ...view.experiments.map(e => e.product_version_id)])].filter((id): id is string => !!id);
  const stale = !!view.read_failed;
  const settingsId = useId();
  const settings = useRef<HTMLDetailsElement>(null);
  const currentSharing = publishSharing(view.version.id, view.experiments, now);
  const sharingState = stale || !view.available || !view.version.id ? 'unknown' : currentSharing.state;
  const sharingText = { live: '링크가 있는 누구나', closed: '링크 끊김', unpublished: '나만 볼 수 있어요', unknown: '공유 상태 확인 필요' }[sharingState];
  const [settingsOpen, setSettingsOpen] = useState(false);
  const openSettings = () => {
    setSettingsOpen(true);
    if (settings.current) {
      settings.current.open = true;
      settings.current.scrollIntoView?.({ block: 'nearest' });
      settings.current.querySelector('summary')?.focus();
    }
  };
  const sharingPill = <button type="button" className="hps-sharing-pill" data-testid="sharing-pill" data-sharing={sharingState}
    aria-controls={settingsId} aria-expanded={settingsOpen} aria-label={`${sharingText} · 공유 설정`} onClick={openSettings}>
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" focusable="false">
      {sharingState === 'unpublished' ? <><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></>
        : sharingState === 'unknown' ? <><circle cx="12" cy="12" r="9"/><path d="M9 9a3 3 0 0 1 6 0c0 2-3 2-3 5M12 17v1"/></>
        : <><path d="m10 7 2-2a5 5 0 0 1 7 7l-2 2M7 10l-2 2a5 5 0 0 0 7 7l2-2"/>{sharingState === 'closed' ? <path d="m3 3 18 18"/> : <path d="m9 15 6-6"/>}</>}
    </svg><span>{sharingText}</span>
  </button>;

  // The host's first values stand until the person changes a field; what the person typed is never replaced by a refresh.
  const start = view.start ?? NO_START;
  const [typed, setTyped] = useState<Partial<Omit<PublishStart, "source">>>({});
  const { hypothesis_id: hypothesisId, hypothesis, question, method, criteria } = { ...start, ...typed };
  const type = (field: keyof typeof typed) => (value: string) => setTyped((now) => ({ ...now, [field]: value }));
  const [setHypothesisId, setHypothesis, setQuestion, setMethod, setCriteria] = [type("hypothesis_id"), type("hypothesis"), type("question"), type("method"), type("criteria")];
  const [channel, setChannel] = useState("");
  const [expiry, setExpiry] = useState<number | null>(null);
  const [extraFile, setExtraFile] = useState("");
  const [devices, setDevices] = useState<Array<"camera" | "microphone">>([]);
  const [repeatedUse, setRepeatedUse] = useState(false);
  const [labels, setLabels] = useState("");
  const toggleDevice = (d: "camera" | "microphone", on: boolean) => setDevices((cur) => (on ? [...cur.filter((x) => x !== d), d] : cur.filter((x) => x !== d)));
  // The form comes into view when it is asked for, the new link as soon as it is made; the keyboard goes along.
  const ready = useRef<HTMLDivElement>(null);
  const [made, setMade] = useState<string | null>(null);
  // Only the talk scrolls: scrollIntoView would move the window around it too.
  const show = (el: HTMLElement | null) => {
    el?.focus?.({ preventScroll: true });
    const list = el?.closest?.<HTMLElement>(".hps-messages");
    if (!el || !list) return;
    const place = () => {
      const off = el.getBoundingClientRect().top - list.getBoundingClientRect().top - (parseFloat(getComputedStyle(el).scrollMarginTop) || 0);
      if (Math.abs(off) > 1) list.scrollTo?.({ top: list.scrollTop + off, behavior: "instant" });
    };
    place();
    // The talk may still glide to its newest message (ChatPanel) and would take the form along: hold the place for a moment,
    // until the person scrolls or types.
    const until = performance.now() + 800, own = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
    let held = true;
    const release = () => { held = false; for (const type of own) window.removeEventListener(type, release, true); };
    for (const type of own) window.addEventListener(type, release, true);
    const hold = () => { if (!held) return; if (performance.now() > until || !el.isConnected) return release(); place(); requestAnimationFrame(hold); };
    requestAnimationFrame(hold);
  };
  // In a low window the message box lies over the end of the talk (.hps-input-area is sticky): the row with the press stands above it.
  useLayoutEffect(() => {
    const el = panel.current, list = el?.closest?.<HTMLElement>(".hps-messages"), shell = list?.parentElement;
    const part = (name: string) => shell && Array.from(shell.children).find((child) => child.classList.contains(name));
    const box = part("hps-input-area"), head = part("hp-mission");
    if (!el || !list || !shell || !box || typeof ResizeObserver !== "function") return;
    // layout-loop-ok: no React state; it moves only what is inside the talk, never one of the boxes it measures.
    const measure = () => {
      const talk = list.getBoundingClientRect(), top = Math.max(talk.top, head?.getBoundingClientRect().bottom ?? 0), end = Math.min(talk.bottom, box.getBoundingClientRect().top);
      el.style.setProperty("--hps-covered", `${Math.max(0, Math.ceil(talk.bottom - end))}px`);
      // In a strip of a talk a row that stays would cover the very fields it waits for: there it stands at the end of the form.
      if (end - top < 160) el.setAttribute("data-low", ""); else el.removeAttribute("data-low");
    };
    measure();
    const watch = new ResizeObserver(measure);
    for (const each of [list, box, shell]) watch.observe(each);
    shell.addEventListener("scroll", measure, { passive: true });
    return () => { watch.disconnect(); shell.removeEventListener("scroll", measure); };
  }, []);
  useLayoutEffect(() => { if (props.opened) show(panel.current); }, [props.opened]);
  useEffect(() => {
    if (!props.shareUrl) return;
    setMade(props.shareUrl); setTyped({}); setExpiry(null);
  }, [props.shareUrl]);
  useLayoutEffect(() => { if (made) show(ready.current); }, [made]);
  const shown = linkToShow(view, made, now);
  const [more, setMore] = useState<Record<string, { channel: string; expiry: number | null }>>({});
  const disabled = props.busy || !view.available;
  const criteriaList = criteria.split("\n").map((s) => s.trim()).filter(Boolean);
  // REQ-STUDIO-PUBLISH-RIGHTS: the host decides and refuses on its own; here only the way to a new link is not drawn.
  const refused = view.new_link_refusal ?? null;
  const canSubmit = !disabled && !stale && !refused && !!view.version.id && expiry !== null && !!question.trim() && criteriaList.length > 0 && (!!hypothesisId || !!hypothesis.trim());
  // The closed button says what it waits for, in the fields' own names.
  const missing = [!hypothesisId && !hypothesis.trim() && "가설", !question.trim() && "알고 싶은 것", !criteriaList.length && "성공 기준", expiry === null && "링크 기간"].filter(Boolean);
  // CGP-ART-R-012: a new link waits for the notice until this learner acknowledged its version.
  // The host refuses on its own; this only decides whether to show the sheet first.
  const [pendingNotice, setPendingNotice] = useState<{ kind: "submit" } | { kind: "link"; experimentId: string } | null>(null);
  const noticeOpener = useRef<HTMLElement | null>(null);
  const needsNotice = !!view.publish_notice && !view.publish_notice.acknowledged;
  const askNotice = (pending: NonNullable<typeof pendingNotice>, opener: HTMLElement | null) => {
    noticeOpener.current = opener;
    setPendingNotice(pending);
  };
  const closeNotice = () => {
    setPendingNotice(null);
    const opener = noticeOpener.current;
    noticeOpener.current = null;
    // The opener stays mounted (the sheet is drawn beside it), so focus can return at once.
    opener?.focus?.();
  };
  const acknowledgeNotice = () => {
    const pending = pendingNotice;
    const version = view.publish_notice?.version;
    setPendingNotice(null);
    noticeOpener.current = null;
    if (!pending || !version) return;
    if (pending.kind === "submit") submit(version);
    else {
      const expiry = more[pending.experimentId]?.expiry ?? null;
      if (expiry !== null) props.onLink(pending.experimentId, more[pending.experimentId]?.channel ?? "", expiry, version);
    }
  };
  const noticeSheet = <PublishNoticeSheet busy={props.busy} onAcknowledge={acknowledgeNotice} onCancel={closeNotice} />;
  const submit = (noticeVersion?: string) =>
    props.onSubmit({
      ...(hypothesisId ? { hypothesis_id: hypothesisId } : { hypothesis: hypothesis.trim() }),
      question: question.trim(),
      method,
      success_criteria: criteriaList,
      ...(channel.trim() ? { channel: channel.trim() } : {}),
      ...(expiry !== null ? { expires_in_days: expiry } : {}),
      ...(devices.length ? { devices } : {}),
      ...(repeatedUse ? { repeated_use: true } : {}),
      ...(labels.trim() ? { labels: labels.split("\n").map((s) => s.trim()).filter(Boolean) } : {}),
      manifest: view.version.manifest_added,
      ...(view.target ? { target: view.target.key } : {}),
      ...(noticeVersion ? { notice_version: noticeVersion } : {}),
    });

  const readyTitle = shown?.old ? "고치기 전 화면의 링크" : shown?.link.share_url === made ? "링크를 만들었어요" : "보여 줄 링크";
  // The results are measured against these lines, so they stand open and say whose words they are (D356).
  const words = (
    <div className="hps-publish-words" data-testid="publish-words" role="group" aria-label="이번에 확인할 것">
      <strong>이번에 확인할 것</strong>
      <small>{Object.keys(typed).length === 0 && !!view.start && `${START_NOTE[start.source]} `}그대로 써도 되고 고쳐도 돼요. 나중에 결과를 이 문장과 견줘 봐요. 링크를 받은 사람에게는 보이지 않아요.</small>
      {view.hypotheses.length > 0 && (
        <label>
          <span>가설 고르기</span>
          <select value={hypothesisId} onChange={(e) => setHypothesisId(e.target.value)} aria-label="가설 고르기">
            <option value="">새 가설 적기</option>
            {view.hypotheses.map((h) => (
              <option key={h.id} value={h.id}>{h.statement}</option>
            ))}
          </select>
        </label>
      )}
      {!hypothesisId && <label><span>가설</span><textarea value={hypothesis} onChange={(e) => setHypothesis(e.target.value)} placeholder="이 테스트로 확인하려는 가설 (예: 처음 쓰는 사람도 혼자 주문할 수 있다)" aria-label="가설" rows={2} /></label>}
      <label><span>알고 싶은 것</span><input value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="예: 도움 없이 주문을 마칠 수 있나?" aria-label="질문" /></label>
      <label>
        <span>방법</span>
        <select value={method} onChange={(e) => setMethod(e.target.value)} aria-label="방법">
          {METHOD_CHOICES.map((m) => (
            <option key={m.id} value={m.id}>{m.label}</option>
          ))}
        </select>
      </label>
      <label><span>성공 기준</span><textarea value={criteria} onChange={(e) => setCriteria(e.target.value)} placeholder={"한 줄에 하나 (예: 5명 중 3명이 주문 완료)"} aria-label="성공 기준" rows={Math.min(4, Math.max(1, criteriaList.length))} /></label>
      <label><span>나눠 줄 곳</span><input value={channel} onChange={(e) => setChannel(e.target.value)} placeholder="예: 학교 게시판 (비워 둬도 돼요)" aria-label="채널" maxLength={40} /></label>
    </div>
  );
  const declare = (
      <fieldset className="hps-publish-declare" data-testid="publish-declare">
        <legend>제품이 쓰는 것 (쓰지 않으면 비워 두세요)</legend>
        <label>
          <input type="checkbox" checked={devices.includes("camera")} onChange={(e) => toggleDevice("camera", e.target.checked)} data-testid="publish-device-camera" /> 카메라
        </label>
        <label>
          <input type="checkbox" checked={devices.includes("microphone")} onChange={(e) => toggleDevice("microphone", e.target.checked)} data-testid="publish-device-microphone" /> 마이크
        </label>
        <label>
          <input type="checkbox" checked={repeatedUse} onChange={(e) => setRepeatedUse(e.target.checked)} data-testid="publish-repeated-use" /> 같은 사람이 다시 와서 쓰는지 볼래요
        </label>
        <small>카메라와 마이크는 참가자가 자기 휴대폰에서 직접 허락해야 켜져요.</small>
        <textarea value={labels} onChange={(e) => setLabels(e.target.value)} placeholder={"앱이 기록할 과제 이름, 한 줄에 하나 (예: 주문)"} aria-label="기록할 과제 이름" rows={2} data-testid="publish-labels" />
        <small>여기 적은 이름만 기록돼요.</small>
      </fieldset>
  );
  const version = (
    <div className="hps-publish-version" data-testid="publish-version" data-version={view.version.id ?? ""}>
      <div data-testid="publish-verified" data-state={view.verification.state}>
        {VERIFIED_LINE[view.verification.state]}
      </div>
      <div>
        공개할 버전 {shortId(view.version.id)} · 파일 {view.version.files.length}개
      </div>
      <details>
        <summary>올라갈 파일 보기</summary>
        <ul data-testid="publish-files">
          {view.version.files.map((f) => (
            <li key={f.path}>
              {f.path} {view.version.manifest_added.includes(f.path) ? "(직접 추가)" : ""}
            </li>
          ))}
        </ul>
        <div className="hps-publish-manifest">
          <input value={extraFile} onChange={(e) => setExtraFile(e.target.value)} placeholder="페이지가 직접 부르지 않는 파일 경로 (예: data/menu.json)" aria-label="추가할 파일 경로" />
          <button type="button" disabled={disabled || !extraFile.trim()} onClick={() => { props.onManifest([...view.version.manifest_added, extraFile.trim()]); setExtraFile(""); }}>
            파일 추가
          </button>
        </div>
      </details>
    </div>
  );
  // Only the period is asked of the person (CR-19 sets none for them). It comes after the lines and the boxes, so nobody can
  // press before passing them; the press itself stays in sight and says what it waits for.
  const form = (
    <div className="hps-publish-form" data-testid="publish-form">
      <p className="hps-publish-lead">{view.target && <>공개할 페이지 <strong data-testid="publish-page">{view.target.page}</strong>. </>}{shown?.old ? "고친 화면을 보여 줄 새 링크를 만들어요." : "링크를 받은 사람은 Studio 없이 휴대폰에서도 이 화면을 써 볼 수 있어요."}</p>
      {view.version.refusal && <div className="hps-publish-refusal" data-testid="publish-refusal">{view.version.refusal}{view.version.refusal_lines.length > 0 && <ul>{view.version.refusal_lines.map((l) => <li key={l}>{l}</li>)}</ul>}</div>}
      {words}
      {declare}
      {version}
      <ExpiryPicker value={expiry} onChange={setExpiry} now={now} name="publish-expiry" />
      <div className="hps-publish-send">
        {pendingNotice?.kind === "submit" && noticeSheet}
        <div className="hps-publish-actions">
          <button type="button" className="hp-cta-quiet" data-testid="publish-submit" disabled={!canSubmit} onClick={(ev) => (needsNotice ? askNotice({ kind: "submit" }, ev.currentTarget) : submit())}>
            {shown?.old ? "고친 화면으로 새 링크 만들기" : "공개하고 테스트 시작"}
          </button>
          {sharingPill}
          {props.busy ? <small role="status">코치가 답을 마치면 누를 수 있어요.</small> : !!view.version.id && missing.length > 0 && <small role="status" data-testid="publish-missing">아직 정하지 않은 것: {missing.join(", ")}</small>}
        </div>
      </div>
    </div>
  );
  const switchOff = (l: PublishLinkView) => <button type="button" className="hp-cta-quiet" disabled={disabled} data-testid="publish-old-off" onClick={() => props.onRevoke(l.id)}>고치기 전 링크 끄기</button>;
  const earlier = shown && !shown.old ? earlierLinks(view, now) : [];

  return (
    <section ref={panel} className="hps-publish" tabIndex={-1} data-testid="publish-panel" aria-label="사용자 테스트용으로 공개">
      <header>
        <strong>사용자 테스트용으로 공개</strong>
        <button type="button" onClick={props.onClose} aria-label="닫기"><ChatIcon kind="close" size={16} /></button>
      </header>
      {!view.available && sharingPill}
      {!view.available && !view.read_failed && <p data-testid="publish-unavailable">{view.reason}</p>}
      {view.read_failed && (
        <div className="hps-publish-sharing" data-testid="publish-sharing-unknown" data-sharing="unknown">
          <div role="status">{view.reason ?? SHARING_UNKNOWN}{view.stale_at ? ` · 아래는 ${day(view.stale_at)}에 확인한 마지막 상태예요. 지금과 다를 수 있어요.` : ""}</div>
        </div>
      )}
      {props.error && (
        <div className="hps-publish-error" role="alert" data-testid="publish-error">
          {props.error}
          {props.errorLines.length > 0 && (
            <ul>
              {props.errorLines.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      {view.available && refused && <p data-testid="publish-refused">{refused}{view.experiments.some((e) => e.links.some((l) => activePublishLink(l, now))) ? " 전에 만든 링크는 아래 ‘공유 설정’에서 끌 수 있어요." : ""}</p>}
      {view.available && !refused && (
        <>
          {shown && (
            <div className="hps-publish-ready" data-testid="publish-ready" data-old={shown.old ? "true" : undefined} role="group" aria-label={readyTitle} ref={ready} tabIndex={-1}>
              {/* Of a repaired page the old code is not drawn here: it would be the largest thing on the screen, and the wrong one to pass on. */}
              {shown.link.qr && !shown.old && <img src={shown.link.qr} alt="링크 QR 코드" width={140} height={140} data-testid="publish-ready-qr" />}
              <div>
                <strong role="status">{readyTitle}</strong>
                {shown.old && <p data-testid="publish-ready-old">이 링크는 고치기 전 화면을 그대로 보여 줘요. 고친 화면을 보여 주려면 아래에서 새 링크를 만들어 주세요.</p>}
                <div className="hps-publish-actions">
                  <button type="button" className="hp-cta-quiet" data-testid="publish-ready-copy" onClick={() => props.onCopy?.(shown.versionId, shown.link.id)}>링크 복사</button>
                  {shown.old && switchOff(shown.link)}
                </div>
                <div data-testid="publish-share-url"><code>{shown.link.share_url}</code></div>
              </div>
              <small role="status">{props.copied === shown.link.id ? "복사했어요. 메신저나 메일에 붙여 넣으면 돼요." : `${day(shown.link.expires_at)}까지 열려요. ${shown.old ? "QR 코드는" : "끄기는"} 아래 ‘공유 설정’에 있어요.`}</small>
              {earlier.length > 0 && <div data-testid="publish-earlier">
                <p>고치기 전 화면을 보여 주는 링크가 아직 열려 있어요. 이미 받은 사람은 그 화면을 계속 봐요. 그대로 두어도 되고, 꺼도 돼요.</p>
                {earlier.slice(0, 3).map((l) => <p key={l.id}>주소 끝 {linkTail(l.share_url!, view.experiments.flatMap((e) => e.links.map((x) => x.share_url)))} · {day(l.expires_at)}까지 {switchOff(l)}</p>)}
                {earlier.length > 3 && <p>나머지 {earlier.length - 3}개는 아래 ‘공유 설정’에 있어요.</p>}
              </div>}
            </div>
          )}
          {/* With a link of this very page there is nothing more to make: the form for another test waits in a fold. */}
          {shown && !shown.old ? <details className="hps-publish-new"><summary>새 테스트 시작하기</summary>{form}</details> : form}

          <div className="hps-publish-sharing" aria-label="버전별 공유 상태">
            {versions.map(id => {
              const sharing = publishSharing(id, view.experiments, now);
              const copyReason = stale ? `${SHARING_UNKNOWN}. 확인한 뒤에 복사할 수 있어요.` : sharing.reason;
              return <div key={id} data-testid="publish-sharing" data-version={id} data-sharing={sharing.state} data-stale={stale ? "true" : undefined}>
                <div>버전 {shortId(id)}{id === view.version.id ? ' (지금 버전)' : ' (이전 버전)'}</div>
                <div role="status">{sharing.label} · 활성 링크 {sharing.count}개{stale ? ` · ${view.stale_at ? `${day(view.stale_at)}에 확인한 상태` : "마지막으로 확인한 상태"}` : ""}</div>
                <button type="button" disabled={disabled || stale || !sharing.url} title={copyReason ?? '이 버전의 활성 링크 복사'} onClick={() => { if (!stale && sharing.url && !disabled) props.onCopy?.(id); }}>링크 복사</button>
                {copyReason && <div>{copyReason}</div>}
                {!stale && <VersionStatsTiles stats={view.stats?.[id]} {...(props.onOpenEvidence ? { onOpenEvidence: props.onOpenEvidence } : {})} />}
              </div>;
            })}
          </div>

          {view.timing && !view.timing.ok && (
            <div className="hps-publish-timing" data-testid="publish-timing">
              공개에 {(view.timing.ms / 1000).toFixed(1)}초 걸렸어요 (목표 10초 · 원인 {view.timing.cause})
            </div>
          )}

        </>
      )}
      <details ref={settings} id={settingsId} className="hps-share-settings" open={settingsOpen} onToggle={event => setSettingsOpen(event.currentTarget.open)}>
        <summary>공유 설정</summary>
        <p>{sharingState === 'unknown' ? (view.reason ?? SHARING_UNKNOWN) : `${currentSharing.label} · 활성 링크 ${currentSharing.count}개`}</p>
        {sharingState === 'unpublished' && !refused && <p>먼저 이 버전을 공개해야 링크를 만들 수 있어요.</p>}
        {sharingState === 'unknown' && <button type="button" className="hps-sharing-refresh" onClick={() => props.onRefresh?.()} disabled={props.busy}>상태 다시 확인</button>}
          {view.available && view.experiments.map((e) => (
            <div className="hps-publish-experiment" key={e.id} data-testid="publish-experiment" data-experiment={e.id}>
              <div>
                <strong>{e.question}</strong> · {e.week}주차 · 버전 {shortId(e.product_version_id)} {e.current_version ? "(지금 버전)" : "(이전 버전 · 이 실험은 계속 이 버전을 보여 줘요)"}
              </div>
              {e.hypothesis && <div>가설: {e.hypothesis}</div>}
              {e.sessions && (
                <div className="hps-publish-sessions" data-testid="publish-sessions">
                  링크를 연 횟수:{" "}
                  {[...Object.entries(e.sessions.channels).map(([k, n]) => `${k} ${n}`), `채널 이름 없음 ${e.sessions.unlabelled}`, `알 수 없음 ${e.sessions.unknown}`].join(" · ")}
                  <div className="hps-publish-note">연 횟수예요. 원한다는 뜻은 아니에요.</div>
                </div>
              )}
              {e.links.map((l) => (
                <div className="hps-publish-link" key={l.id} data-testid="publish-link" data-state={l.state}>
                  <div>
                    {/* Without the address two links of one day look the same: its last characters tell them apart, more of them when four are the same (REQ-STUDIO-PUBLISH-RIGHTS). */}
                    {refused && l.share_url && <>주소 끝 {linkTail(l.share_url, view.experiments.flatMap((x) => x.links.map((y) => y.share_url)))} · </>}
                    {l.channel ?? "채널 이름 없음"} · {LINK_STATE[l.state === "live" && !activePublishLink(l, now) ? "expired" : l.state] ?? l.state} · {day(l.expires_at)}까지
                  </div>
                  {activePublishLink(l, now) && (
                    <>
                      {!refused && <code data-testid="publish-link-url">{l.share_url}</code>}
                      {!refused && l.qr && <img src={l.qr} alt={`${l.share_url} QR 코드`} data-testid="publish-qr" width={140} height={140} />}
                      <button type="button" disabled={disabled} data-testid="publish-revoke" onClick={() => props.onRevoke(l.id)}>
                        링크 끄기
                      </button>
                    </>
                  )}
                </div>
              ))}
              {e.status === "running" && !refused && (
                <div className="hps-publish-more">
                  <input value={more[e.id]?.channel ?? ""} onChange={(ev) => setMore((m) => ({ ...m, [e.id]: { channel: ev.target.value, expiry: m[e.id]?.expiry ?? null } }))} placeholder="다른 채널 이름 (예: 1:1 메시지)" aria-label="다른 채널" maxLength={40} />
                  <ExpiryPicker value={more[e.id]?.expiry ?? null} onChange={(v) => setMore((m) => ({ ...m, [e.id]: { channel: m[e.id]?.channel ?? "", expiry: v } }))} now={now} name={`publish-more-${e.id}`} />
                  <button type="button" disabled={disabled || stale || (more[e.id]?.expiry ?? null) === null} onClick={(ev) => (needsNotice ? askNotice({ kind: "link", experimentId: e.id }, ev.currentTarget) : props.onLink(e.id, more[e.id]?.channel ?? "", more[e.id]!.expiry!))}>
                    링크 하나 더 만들기
                  </button>
                  {pendingNotice?.kind === "link" && pendingNotice.experimentId === e.id && noticeSheet}
                </div>
              )}
            </div>
          ))}
      </details>
    </section>
  );
}
