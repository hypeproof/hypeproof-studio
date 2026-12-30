import { FEEDBACK_ENTRY_LABEL } from "../../src/problemReport";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { StartState } from "../../src/startPageProtocol";
import { onHostMessage, postToHost } from "./vscode";
import { startPageCopy } from "../../src/coachIdentity";
import { Brand } from "./Brand";
import { ChatIcon } from "./ChatDetails";
import "./start.css";

import { MemberApprovalInbox } from "./MemberApprovalInbox";
import { AccountEntry } from "./AccountEntry";
import { InstructorInbox } from "./InstructorInbox";
import { StartSettingsSheet } from "./StartSettingsSheet";
import { activityLabel, passSummary, trialAllowance, trialEndedFacts, trialSummary } from "./activityLabel";
import { trialEntryNote } from "../../src/trialOffer";
import { MAS_REFUSAL } from "../../src/distribution";
import { FREE_START_COPY, freeCalmNotice, freeEndedBody } from "../../src/freeStart";
import { START_UPDATE_COPY, startUpdateNotice } from "../../src/startUpdateNotice";
import { imeComposing } from "./imeGuard";
import { accountGreeting } from "../../src/accountGreeting";
import { AccountQuestionCard } from './AccountQuestionCard';

/** The last two segments of a workspace path ("…/local-trial-744/workspace"); the full path stays in the title and accessible name. */
export function shortWorkspace(path: string): string {
  const sep = path.includes("\\") && !path.includes("/") ? "\\" : "/";
  const parts = path.split(/[\\/]+/).filter(Boolean);
  return parts.length <= 2 ? path : `…${sep}${parts.slice(-2).join(sep)}`;
}

export function StartPage() {
  const [state, setState] = useState<StartState>({ checking: true, version: "", offerPending: true });
  const [token, setToken] = useState("");
  const [editing, setEditing] = useState(false);
  const [chosen, setEntry] = useState<"trial" | "classroom" | "account" | null>(null);
  const signedIn = state.account?.status === "signedIn";
  // After "under 14" nothing on the page leads to Google; an account that is already signed in stays reachable.
  const noSignIn = (state.freeStart?.age === "under14" || !!state.under14) && !signedIn;
  // The account view may have been opened with a sign-in that is over. It ends with it, in the same drawing, and is not kept for later.
  const entry = noSignIn && chosen === "account" ? null : chosen;
  useEffect(() => { if (noSignIn && chosen === "account") { setEntry(null); setEditing(false); } }, [noSignIn, chosen]);
  const input = useRef<HTMLInputElement>(null);
  // An answer typed in the question card and not sent: leaving the card asks first (the host swaps this window for the chat).
  const [draft, setDraft] = useState(false);
  const [leaveAsk, setLeaveAsk] = useState(false);
  // The action held back while the confirmation is open; it is kept in a ref so one press of 이동하기 runs it once.
  const held = useRef<(() => void) | null>(null);
  const dropHeld = () => { held.current = null; setLeaveAsk(false); };
  useEffect(() => { if (!draft) dropHeld(); }, [draft]);
  // A new card (its binding changed) drops the confirmation and what it held.
  useEffect(() => { dropHeld(); }, [state.questionCard?.binding]);
  /** Runs `go` at once, or after 이동하기 when the question card holds an unsent answer. */
  const guard = (go: () => void) => { if (draft) { held.current = go; setLeaveAsk(true); } else go(); };
  const confirmLeave = () => { const go = held.current; dropHeld(); go?.(); };
  // CGP-SHELL-R-014 — "설정" opens the learner sheet here; the VS Code editor only via its "고급 설정".
  const [approvalsOpen, setApprovalsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  useEffect(() => { if(state.account?.status!=="signedIn" || !state.memberApprovals?.entryVisible) setApprovalsOpen(false); }, [state.account?.status,state.memberApprovals?.entryVisible]);
  const settingsOpener = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const off = onHostMessage(msg => {
      if (msg.type !== "startState") return;
      setState(msg.state);
      // A saved order of an older build never takes the screen: the start page has no payment view.
      // REQ-STUDIO-JOIN-LINK — while a join link holds the code form open, a refresh does not close it.
      if (!msg.state.checking && !msg.state.error && msg.state.profile && !msg.state.joinLink) { setToken(""); setEditing(false); setEntry(e => e === "account" && msg.state.candidate ? null : e); }
    });
    postToHost({ type: "startReady" });
    return off;
  }, []);
  // #4287 — the offer could not be read: when the network is back, the host reads it again.
  useEffect(() => {
    if (!state.offerUnreadable) return;
    const again = () => postToHost({ type: "startReady" });
    window.addEventListener("online", again);
    return () => window.removeEventListener("online", again);
  }, [state.offerUnreadable]);
  // REQ-STUDIO-JOIN-LINK — a class join link opens the class code form with the class named and the
  // code field empty and focused. Each link press (a new seq) reopens it; the code is never prefilled.
  const joinSeq = state.joinLink?.seq;
  useEffect(() => { if (joinSeq) { setToken(""); setEntry("classroom"); setEditing(true); } }, [joinSeq]);
  useEffect(() => { if (editing) input.current?.focus(); }, [editing, entry, joinSeq]);
  const connect = (e: React.FormEvent) => {
    e.preventDefault(); if (!token.trim() || state.checking) return;
    setState(s => ({ ...s, checking: true, error: undefined }));
    // REQ-STUDIO-JOIN-LINK — only the form that shows the link's class says so; the host constrains
    // nothing else.
    const joinClass = entry === "classroom" ? state.joinLink?.classId : undefined;
    postToHost({ type: "connectCourse", token, ...(joinClass ? { joinClass } : {}) });
    // A submitted credential is never retained in the document, VS Code state or storage.
    setToken("");
  };
  const copy = startPageCopy(state.coachName);
  const greeting = accountGreeting(state.account);
  // #5031 — signed out (and not the automation start): the screen asks the first question.
  const asking = !greeting && !state.automationsEnabled;
  const freeSeat = !!state.profile?.free;
  const activity = activityLabel(state.profile?.kind, state.profile?.pass, "활동", freeSeat);
  const passLeft = passSummary(state.profile?.pass);
  // TUX-SP-12 — said before the choice: a code is needed today (until the Service advertises open entry), and the Service's allowance.
  const trialNote = trialEntryNote(state.trialOffer);
  // TUX-SP-13 — a trial seat's allowance (candidate), what is left (connected), or the ended card.
  // A pass keeps passSummary and is never read as a trial.
  const trial = state.profile?.pass ? undefined : state.profile?.trial;
  const ended = trialEndedFacts(trial, Date.now(), freeSeat);
  // A free seat shows no allowance while it is in use (Jay 2026-10-19); its end still draws the ended card.
  const trialLeft = ended || freeSeat ? null : state.candidate ? trialAllowance(trial, Date.now(), freeSeat) : trialSummary(trial, Date.now(), freeSeat);
  const choose = (next: "trial" | "classroom") => { setToken(""); setEntry(next); setEditing(true); };
  // No pass is sold and the start page has no payment view (since 2026-11-13): an order an older build
  // saved stays with the host and is never drawn here, as a wait, a payment window or a way to abandon it.
  // TUX-SP-14 — free start: drawn only while the Service advertises it. While its claim leads into
  // the ordinary entry path, the free card stays on screen (no preview card, no folder choice).
  // The store build has no code field: without an answer about the offer it keeps the under-14 card.
  const free = state.freeStart ?? (state.under14 && state.codeEntry === false ? { age: "under14" as const } : undefined);
  const freeEntering = !!free?.claiming;
  const showProfile = !!state.profile && !editing && !freeEntering;
  const accountEntry = entry === "account";
  const allowActivation = state.accountActivation !== false;
  const accountDescription = allowActivation
    ? "무제한 권한이 있으면 로그인 후 바로 시작합니다. 그 외 받은 이용권도 여기서 사용할 수 있어요."
    : "Google로 로그인하여 계정과 이용 권한을 확인하세요.";
  const freeCard = !!free && !showProfile && (entry === null || freeEntering);
  const freeBlocked = free?.age === "under14";
  // e2e D2 — a saved free seat whose window is over: the card names the end, never a fresh start.
  const freeEnded = !freeBlocked && free?.ended === "expired";
  const calmNotice = freeCalmNotice(free);
  const freeCalm = calmNotice?.body ?? null;
  const freeError = free?.refusal && !freeCalm ? free.refusal.message : null;
  // A drained or paused day says when, in the title; the card then holds only the calm notice and the two links.
  const freeTitle = freeBlocked ? FREE_START_COPY.under14Title
    : freeEnded ? FREE_START_COPY.endedTitle
    : calmNotice ? calmNotice.title
    : FREE_START_COPY.readyTitle;
  // The class a join link named, shown only on the class code form.
  const joinClass = entry === "classroom" ? state.joinLink?.classId : undefined;
  // DES-SHELL-04 — the code form is the last branch of the card chain below (same conditions, same order).
  // #4287 — no answer about the offer (yet): the code field stands there at once, without a trial that may not exist.
  // Typing makes it the ordinary code form, so an answer that arrives meanwhile never takes the field away.
  const codeFirst = (!!state.offerUnreadable || !!state.offerPending) && state.codeEntry !== false && !free && (entry === null || entry === "classroom");
  const codeForm = !(accountEntry && state.account) && !freeCard && !(state.profile && !editing) && (entry !== null || codeFirst);
  // A refused code is said directly under the code field, in the flow: not a toast, not the card's end.
  // Any other error (the host leaves `errorAt` unset) stays in the card's error area.
  const fieldError = codeForm && state.errorAt === "code" && !!state.error;
  // On a small window the error area is below the edge: a press seemed to do nothing.
  useEffect(() => { if (state.error && !state.checking) document.getElementById("connection-error")?.scrollIntoView?.({ block: "nearest" }); }, [state.error, state.checking]);
  const errorLine = (className: string) => <div className={className} id="connection-error" role="alert">{state.error}{(state.previousConnected ?? (!state.candidate && !!state.profile)) && <p>기존 활동 연결은 유지됩니다.</p>}</div>;
  const openCode = () => { setToken(""); setEntry("classroom"); setEditing(true); };
  // Leaving the link's form by any path drops the link on the host, so it never constrains another form.
  const dropJoin = () => { if (state.joinLink) postToHost({ type: "joinLinkDismiss" }); };
  // "GitHub에서 이어하기": only while a code is being confirmed.
  const gh = state.candidate ? state.github : undefined;
  const ghChoice = gh?.status === "found" && !!gh.repos?.length;
  const ghBusy = gh?.status === "checking" || !!gh?.working;
  const status = gh?.working === "download" ? "GitHub에서 홈페이지를 내려받고 있어요…"
    : gh?.working === "signin" ? "GitHub 로그인 창에서 코드를 입력해 주세요."
    : gh?.status === "checking" ? "GitHub에 올린 홈페이지가 있는지 확인하고 있어요…"
    : freeEntering ? FREE_START_COPY.preparing
    : state.checking ? "연결 정보를 확인하고 있습니다." : "";

  // CGP-SHELL-R-017: the saved text size (설정 → 글자 크기) applies here too; the base size adds no markup.
  const textSize = state.settings?.textSize && state.settings.textSize !== "base" ? state.settings.textSize : undefined;
  // The card's Google button is the one sign-in while it is on screen; the header's stands in only when the card has none
  // (no account runtime, a saved activity on show). A signed-out header keeps 의견·문제 보내기 and 설정; the rest moves to the foot.
  const cardHasAccount = !!state.account && !noSignIn && (accountEntry || freeCard || (!(state.profile && !editing) && entry === null));
  const cardSignIn = cardHasAccount && state.account?.status !== "signedIn" && state.account?.status !== "waiting";
  // SX-04 — signed in, 나의 질문 is the one filled Primary on the start page; every other action
  // (the card's 이어서 하기, a code form, GitHub 이어하기, the update offer, the question card) is a peer choice.
  // While today's question card is shown, its 답하기 is the one Primary and 나의 질문 is the text link 하던 대화 이어가기.
  const cardShown = !!greeting && !!state.questionCard?.card;
  const myQuestionPrimary = !!greeting && allowActivation && !cardShown;
  const primary = (!!greeting && allowActivation) ? "studio-choice" : "studio-primary";
  const page = useRef<HTMLElement>(null);
  // The question card (AccountQuestionCard) draws its own emphasis; it steps down beside 나의 질문 after every render.
  useLayoutEffect(() => {
    if (!myQuestionPrimary) return;
    page.current?.querySelectorAll(".studio-question .studio-primary").forEach(b => b.classList.replace("studio-primary", "studio-choice"));
  });
  const moreButtons =<>{state.automationsEnabled && <button onClick={() => guard(() => postToHost({ type: "openEmailAutomation" }))}>메일 자동화 열기</button>}<button onClick={() => guard(() => postToHost({ type: "openLocalReview" }))}>나의 변화 기록</button>{state.skillStore && state.profile?.kind !== "classroom" && <button onClick={() => guard(() => postToHost({ type: "openSkillStore" }))}>스킬 스토어</button>}<button onClick={() => guard(() => postToHost({ type: "openStudioFiles" }))}>파일</button></>;
  return <main ref={page} className="studio-start" data-text-size={textSize} onClick={event => {
    // The card's sign-in also opens the account view, so the wait for approval and the way back are in one place.
    // This runs in the bubble phase, after the button's own click has posted accountSignIn. In the capture phase,
    // React drew the account view before the bubble phase, so the card's button was gone and its click posted nothing (#4917).
    if ((event.target as Element).closest('.studio-google') && !accountEntry && state.account) { setEntry("account"); setEditing(true); }
  }} onClickCapture={event => {
    const choice = (event.target as Element).closest('button, a');
    if (state.personalReflectionPending && choice && !choice.closest('[data-personal-question-flow]') && !choice.hasAttribute('data-personal-question-entry')) postToHost({ type: 'cancelPersonalReflection' });
  }}>
    {approvalsOpen && state.account?.status === "signedIn" && state.memberApprovals?.entryVisible && <MemberApprovalInbox view={state.memberApprovals} post={postToHost} close={() => setApprovalsOpen(false)} />}
    <header className="studio-top"><Brand/><nav className="studio-nav" aria-label="Studio 탐색">{state.account?.status === "signedIn" && state.memberApprovals?.entryVisible && <button onClick={() => guard(() => { setApprovalsOpen(true); postToHost({type:"memberApprovalRefresh"}); })}>확인 요청</button>}{signedIn && moreButtons}{!cardSignIn && !noSignIn && <button disabled={state.checking} onClick={() => guard(() => { if (!state.account) { postToHost({ type: "accountSignIn" }); return; } setEntry("account"); setEditing(true); })}>{signedIn ? "내 계정 · 이용권" : "Google 로그인"}</button>}<button onClick={() => guard(() => postToHost({ type: "reportProblem" }))}>{FEEDBACK_ENTRY_LABEL}</button><button ref={settingsOpener} aria-haspopup="dialog" aria-expanded={settingsOpen} onClick={() => setSettingsOpen(true)}>설정</button></nav></header>
    {leaveAsk && draft && <div role="group" aria-label="쓰던 답 확인" data-personal-question-entry="true"><p className="studio-help" role="alert">쓰던 답은 보내지 않았어요. 이동하면 사라져요.</p>
      <button type="button" className="studio-choice" data-personal-question-entry="true" onClick={confirmLeave}>이동하기</button>
      <button type="button" className="studio-text-button" onClick={dropHeld}>계속 쓰기</button></div>}
    <StartUpdateNotice update={state.update} primary={primary} />
    <StartSettingsSheet open={settingsOpen} onClose={() => setSettingsOpen(false)} opener={() => settingsOpener.current} view={state.settings} />
    <div className="studio-main">
      <section className="studio-intro" aria-labelledby="start-title">
        <p className="studio-eyebrow" data-testid={greeting ? "account-greeting" : undefined}><span/> {greeting ?? "생각에서, 나의 결과물로"}</p>
        {greeting && state.questionCard && <AccountQuestionCard key={state.questionCard.binding ?? 'none'} view={state.questionCard} post={postToHost} onDraft={setDraft} />}
        {greeting && state.teamProduct?.available && <section className="studio-question" aria-label="질문 시작과 사용 기록">
          {state.questionCard?.status === 'ready' && state.questionCard.card === null && <><p>어디부터 이야기해 볼까요?</p><div className="studio-question-choices">{([{id:'goal',label:'이루고 싶은 일'}, {id:'method',label:'다르게 해 볼 방법'}, {id:'decision',label:'결정이 필요한 일'}] as const).map(f => <button key={f.id} disabled={state.teamProduct?.busy || (!!state.teamProduct?.pendingFocus && state.teamProduct.pendingFocus !== f.id)} onClick={() => postToHost({type:'teamQuestionFocus',binding:state.teamProduct!.binding!,choice:f.id})}>{f.label}</button>)}<button onClick={() => postToHost({type:'questionCardRefresh'})}>질문 다시 조회</button></div></>}
          <details><summary>사용 경험 개선 {state.teamProduct.granted ? '참여 중' : '설정'}</summary><p>{state.teamProduct.notice}</p><button disabled={state.teamProduct.busy} onClick={() => postToHost({type:'teamProductConsent',binding:state.teamProduct!.binding!,granted:!state.teamProduct!.granted})}>{state.teamProduct.granted ? '수집 중지' : '동의하고 참여'}</button></details>
          {state.teamProduct.message && <p role="status">{state.teamProduct.message}</p>}
        </section>}
        {!(greeting && state.questionCard?.card) && <><h1 id="start-title">{greeting || !state.automationsEnabled ? <>오늘 어떤 일을 <br/><span>먼저 풀어볼까요?</span></> : <>어떤 업무를<br/><span>자동화할까요?</span></>}</h1>
        <p className="studio-lead">{greeting ? <>마음에 남은 생각이나 맡은 일부터 이야기해요.<br className="studio-wide"/> 질문을 나누며 다음 행동을 함께 정해요.</> : state.automationsEnabled ? <>평소 하던 일을 코치에게 설명해 주세요.<br className="studio-wide"/> 함께 스킬을 만들고, 하나씩 연결해 실행해요.</> : <>질문 하나를 받고, 내 말로 답해요.<br className="studio-wide"/> 이야기를 나누며 다음 행동은 스스로 정해요.</>}</p></>}
        {!state.leaving && !noSignIn && (allowActivation || (greeting && state.memberApprovals?.entryVisible)) && <div className="studio-entry-options" aria-label="나를 알아가는 대화">
          {/* REQ-STUDIO-MAS-DISTRIBUTION: it needs an account seat, which a Mac App Store build never has. */}
          {allowActivation && cardShown && <>
            <button type="button" data-testid="personal-reflection-entry" data-personal-question-entry="true" className="studio-text-button" disabled={state.checking || state.personalReflectionPending} onClick={() => guard(() => { setEntry("account"); setEditing(true); postToHost({ type: "openPersonalReflection" }); })}>하던 대화 이어가기</button>
          </>}
          {allowActivation && !cardShown && <button data-testid="personal-reflection-entry" data-personal-question-entry="true" className="studio-primary" disabled={state.checking || state.personalReflectionPending} onClick={() => { setEntry("account"); setEditing(true); postToHost({ type: "openPersonalReflection" }); }}>{greeting ? "나의 질문" : "이 질문에 답하기"} <span aria-hidden="true">→</span></button>}
          {greeting && state.memberApprovals?.entryVisible && <button data-testid="member-approval-entry" className="studio-choice" disabled={state.checking} onClick={() => guard(() => { setApprovalsOpen(true); postToHost({ type: "memberApprovalRefresh" }); })}>내 검토가 필요한 요청 <span aria-hidden="true">→</span></button>}
          {allowActivation && <p className="studio-help">요즘의 나와 바꾸고 싶은 것을, 한 가지 질문부터 이야기해요.</p>}
        </div>}
        <div className="studio-process" aria-label={asking ? "질문 받기, 내 말로 답하기, 스스로 정하기" : "목표 정하기, 함께 만들기, 직접 검토하기"}>
          <div><span>01</span><strong>{asking ? "질문 받기" : state.automationsEnabled ? "업무 설명하기" : "목표 정하기"}</strong><p>{asking ? "질문 한 가지로 시작해요." : state.automationsEnabled ? "매번 어떤 일을 반복하나요?" : "무엇을 바꾸고 싶은가요?"}</p></div>
          <div><span>02</span><strong>{asking ? "내 말로 답하기" : state.automationsEnabled ? "AI와 스킬 만들기" : "함께 만들기"}</strong><p>{asking ? "떠오르는 대로 적어도 좋아요." : state.automationsEnabled ? "필요한 것만 하나씩 물어봐요." : copy.stepTwo}</p></div>
          <div><span>03</span><strong>{asking ? "스스로 정하기" : state.automationsEnabled ? "확인하고 실행하기" : "직접 검토하기"}</strong><p>{asking ? "다음 행동은 내가 골라요." : state.automationsEnabled ? "내용을 확인한 뒤 직접 승인해요." : "결과를 확인하고 내 것으로."}</p></div>
        </div>
        {state.account?.status === "signedIn" && <button type="button" className="studio-text-button" data-testid="open-instructor-mode" disabled={state.checking} onClick={() => guard(() => postToHost({ type: "openInstructorMode" }))}>강사 모드 열기</button>}
      </section>
      {/* REQ-STUDIO-CLASS-SHARED-COMPUTER — left, but the work folder is still open: only the same button again. */}
      {state.leaving ? <section className="studio-connect" aria-labelledby="connect-title" aria-busy={state.checking}>
        <h2 id="connect-title">작업 폴더가 아직 열려 있어요</h2>
        <p className="studio-card-description" role="status">저장하지 않은 파일이 있으면 먼저 저장해 주세요. 그다음 연결 해제를 다시 눌러 주세요. 작업은 지워지지 않아요.</p>
        <button className="studio-primary" disabled={state.checking} onClick={() => postToHost({ type: "disconnectCourse" })}>연결 해제</button>
      </section> : <section className="studio-connect" aria-labelledby="connect-title" aria-busy={state.checking}>
        <div className="studio-card-top"><span className="studio-step">시작하기</span><span className="studio-dot"/></div>
        <h2 id="connect-title">{accountEntry ? "내 계정으로 시작하기" : freeCard ? (state.account && !noSignIn ? "내 계정 또는 무료로 시작하기" : freeTitle) : showProfile && ended ? ended.title : showProfile ? (state.started ? copy.startedTitle : state.candidate ? "이 활동으로 시작할까요?" : "이어서 시작할까요?") : codeFirst ? "참여 코드로 시작하기" : entry === "trial" ? "내 삶에 AI 더하기" : entry === "classroom" ? (free ? "참여 코드로 시작하기" : "수업에 참여하기") : "어떻게 시작할까요?"}</h2>
        <p className="studio-card-description">{accountEntry ? accountDescription : freeCard ? (freeBlocked ? FREE_START_COPY.under14Body : freeEnded ? freeEndedBody(free?.refillsAt) : freeCalm ? "" : (state.account ? (allowActivation ? "받은 이용권이 있다면 Google로 로그인하세요." : accountDescription) : FREE_START_COPY.readyBody)) : showProfile && ended ? ended.description : showProfile ? (state.started ? copy.startedDescription : state.candidate ? (state.previousConnected ? "작업 폴더를 준비한 뒤 연결합니다. 시작 전에는 기존 활동이 유지됩니다." : "사용할 작업 폴더를 확인한 뒤 시작하세요.") : "연결된 활동을 확인한 뒤 이어서 시작하세요.") : codeFirst ? (state.offerUnreadable ? "지금 연결이 되지 않아요. 인터넷을 확인한 뒤 받은 참여 코드를 입력해 주세요." : "받은 참여 코드를 입력하세요.") : entry === "trial" ? "일상의 고민부터 만들고 싶은 것까지, AI와 함께 시작해보세요. 지금은 발급받은 체험 코드가 필요합니다." : entry === "classroom" ? (free ? "받은 참여 코드를 입력하세요." : "발급받은 참여 코드로 수업을 확인하세요.") : "혼자 AI를 체험하거나, 참여한 수업을 이어갈 수 있습니다."}</p>
        {accountEntry && state.account ? <><div data-personal-question-flow><AccountEntry account={state.account} checking={state.checking} allowActivation={allowActivation} aiConsent={state.aiConsent} post={postToHost} /></div><button className="studio-text-button" onClick={() => { setEntry(null); setEditing(false); }}>돌아가기</button></> : freeCard ? <>{state.account && !noSignIn && <AccountEntry account={state.account} checking={state.checking} allowActivation={allowActivation} aiConsent={state.aiConsent} post={postToHost} />}<FreeStartCard accountAvailable={!!state.account} free={free!} checking={state.checking} calm={freeCalm} error={freeError} onCode={state.codeEntry === false ? undefined : openCode} onBack={state.profile && !freeEntering ? () => setEditing(false) : undefined} /></>
        : state.profile && !editing ? <>
          <div className="studio-course"><span className="studio-verified">{activity}</span><h3>{state.profile.name}</h3><dl><div><dt>{copy.coachRowLabel}</dt><dd>{state.profile.coach}</dd></div>{state.profile.kind !== "trial" && state.profile.kind !== "personal" && <div><dt>회차</dt><dd>{state.profile.series}</dd></div>}{passLeft && <div><dt>남은 이용</dt><dd>{passLeft}</dd></div>}{ended ? <div><dt>{freeSeat ? "무료 사용" : "체험"}</dt><dd>{ended.row}</dd></div> : trialLeft && <div><dt>{state.candidate ? (freeSeat ? "무료 사용량" : "체험 한도") : (freeSeat ? "남은 무료 사용" : "남은 체험")}</dt><dd>{trialLeft}</dd></div>}<div><dt>작업 폴더</dt><dd>{state.profile.workspace}</dd></div></dl></div>
          {/* TUX-SP-13 — an ended trial has no "이어서 하기": peer choices only (SX-04). No pass is offered (2026-11-13). */}
          {ended ? (ended.reason === "exhausted" && !state.candidate) && <div className="studio-entry-options" role="group" aria-label={freeSeat ? "무료 사용 이후 고르기" : "체험 이후 고르기"}>
            {ended.reason === "exhausted" && !state.candidate && <button className="studio-choice" disabled={state.checking} onClick={() => guard(() => { setState(s => ({ ...s, checking: true, error: undefined })); postToHost({ type: "beginCourse" }); })}>{state.checking ? "활동 여는 중…" : "지난 대화 보기"} <span aria-hidden="true">→</span></button>}
          </div> : ghChoice ? <GithubChoice github={gh!} checking={state.checking} primary={primary} guard={guard} /> : <button className={primary} disabled={state.checking || ghBusy} onClick={() => guard(() => { setState(s => ({ ...s, checking: true, error: undefined })); postToHost({ type: state.automationsEnabled ? "openEmailAutomation" : "beginCourse" }); })}>{state.checking ? (gh?.working === "signin" ? "GitHub 로그인 기다리는 중…" : "활동 여는 중…") : state.automationsEnabled ? "메일 자동화 열기" : state.started ? copy.continueButton : state.candidate ? "이 활동 시작하기" : "이어서 하기"} <ChatIcon kind="external" size={16} /></button>}
          {!ended && gh?.status === "signin" && !gh.working && <button className="studio-text-button" disabled={state.checking} onClick={() => guard(() => postToHost({ type: "githubSignIn" }))}>다른 컴퓨터에서 올린 홈페이지 불러오기 (GitHub 로그인)</button>}
          {!ended && gh?.status === "unavailable" && <p className="studio-help">GitHub에 올린 홈페이지를 확인하지 못했어요. 새로 시작해도 돼요.</p>}
          {/* #751 U2 — a quiet line under the one Primary (SX-02/04): the same list, from the same host read, as the work screen. */}
          {!state.candidate && <InstructorInbox inbox={state.inbox ?? null} post={postToHost} quiet />}
          {state.candidate && !ghChoice && !ended && <button className="studio-text-button" disabled={state.checking || ghBusy} onClick={() => guard(() => postToHost({type:"chooseActivityFolder"}))}>다른 작업 폴더 선택</button>}
          <div className="studio-course-actions"><button className="studio-text-button" onClick={() => guard(() => { setEditing(true); setEntry(null); setToken(""); })} disabled={state.checking}>다른 활동 선택</button><button className="studio-text-button" onClick={() => { const type = state.candidate ? "cancelCandidate" : "disconnectCourse"; guard(() => postToHost({ type })); }} disabled={state.checking}>{state.candidate ? "선택 취소" : "연결 해제"}</button></div>
        </> : entry === null && !codeFirst ? <div className="studio-entry-options" role="group" aria-label="시작 방법 고르기">
          {state.account && <AccountEntry account={state.account} checking={state.checking} allowActivation={allowActivation} aiConsent={state.aiConsent} post={postToHost} />}
          {/* SX-04 — these two are **peer choices**. They both used to be Lime Primary,
              which puts two emphasized buttons on one screen. The requirement names this
              screen explicitly and writes "draw it as a list of options and do not draw
              both as Primary". The "코드 확인하기" that appears after choosing is the only
              Primary in this flow. */}
          {/* REQ-STUDIO-MAS-DISTRIBUTION — a Mac App Store build has no code entry: the account above is the way in. */}
          {state.codeEntry !== false && <><div className="studio-choice-group">
            <button className="studio-choice" disabled={state.checking} onClick={() => choose("trial")} aria-describedby={trialNote.code || trialNote.allowance ? "trial-entry-note" : undefined}>AI 체험하기 <span aria-hidden="true">→</span></button>
            {(trialNote.code || trialNote.allowance) && <p id="trial-entry-note" className="studio-choice-note">{trialNote.code && <span>{trialNote.code}</span>}{trialNote.allowance && <span>{trialNote.allowance}</span>}</p>}
          </div>
          <button className="studio-choice" disabled={state.checking} onClick={() => choose("classroom")}>수업에 참여하기 <span aria-hidden="true">→</span></button></>}
          {state.profile && <button className="studio-text-button" onClick={() => { dropJoin(); setEditing(false); }}>기존 활동으로 돌아가기</button>}
        </div> : state.codeEntry === false ? <div className="studio-entry-options">
          <p className="studio-help">{MAS_REFUSAL.code}</p>
          <button className="studio-text-button" type="button" onClick={() => { dropJoin(); setEntry(null); setToken(""); }}>시작 방법 다시 선택</button>
        </div> : <>{codeFirst && state.account && !noSignIn && <AccountEntry account={state.account} checking={state.checking} allowActivation={allowActivation} aiConsent={state.aiConsent} post={postToHost} />}<form onSubmit={connect}>
          {joinClass && <div className="studio-join-link" id="join-link-note">
            <p className="studio-join-class"><span>참여 링크로 연 수업</span><strong>{joinClass}</strong></p>
            <p className="studio-join-help">링크에는 참여 코드가 들어 있지 않아요. 선생님께 받은 코드를 직접 입력해 주세요.</p>
          </div>}
          <label htmlFor="course-code">{free || codeFirst ? FREE_START_COPY.codeLabel : entry === "trial" ? "체험 참여 코드" : "수업 참여 코드"}</label>
          {/* DES-SHELL-04 — type=password is what keeps the Korean IME out of the code: Chromium (Electron, the
              VS Code webview) gives password fields ASCII-only input on macOS and no IME on Windows and Linux.
              inputmode has no "latin" value and only steers on-screen keyboards; lang and autocapitalize do
              not switch a desktop IME. Paste is never blocked. If a composition is open anyway (an IME
              that ignores the field type), Enter belongs to it (CGP-DS-R-027) and never submits the code. */}
          <input ref={input} id="course-code" type="password" value={token} onChange={e => { setToken(e.target.value); if (codeFirst && entry === null) setEntry("classroom"); }} onKeyDown={e => { if (e.key === "Enter" && imeComposing(e)) e.preventDefault(); }} placeholder="받은 코드를 여기에 붙여넣으세요" autoComplete="off" spellCheck={false} disabled={state.checking} aria-invalid={fieldError || undefined} aria-describedby={joinClass ? "join-link-note code-help connection-error" : "code-help connection-error"}/>
          {fieldError && errorLine("studio-error studio-field-error")}
          <p id="code-help" className="studio-help">코드는 이 기기에 안전하게 저장됩니다.</p>
          <button className={primary} disabled={state.checking || !token.trim()} type="submit">{state.checking ? "코드 확인 중…" : "코드 확인하기"}<span aria-hidden="true">→</span></button>
          {state.profile && <button className="studio-text-button" type="button" onClick={() => { dropJoin(); setEditing(false); }}>기존 활동으로 돌아가기</button>}
          {joinClass && <button className="studio-text-button" type="button" disabled={state.checking} onClick={() => postToHost({ type: "joinLinkDismiss" })}>링크 닫기</button>}
          {!codeFirst && <button className="studio-text-button" type="button" disabled={state.checking} onClick={() => { dropJoin(); setEntry(null); setToken(""); }}>{free ? "돌아가기" : "시작 방법 다시 선택"}</button>}
        </form></>}
        {!!state.activities?.length && !state.candidate && <nav aria-label="저장된 활동" className="studio-saved-activities"><h3>저장된 활동</h3>{state.activities.map(a => { const label = `${activityLabel(a.kind, a.pass, undefined, !!a.free)} · ${a.name}`; return <button className="studio-text-button studio-saved-activity" key={a.ref} disabled={state.checking} title={a.workspace} aria-label={`${label}, ${a.workspace}`} onClick={() => guard(() => postToHost({type:"selectActivity",ref:a.ref}))}><span className="studio-saved-activity-name">{label}</span><small>{shortWorkspace(a.workspace)}</small></button>; })}</nav>}
        {state.legacyConnection && !state.profile && <p className="studio-help">이전 연결은 이 기기에 보관돼 있습니다. 사용할 서버의 참여 코드를 다시 입력해 주세요.</p>}
        {state.legacyHistory && <button className="studio-text-button" disabled={state.checking} onClick={() => guard(() => postToHost({ type: 'exportLegacyHistory' }))}>이전 기록 내보내기</button>}
        <div aria-live="polite" role="status" className="studio-status">{status}</div>
        {state.error && !fieldError && errorLine("studio-error")}
        <div className="studio-card-footer">{freeCard ? (allowActivation && !noSignIn ? "만든 파일과 대화는 이 컴퓨터에 남습니다. 받은 이용권은 Google 로그인 후 사용할 수 있어요." : FREE_START_COPY.footer) : free && entry === "classroom" && !showProfile ? FREE_START_COPY.codeFooter : showProfile && freeSeat ? (allowActivation ? "만든 파일과 대화는 이 컴퓨터에 남습니다. 받은 이용권은 Google 로그인 후 사용할 수 있어요." : FREE_START_COPY.footer) : entry === "trial" && !showProfile ? "체험 코드가 없다면 코드 발급 담당자에게 요청해 주세요. 수업 참여는 기존 코드를 사용합니다." : "참여 코드에 연결된 활동과 이용 조건이 적용됩니다."}</div>
      </section>}
    </div>
    <footer className="studio-bottom">{!signedIn && moreButtons}<button disabled={state.leaving} onClick={() => postToHost({ type: "openLocalFolder" })}>작업 폴더 열기 <ChatIcon kind="external" size={16} /></button><span>{state.workspace ? `현재 폴더 · ${state.workspace}` : "내 파일은 내 작업 폴더에 남습니다."}</span><span className="studio-build">만들기 · 검토하기 · 내 것으로</span></footer>
  </main>;
}

/**
 * TUX-SP-14/15/16 — the free start card. One question before first use (만 14세 이상인가요?), then one
 * Primary. No 체험/수업 choice: a code is a small secondary link. No pass is offered (2026-11-13). The host
 * owns the claim; this view sends intents only and never sees the install id or the issued token.
 */
function FreeStartCard({ accountAvailable, free, checking, calm, error, onCode, onBack }: { accountAvailable?: boolean; free: NonNullable<StartState["freeStart"]>; checking: boolean; calm: string | null; error: string | null; /** Absent in a Mac App Store build: no code entry. */ onCode?: () => void; onBack?: () => void }) {
  const busy = checking || !!free.claiming;
  const links = <div className="studio-free-links">
    {onCode && <button className="studio-text-button" disabled={busy} onClick={onCode}>{FREE_START_COPY.codeLink}</button>}
    {onBack && <button className="studio-text-button" disabled={busy} onClick={onBack}>기존 활동으로 돌아가기</button>}
  </div>;
  // A child in a class has a code and may go on: that way is the one main button here.
  if (free.age === "under14") return <div className="studio-free" role="group" aria-labelledby="connect-title">
    {onCode && <div className="studio-entry-options">
      <p id="under14-class" className="studio-question">{FREE_START_COPY.under14Class}</p>
      <button className="studio-primary" disabled={busy} onClick={onCode} aria-describedby="under14-class">{FREE_START_COPY.codeLink} <span aria-hidden="true">→</span></button>
      <p className="studio-help">{FREE_START_COPY.under14NoCode}</p>
    </div>}
    <button className="studio-text-button studio-free-guardian" onClick={() => postToHost({ type: "freeStartGuardian" })}>{FREE_START_COPY.guardianLink} <ChatIcon kind="external" size={16} /></button>
    <div className="studio-free-links">
      <button className="studio-text-button" disabled={busy} onClick={() => postToHost({ type: "freeStartAgeAgain" })}>{FREE_START_COPY.under14Again}</button>
      {onBack && <button className="studio-text-button" disabled={busy} onClick={onBack}>기존 활동으로 돌아가기</button>}
    </div>
  </div>;
  // An ended free seat: what can follow (SX-04). No pass is offered (2026-11-13).
  if (free.ended) return <div className="studio-free" role="group" aria-label="무료 사용 이후 고르기">
    <div className="studio-free-links">{onCode && <button className="studio-text-button" disabled={busy} onClick={onCode}>{FREE_START_COPY.codeLink}</button>}{onBack && <button className="studio-text-button" disabled={busy} onClick={onBack}>기존 활동으로 돌아가기</button>}</div>
  </div>;
  const tooOld = free.tooOld && !free.claiming;
  return <div className="studio-free" aria-busy={busy}>
    {free.allowance && !calm && <p className="studio-free-allowance">{free.allowance}</p>}
    {calm ? null : !free.age ? <div className="studio-entry-options" role="group" aria-labelledby="free-age-question">
      <p id="free-age-question" className="studio-question">{FREE_START_COPY.ageQuestion}</p>
      {/* SX-04 — one Primary; the other answer is a peer choice, not a second emphasized button. */}
      <button className={accountAvailable ? "studio-choice" : "studio-primary"} disabled={busy || tooOld} onClick={() => postToHost({ type: "freeStartAge", answer: "14+" })}>{FREE_START_COPY.ageYes} <span aria-hidden="true">→</span></button>
      <button className="studio-choice" disabled={busy} onClick={() => postToHost({ type: "freeStartAge", answer: "under14" })}>{FREE_START_COPY.ageNo} <span aria-hidden="true">→</span></button>
    </div> : !tooOld && <button className={accountAvailable ? "studio-choice" : "studio-primary"} disabled={busy} onClick={() => postToHost({ type: "freeStartClaim" })}>{free.claiming ? "준비하는 중…" : "로그인 없이 무료로 시작하기"} <span aria-hidden="true">→</span></button>}
    {free.pickFolder && !calm && !tooOld && <p className="studio-help">{FREE_START_COPY.pickFolder}</p>}
    {calm && <p className="studio-notice" role="status">{calm}</p>}
    {tooOld && <div className="studio-error" role="alert">{free.refusal?.code === "app_too_old" ? free.refusal.message : "이 Studio는 바로 시작하기를 지원하지 않는 버전입니다. 최신 Studio로 업데이트한 뒤 다시 열어 주세요."}<p><button className="studio-text-button" onClick={() => postToHost({ type: "freeStartUpdate" })}>{FREE_START_COPY.update}</button></p></div>}
    {error && !tooOld && <div className="studio-error" role="alert">{error}</div>}
    {links}
  </div>;
}

/**
 * REQ-STUDIO-START-UPDATE-NOTICE — the chat banner's update offer on the start page. The buttons run
 * the same host commands (install, 7-day dismissal); during a class it is a status line with no button.
 */
export function StartUpdateNotice({ update, primary = "studio-primary" }: { update: StartState["update"]; primary?: "studio-primary" | "studio-choice" }) {
  const notice = startUpdateNotice(update);
  if (!notice) return null;
  return <div className="studio-update" role="status" aria-label={START_UPDATE_COPY.title}>
    <ChatIcon kind="upload" size={16} />
    <p><strong>{START_UPDATE_COPY.title}</strong> <span className="studio-update-version">{notice.version}</span> {notice.held ? START_UPDATE_COPY.held : START_UPDATE_COPY.body}</p>
    {!notice.held && <div className="studio-update-actions">
      <button className={`${primary} studio-update-install`} onClick={() => postToHost({ type: "startUpdateInstall" })}>{START_UPDATE_COPY.install}</button>
      <button className="studio-text-button" onClick={() => postToHost({ type: "startUpdateDismiss", version: update!.version })}>{START_UPDATE_COPY.later}</button>
    </div>}
  </div>;
}

function pushedLabel(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : `${d.getMonth() + 1}월 ${d.getDate()}일에 올림`;
}

/**
 * The seat's GitHub already holds a class site: continue it (the one Primary) or start new (a
 * peer option, SX-04). Several sites → pick one; the most recently published is preselected.
 */
function GithubChoice({ github, checking, primary, guard }: { github: NonNullable<StartState["github"]>; checking: boolean; primary: "studio-primary" | "studio-choice"; /** Runs the action at once, or after 이동하기 when the question card holds an unsent answer. */ guard: (go: () => void) => void }) {
  const repos = github.repos ?? [];
  const names = repos.map((r) => r.name).join("\n");
  const [pick, setPick] = useState(repos[0]?.name ?? "");
  useEffect(() => { if (!repos.some((r) => r.name === pick)) setPick(repos[0]?.name ?? ""); }, [names]);
  const busy = checking || !!github.working;
  return <div className="studio-github" role="group" aria-labelledby="studio-github-title">
    <h3 id="studio-github-title">GitHub에 올린 홈페이지가 있어요</h3>
    {repos.length > 1
      ? <fieldset className="studio-repo-list" disabled={busy}>
          <legend>이어서 만들 홈페이지를 고르세요</legend>
          {repos.map((r) => <label key={r.name}><input type="radio" name="studio-github-repo" value={r.name} checked={pick === r.name} onChange={() => setPick(r.name)} /><span>{r.name}</span><small>{pushedLabel(r.pushedAt)}</small></label>)}
        </fieldset>
      : <p className="studio-repo-one"><span>{repos[0]?.name}</span><small>{pushedLabel(repos[0]?.pushedAt ?? "")}</small></p>}
    <button className={primary} disabled={busy || !pick} aria-busy={github.working === "download"} onClick={() => { const repo = pick; guard(() => postToHost({ type: "continueFromGithub", repo })); }}>{github.working === "download" ? "내려받는 중…" : "GitHub에서 이어하기"} <ChatIcon kind="external" size={16} /></button>
    <button className="studio-choice" disabled={busy} onClick={() => guard(() => postToHost({ type: "startNew" }))}>새로 하기 <span aria-hidden="true">→</span></button>
    <p className="studio-help">이어하기는 고른 홈페이지를 이 컴퓨터로 내려받아 이어서 만들어요. 새로 하기는 새 폴더{github.newFolder ? `(${github.newFolder})` : ""}에서 시작하고, 올릴 때 새 저장소를 만들어요.</p>
  </div>;
}

export function DisconnectedChat({ open, coachName }: { open: () => void; coachName?: string }) {
  const [lead1, lead2] = startPageCopy(coachName).disconnectedLead.split("\n");
  return <main className="studio-disconnected"><Brand/><h1>시작할 준비가 됐나요?</h1><p>{lead1}<br/>{lead2}</p><button className="studio-primary" onClick={open}>시작 화면 열기 <ChatIcon kind="external" size={16} /></button></main>;
}
