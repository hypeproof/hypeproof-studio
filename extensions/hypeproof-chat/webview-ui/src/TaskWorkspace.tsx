import { citationKindLabel } from './citationKind';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type CSSProperties } from 'react';
import type { ChatMessage, Citation, HostMessage } from '../../src/protocol';
import type { TaskWorkspaceView } from '../../src/taskWorkspaceContract';
import type { TaskSearchPart, TaskSearchResult } from '../../src/taskSearch';
import { taskCountLine, taskRunAccessibleName, type TaskRunState } from '../../src/taskRunState';
import { VOICE_LIVE_TASK_TEXT, voiceTaskAccessibleName, windowVoiceLiveTask } from '../../src/voiceLiveTask';
import { onHostMessage, postToHost } from './vscode';
import { CitationPreview, CitationPreviewContext, SourceIcon, citationAddress } from './CitationPreview';
import { HeadingSlotContext } from './headingSlot';
import { ChatIcon } from './ChatDetails';
import { IntentChip } from './StatusChip';
import { TASK_RUN_CHIPS } from './statusChipLogic';
export { useCitationPreview } from './CitationPreview';
import './taskWorkspace.css';
import { imeComposing } from './imeGuard';
import { ActivityTrashPanel } from './ActivityTrashPanel';
import { MyWorksDrawer } from './MyWorksDrawer';
import { actionable, COMPOSER_SELECTOR, returnFocus, returnFocusSoon, returnTarget, trapTab } from './dialogFocus';
import type { ArtifactProvenanceView } from '../../src/artifactProvenanceView';
import { KeyboardSplitter, SkipToInput } from './KeyboardNavigation';
import { loadPanelSizes, PANEL_LIMITS, savePanelSizes, type PanelName } from './panelSizes';
import { PanelBoundary } from './PanelBoundary';
import { filterTasksByTitle, markTitleMatches, railSearchFolded, TASK_SEARCH_MAX } from './taskTitleFilter';
import { offerUndo } from './UndoToast';
import { MaterialsPanel } from './MaterialsPanel';
import { TEMPORARY_TASK_COPY } from '../../src/temporaryTask';
import { MemoryUseList } from './MemoryUseChip';
import { MEMORY_USE_COPY } from '../../src/memoryUseView';
import { ActivityHomeContext, activityTitleText, HOME_VIEW_LABEL, HOME_VIEWS, loadHomeView, nextHomeView, saveHomeView, type HomeView } from './activityHome';
import { TaskAppearanceContext, TaskAppearanceDialog, TaskMark } from './TaskAppearance';
import { TaskMenu } from './TaskMenu';
import { TASK_MOVE_NONE_REASON, type TaskMoveView } from '../../src/taskMove';
import { MarkdownText } from './MarkdownText';
import { motionReduced } from './motion';

interface Props {
  view: TaskWorkspaceView;
  messages: ChatMessage[];
  busy: boolean;
  error: string | null;
  unsavedDraft?: boolean;
  unsavedHistory?: boolean;
  /** Run state of the execution owner, even while another task is being read. */
  runState?: TaskRunState | null;
  onDismissError: () => void;
  /** CGP-KNOW-R-015 — set only where the seat may attach work-folder files: 이 파일에 대해 묻기 per listed file. */
  onAskAboutFile?: (path: string) => void;
  /** CGP-KNOW-R-002 — set where the seat has the activity's 자료 list (R-003's gate, never the instructor): the rail offers 작업/자료. */
  materials?: boolean;
  /** CGP-KNOW-D-002 — the activity's name, drawn as the title above the 작업/자료 tabs (only where the tabs are). */
  activityTitle?: string;
  personalReflection?: boolean;
  personalMaking?: { scope: string; taskId: string };
  /** CGP-KNOW-R-009 — the host's move rule for this activity's tasks; absent → no task menu. */
  taskMove?: TaskMoveView;
  children: ReactNode;
}

export function TaskWorkspaceFrame(props: Omit<Props, 'view'> & { view?: TaskWorkspaceView }) {
  return <><SkipToInput />{props.view ? <TaskWorkspace {...props} view={props.view} /> : props.children}</>;
}

interface PreviewSelection { url: string; messageId?: string; scopeKey: string }
interface MemorySelection { messageId: string; count: number; scopeKey: string }
type ShelfTab = 'sources' | 'memory';
const SHELF_TABS: readonly ShelfTab[] = ['sources', 'memory'];
const nextShelfTab = (tab: ShelfTab, key: string): ShelfTab | null =>
  key === 'Home' ? 'sources' : key === 'End' ? 'memory' : key === 'ArrowLeft' || key === 'ArrowRight' ? (tab === 'sources' ? 'memory' : 'sources') : null;
interface SourceRequest {
  requestId: string;
  url: string;
  taskId: string;
  scopeKey: string;
  phase: 'opening' | 'opened' | 'returning' | 'failed';
  trigger: HTMLElement | null;
  error?: string;
  returnRequested?: boolean;
}
// Correlate host replies; this identifier does not grant any source authority.
function sourceRequestId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// Stable context values: a new object each render would re-render every consumer in the conversation.
const HOME_WITH_MATERIALS = { materialsHome: true }, HOME_WITHOUT_MATERIALS = { materialsHome: false };

/** CGP-CHAT-R-026 / D-026 — the matched text is bold (a <strong>), never colour alone; title-filtered rows use it too. */
function SearchParts({ parts }: { parts: readonly TaskSearchPart[] }) {
  return <>{parts.map((part, index) => part.match ? <strong key={index}>{part.text}</strong> : <span key={index}>{part.text}</span>)}</>;
}

const SEARCH_PAUSE_MS = 150;

interface PendingReveal { taskId: string; messageId?: string; from: string | null }

interface ReadingPosition {
  scroller: HTMLElement;
  anchor?: HTMLElement;
  offset: number;
  scrollTop: number;
  scrollLeft: number;
  scopeKey: string;
}

/** The host owns persistence; this surface never treats browser storage as a transcript. */
export function TaskWorkspace({ view, messages, busy, error, unsavedDraft = false, unsavedHistory = false, runState = null, onDismissError, onAskAboutFile, materials = false, activityTitle, personalReflection = false, personalMaking, taskMove, children }: Props) {
  // The App and its composer keep the execution scope mounted, including all late chunks.
  // A read-only snapshot changes only what is visible; a normal selection follows after settlement.
  const [reading, setReading] = useState<Extract<HostMessage, { type: 'taskReadOnly' }> | null>(null);
  const readTask = reading?.scope === view.scope && reading.ownerTaskId === view.activeTaskId ? reading.task : null;
  const displayedTaskId = readTask?.id ?? view.activeTaskId;
  const selectingReadTask = useRef<string | null>(null);
  const execution = useRef({ scope: view.scope, taskId: view.activeTaskId });
  execution.current = { scope: view.scope, taskId: view.activeTaskId };
  useEffect(() => onHostMessage(message => {
    if (message.type !== 'taskReadOnly' || message.scope !== execution.current.scope || message.ownerTaskId !== execution.current.taskId) return;
    selectingReadTask.current = null;
    setReading(message);
    setSourcesOpen(false); setWorksOpen(false); setRenaming(false);
  }), []);
  useEffect(() => {
    if (reading && (reading.scope !== view.scope || reading.ownerTaskId !== view.activeTaskId)) setReading(null);
  }, [reading, view.scope, view.activeTaskId]);
  useEffect(() => {
    if (!readTask) { selectingReadTask.current = null; return; }
    // A's unread failure notice stays until dismissed; the switch to B follows the dismissal.
    if (busy || runState === 'preparing' || error || selectingReadTask.current === readTask.id) return;
    selectingReadTask.current = readTask.id;
    postToHost({ type: 'taskSelect', id: readTask.id });
  }, [busy, runState, readTask, error]);
  // REQ-STUDIO-TASK-RAIL-SEARCH: `text` is what the field shows, `applied` the committed query the list
  // filters by. An open IME composition (a half-built Hangul syllable) never filters; the commit does.
  // Both belong to one activity: a different scope starts with an empty search.
  const [search, setSearch] = useState({ scope: view.scope, text: '', applied: '' });
  const railSearch = search.scope === view.scope ? search : { scope: view.scope, text: '', applied: '' };
  // CGP-KNOW-D-001: below 360px the empty field is a search icon; pressing it opens and focuses the field,
  // which folds again once it is empty and loses focus. Escape keeps closing the narrow rail (no second
  // meaning for the key). Opened belongs to the activity, like the query.
  const [searchOpenScope, setSearchOpenScope] = useState<string | null>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const focusSearch = useRef(false);
  // CGP-KNOW-R-002: the activity home's view, remembered per seat. Switching posts nothing and leaves the
  // conversation (and so the composer draft) mounted. A seat without the 자료 list always shows 작업.
  const [homeChoice, setHomeChoice] = useState(() => ({ scope: view.scope, value: loadHomeView(view.scope) }));
  const homeView: HomeView = !materials ? 'tasks' : homeChoice.scope === view.scope ? homeChoice.value : loadHomeView(view.scope);
  const homeTabs = useRef<HTMLDivElement>(null);
  const homeTitle = activityTitleText(activityTitle);
  const chooseHome = (next: HomeView, focus = false) => {
    setHomeChoice({ scope: view.scope, value: next });
    saveHomeView(view.scope, next);
    if (focus) homeTabs.current?.querySelector<HTMLElement>(`#tw-home-tab-${next}`)?.focus();
  };
  // CGP-CHAT-R-026 — on top of the local title filter, a committed query also asks the host to search
  // message text in the task files on this device. `results` null = the host could not read the task file.
  const [hostSearch, setHostSearch] = useState<{ scope: string; results: TaskSearchResult[] | null } | null>(null);
  const searchRequest = useRef<{ requestId: string; scope: string } | null>(null);
  const pendingReveal = useRef<PendingReveal | null>(null);
  const [revealTick, setRevealTick] = useState(0);
  // CGP-KNOW-R-009 — at most one task menu is open; a move is bound to its request id.
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [moveStatus, setMoveStatus] = useState('');
  const moveRequest = useRef<string | null>(null);
  const deleteRequest = useRef<string | null>(null);
  // CGP-SHELL-R-012: a size is the user's own choice, remembered per seat; until then the design-token width applies.
  const workspaceEl = useRef<HTMLDivElement>(null);
  const [panelSizes, setPanelSizes] = useState(() => ({ scope: view.scope, sizes: loadPanelSizes(view.scope) }));
  const [tokenWidths, setTokenWidths] = useState<Partial<Record<PanelName, number>>>({});
  const sizes = panelSizes.scope === view.scope ? panelSizes.sizes : loadPanelSizes(view.scope);
  const resizePanel = (panel: PanelName, value: number) => {
    const next = { ...sizes, [panel]: value };
    setPanelSizes({ scope: view.scope, sizes: next });
    savePanelSizes(view.scope, next);
  };
  const [railOpen, setRailOpen] = useState(false);
  // From 900px up the list is open and the user may fold it; under 900px it starts folded and railOpen opens it.
  const [railCollapsed, setRailCollapsed] = useState(false);
  const voiceLiveTaskId = useSyncExternalStore(windowVoiceLiveTask.subscribe, windowVoiceLiveTask.get, windowVoiceLiveTask.get);
  // CGP-KNOW-D-011 — the 내 작품 drawer, opened from the rail; a task or activity change closes it.
  const [worksOpen, setWorksOpen] = useState(false);
  const worksButton = useRef<HTMLButtonElement>(null);
  // CGP-CHAT-R-025 — 보관함 is a separate view of the task list, inside the same rail.
  const [archiveOpen, setArchiveOpen] = useState(false);
  const archiveToggle = useRef<HTMLButtonElement>(null);
  const archiveHeading = useRef<HTMLHeadingElement>(null);
  const archiveFocus = useRef<'heading' | 'toggle' | null>(null);
  /** The task 다시 열기 asked for; focus follows it only if that task really opened. */
  const reopenPending = useRef<string | null>(null);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  // REQ-STUDIO-ARTIFACT-PROVENANCE — undefined until the host answers for this scope.
  const [artifacts, setArtifacts] = useState<ArtifactProvenanceView | null | undefined>(undefined);
  const [preview, setPreview] = useState<PreviewSelection | null>(null);
  // CGP-KNOW-D-026 — the answer whose "기억 사용 N" opened the shelf, and the shelf's tab (출처 / 기억).
  const [memoryShelf, setMemoryShelf] = useState<MemorySelection | null>(null);
  const [shelfTab, setShelfTab] = useState<ShelfTab>('sources');
  const [headingSlot, setHeadingSlot] = useState<HTMLDivElement | null>(null);
  const [sourceRequest, setSourceRequest] = useState<SourceRequest | null>(null);
  const [renaming, setRenaming] = useState(false);
  // The host renames only its active task. Wait for selection to be acknowledged before
  // opening the editor, so a row menu can never rename the previously active task.
  const renameSelection = useRef<{ scope: string; taskId: string } | null>(null);
  // CGP-KNOW-R-008 — the scope the appearance picker was opened in; a task switch closes it.
  const [appearanceScope, setAppearanceScope] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [renamePending, setRenamePending] = useState<string | null>(null);
  const [renameError, setRenameError] = useState<string | null>(null);
  const renameRequest = useRef<{ id: string; scopeKey: string; taskId: string | null; title: string } | null>(null);
  const renameConfigFocus = useRef<{ scopeKey: string; origin: HTMLElement } | null>(null);
  const renameForm = useRef<HTMLFormElement>(null);
  const renameButton = useRef<HTMLButtonElement>(null);
  const titleInput = useRef<HTMLInputElement>(null);
  const currentTitle = useRef<string | undefined>(undefined);
  const main = useRef<HTMLElement>(null);
  const conversation = useRef<HTMLDivElement>(null);
  const readView = useRef<HTMLDivElement>(null);
  const rail = useRef<HTMLElement>(null);
  const sourcePanel = useRef<HTMLElement>(null);
  const sourceToggle = useRef<HTMLButtonElement>(null);
  const railToggle = useRef<HTMLButtonElement>(null);
  const sourceTrigger = useRef<HTMLElement | null>(null);
  const requestRef = useRef<SourceRequest | null>(null);
  const requestTimer = useRef<ReturnType<typeof setTimeout>>();
  const readingPosition = useRef<ReadingPosition | null>(null);
  const pendingFocus = useRef<HTMLElement | 'source-title' | null>(null);
  const closingFocus = useRef<Element | null>(null);
  const [viewport, setViewport] = useState(() => window.innerWidth);
  const compactHeader = viewport < 900;
  const railShown = compactHeader ? railOpen : !railCollapsed;
  const sourceDialog = sourcesOpen && viewport <= 1050;
  const railDialog = railOpen && viewport <= 700;
  const searchFolded = railSearchFolded(viewport, searchOpenScope === view.scope, railSearch.text);
  // Closing the narrow rail hides the field without a blur event; an empty one is folded again next time.
  useEffect(() => { if (!railOpen) setSearchOpenScope(null); }, [railOpen]);
  useEffect(() => { if (!searchFolded && focusSearch.current) { focusSearch.current = false; searchInput.current?.focus(); } }, [searchFolded]);
  const scopeKey = JSON.stringify([view.scope, view.activeTaskId]);
  const active = view.tasks.find(task => task.id === displayedTaskId);
  currentTitle.current = active?.title;
  const sources = useMemo(() => {
    const byUrl = new Map<string, Citation>();
    for (const message of messages) for (const source of message.citations ?? []) {
      if (citationAddress(source.url)) { byUrl.delete(source.url); byUrl.set(source.url, source); }
    }
    return [...byUrl.values()].reverse();
  }, [messages]);
  const current = useRef({ scopeKey, taskId: view.activeTaskId, sources });
  current.current = { scopeKey, taskId: view.activeTaskId, sources };
  const previewSourceValue = preview?.scopeKey === scopeKey
    ? (preview.messageId ? messages.find(message => message.id === preview.messageId)?.citations : sources)?.find(source => source.url === preview.url && citationAddress(source.url))
    : undefined;
  const pinnedSource = view.sourceSelection?.pinned ? sources.find(source => source.url === view.sourceSelection?.url) : undefined;
  const selected = previewSourceValue || pinnedSource || sources[0];
  const pinned = !!selected && pinnedSource?.url === selected.url;
  // The 기억 tab exists only for an answer of this task that is still on screen.
  const memoryAnswer = memoryShelf?.scopeKey === scopeKey && messages.some(message => message.id === memoryShelf.messageId) ? memoryShelf : null;
  const tab: ShelfTab = memoryAnswer ? shelfTab : 'sources';
  const request = sourceRequest?.scopeKey === scopeKey ? sourceRequest : null;
  const selectedRequest = request?.url === selected?.url ? request : null;
  const sourceDisplay = useRef({ open: sourcesOpen, url: selected?.url });
  sourceDisplay.current = { open: sourcesOpen, url: selected?.url };
  const blocked = busy || runState === 'preparing' || !!readTask || !!view.error;
  const visibleTasks = useMemo(() => filterTasksByTitle(view.tasks, railSearch.applied), [view.tasks, railSearch.applied]);
  const searching = railSearch.applied.trim() !== '';
  const archivedTasks = view.archived ?? [];
  const visibleArchived = useMemo(() => filterTasksByTitle(archivedTasks, railSearch.applied), [archivedTasks, railSearch.applied]);
  // CGP-CHAT-R-025 — say where the task went when 보관하기 replaced it with another one. Bound to the
  // scope it was archived from and cleared by the next task change.
  const [archiveNote, setArchiveNote] = useState<{ title: string; scopeKey: string } | null>(null);
  const lastOpen = useRef({ scope: view.scope, taskId: view.activeTaskId });
  useEffect(() => {
    const before = lastOpen.current;
    lastOpen.current = { scope: view.scope, taskId: view.activeTaskId };
    if (before.scope !== view.scope || before.taskId === view.activeTaskId) return;
    const moved = before.taskId ? view.archived?.find(task => task.id === before.taskId) : undefined;
    setArchiveNote(moved ? { title: moved.title, scopeKey } : null);
  }, [view, scopeKey]);
  const openArchive = (open: boolean) => {
    archiveFocus.current = open ? 'heading' : 'toggle';
    setArchiveOpen(open);
  };
  useLayoutEffect(() => {
    const target = archiveFocus.current === 'heading' ? archiveHeading.current : archiveFocus.current === 'toggle' ? archiveToggle.current : null;
    archiveFocus.current = null;
    target?.focus({ preventScroll: true });
  }, [archiveOpen]);
  useLayoutEffect(() => {
    if (!reopenPending.current || reopenPending.current !== view.activeTaskId || archiveOpen) return;
    reopenPending.current = null;
    // REQ-STUDIO-FOCUS-RESTORE: the reopened task's row, else the composer, never <body>.
    returnFocus(() => rail.current?.querySelector<HTMLElement>('.tw-task[aria-current="page"]') ?? null);
  }, [view.activeTaskId, archiveOpen]);
  // The last answer stays on screen while a newer query or a saved turn is asked again, so the list does not blink.
  const answered = searching && hostSearch?.scope === view.scope ? hostSearch : null;
  // Owner reconciliation (KNOW-R-001 x CHAT-R-026): a task already listed by title is never listed again,
  // and a host answer that matched only the name adds nothing to the title list.
  const messageResults = useMemo(() => {
    if (!answered?.results) return [];
    const byTitle = new Set(visibleTasks.map(task => task.id));
    return answered.results.filter(result => result.messageId && !byTitle.has(result.taskId));
  }, [answered, visibleTasks]);
  const date = useMemo(() => new Intl.DateTimeFormat('ko', { month: 'short', day: 'numeric' }), []);

  const updateRequest = useCallback((next: SourceRequest | null) => {
    requestRef.current = next;
    setSourceRequest(next);
  }, []);
  const clearRequestTimer = useCallback(() => {
    if (requestTimer.current) clearTimeout(requestTimer.current);
    requestTimer.current = undefined;
  }, []);
  const rememberReadingPosition = useCallback((preferred?: HTMLElement | null) => {
    const scroller = main.current?.querySelector<HTMLElement>('.hps-messages');
    if (!scroller) return;
    const bounds = scroller.getBoundingClientRect(), top = bounds.top;
    const preferredBounds = preferred?.getBoundingClientRect();
    const anchor = preferred && scroller.contains(preferred) && preferredBounds && preferredBounds.bottom > top && preferredBounds.top < bounds.bottom
      ? preferred : [...scroller.querySelectorAll<HTMLElement>('.hps-msg')].find(element => element.getBoundingClientRect().bottom > top);
    readingPosition.current = { scroller, anchor, offset: anchor ? anchor.getBoundingClientRect().top - top : 0, scrollTop: scroller.scrollTop, scrollLeft: scroller.scrollLeft, scopeKey: current.current.scopeKey };
  }, []);
  const closeSources = useCallback((returnTo?: HTMLElement | null, restoreFocus = true) => {
    rememberReadingPosition(returnTo ?? sourceTrigger.current);
    pendingFocus.current = restoreFocus ? returnTo ?? sourceTrigger.current ?? sourceToggle.current : null;
    closingFocus.current = restoreFocus ? document.activeElement : null;
    setSourcesOpen(false);
    setPreview(null);
  }, [rememberReadingPosition]);
  const previewSource = useCallback((citation: Citation, trigger: HTMLElement, messageId?: string) => {
    const known = (messageId ? messages.find(message => message.id === messageId)?.citations : sources)?.some(source => source.url === citation.url && citationAddress(source.url));
    if (!known || view.error || !view.activeTaskId) return;
    rememberReadingPosition(trigger);
    sourceTrigger.current = trigger;
    pendingFocus.current = 'source-title';
    closingFocus.current = null;
    setPreview({ url: citation.url, messageId, scopeKey });
    setShelfTab('sources');
    setRailOpen(false);
    setSourcesOpen(true);
  }, [messages, sources, view.error, view.activeTaskId, scopeKey, rememberReadingPosition]);
  // CGP-KNOW-D-026 — the same opening as a citation: focus goes to the tab's heading and closing returns to the chip.
  const previewMemory = useCallback((messageId: string, count: number, trigger: HTMLElement) => {
    if (!messages.some(message => message.id === messageId) || view.error || !view.activeTaskId) return;
    rememberReadingPosition(trigger);
    sourceTrigger.current = trigger;
    pendingFocus.current = 'source-title';
    closingFocus.current = null;
    setPreview(null);
    setMemoryShelf({ messageId, count, scopeKey });
    setShelfTab('memory');
    setRailOpen(false);
    setSourcesOpen(true);
  }, [messages, view.error, view.activeTaskId, scopeKey, rememberReadingPosition]);
  const chooseShelfTab = (next: ShelfTab, focus = false) => {
    setShelfTab(next);
    if (focus) sourcePanel.current?.querySelector<HTMLElement>(`#tw-shelf-tab-${next}`)?.focus({ preventScroll: true });
  };
  const awaitSourceResult = useCallback((requestId: string) => {
    clearRequestTimer();
    requestTimer.current = setTimeout(() => {
      const waiting = requestRef.current;
      if (!waiting || waiting.requestId !== requestId || waiting.scopeKey !== current.current.scopeKey) return;
      updateRequest({ ...waiting, phase: waiting.phase === 'returning' ? 'opened' : 'failed', error: '처리 결과를 확인하지 못했습니다. 다시 시도해 주세요.' });
    }, 15000);
  }, [clearRequestTimer, updateRequest]);
  const openSource = useCallback((url: string) => {
    const workspace = current.current;
    if (!workspace.taskId || view.error || !workspace.sources.some(source => source.url === url) || !citationAddress(url)) return;
    const waiting = requestRef.current;
    if (waiting && ['opening', 'returning'].includes(waiting.phase)) return;
    const next: SourceRequest = { requestId: sourceRequestId(), url, taskId: workspace.taskId, scopeKey: workspace.scopeKey, phase: 'opening', trigger: sourceTrigger.current ?? sourceToggle.current };
    updateRequest(next);
    awaitSourceResult(next.requestId);
    postToHost({ type: 'taskOpenSource', url, requestId: next.requestId, taskId: next.taskId });
  }, [view.error, updateRequest, awaitSourceResult]);
  const returnFromSource = () => {
    const opened = requestRef.current;
    if (!opened || opened.phase !== 'opened' || opened.scopeKey !== scopeKey || opened.url !== selected?.url) return;
    updateRequest({ ...opened, phase: 'returning', returnRequested: true, error: undefined });
    awaitSourceResult(opened.requestId);
    postToHost({ type: 'taskReturnFromSource', requestId: opened.requestId, url: opened.url, taskId: opened.taskId });
  };

  useEffect(() => onHostMessage(message => {
    if (message.type !== 'sourceOpenResult' && message.type !== 'sourceReturn') return;
    const pending = requestRef.current, workspace = current.current;
    if (!pending || pending.scopeKey !== workspace.scopeKey || pending.taskId !== workspace.taskId || message.taskId !== pending.taskId || message.requestId !== pending.requestId || message.url !== pending.url || !workspace.sources.some(source => source.url === pending.url)) return;
    if (message.type === 'sourceOpenResult') {
      if (typeof message.opened !== 'boolean' || pending.returnRequested && message.opened) return;
      clearRequestTimer();
      // A failed return does not undo the acknowledged browser tab or its retry binding.
      const returning = !!pending.returnRequested;
      const fallback = returning ? '대화로 돌아가지 못했습니다. 다시 시도해 주세요.' : '브라우저에서 출처를 열지 못했습니다. 다시 시도해 주세요.';
      updateRequest({ ...pending, phase: message.opened || returning ? 'opened' : 'failed', error: message.opened ? undefined : typeof message.error === 'string' && message.error.trim() ? message.error.slice(0, 500) : fallback });
    } else if (pending.returnRequested && (pending.phase === 'returning' || pending.phase === 'opened')) {
      clearRequestTimer();
      updateRequest(null);
      // A late acknowledgment must not take focus back from another source or the composer.
      if (sourceDisplay.current.open && sourceDisplay.current.url === pending.url && sourceTrigger.current === pending.trigger) {
        // Native editor reveal can temporarily clear window focus while retaining this request.
        const ownsFocus = document.activeElement === document.body || !!sourcePanel.current?.contains(document.activeElement);
        closeSources(pending.trigger, ownsFocus);
      }
    }
  }), [clearRequestTimer, updateRequest, closeSources]);
  useLayoutEffect(() => {
    // layout-loop-ok: resets panel state when the task scope changes; it measures nothing.
    clearRequestTimer();
    updateRequest(null);
    sourceTrigger.current = null;
    pendingFocus.current = null;
    closingFocus.current = null;
    readingPosition.current = null;
    setPreview(null);
    setMemoryShelf(null);
    setShelfTab('sources');
    setSourcesOpen(false);
    const selecting = renameSelection.current;
    renameSelection.current = null;
    const renameSelected = selecting?.scope === view.scope && selecting.taskId === view.activeTaskId ? active : undefined;
    setRenaming(!!renameSelected);
    if (renameSelected) setTitle(renameSelected.title);
    renameRequest.current = null;
    setRenamePending(null);
    setRenameError(null);
    setRailOpen(false);
    setWorksOpen(false);
    setArchiveOpen(false);
    setAppearanceScope(null);
    setMenuFor(null);
  }, [scopeKey, clearRequestTimer, updateRequest]);
  useEffect(() => clearRequestTimer, [clearRequestTimer]);
  useEffect(() => onHostMessage(message => { if (message.type === 'artifactProvenance') setArtifacts(message.view); }), []);
  // A newer query, task change or saved turn asks again; only the latest request's answer is shown.
  useEffect(() => {
    // Only the committed query asks (an open IME composition never changes `applied`), and a blank one never does.
    const query = railSearch.applied;
    if (!query.trim()) { searchRequest.current = null; setHostSearch(null); return; }
    const request = { requestId: sourceRequestId(), scope: view.scope };
    searchRequest.current = request;
    // Typing asks once it pauses; the host scans every task, and it also runs the live turn.
    const timer = setTimeout(() => postToHost({ type: 'taskSearch', query, requestId: request.requestId }), SEARCH_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [railSearch.applied, view.scope, view.revision]);
  useEffect(() => onHostMessage(message => {
    if (message.type !== 'taskSearchResult') return;
    const waiting = searchRequest.current;
    if (!waiting || message.requestId !== waiting.requestId || message.scope !== waiting.scope || (message.results !== null && !Array.isArray(message.results))) return;
    setHostSearch({ scope: waiting.scope, results: message.results });
  }), []);
  // A refused or failed switch leaves the learner where they were: drop the jump so a later, unrelated
  // opening of that task does not scroll.
  useEffect(() => onHostMessage(message => {
    if (message.type === 'taskWorkspaceError' && message.error) {
      pendingReveal.current = null;
      renameSelection.current = null;
    }
  }), []);
  // CGP-CHAT-R-026 — opening a result scrolls the transcript to the matched message once it is on screen.
  useLayoutEffect(() => {
    const pending = pendingReveal.current;
    if (!pending) return;
    if (view.activeTaskId !== pending.taskId) {
      // The switch failed or another task was chosen: never jump later in an unrelated view.
      if (view.activeTaskId !== pending.from) pendingReveal.current = null;
      return;
    }
    if (!pending.messageId) { pendingReveal.current = null; return; }
    if (!messages.some(message => message.id === pending.messageId)) return;
    pendingReveal.current = null;
    const row = conversation.current?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(pending.messageId)}"]`);
    const scroller = row?.closest<HTMLElement>('.hps-messages');
    if (!row || !scroller) return;
    scroller.scrollTop += row.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    // Tell the transcript the reader moved now, so following the latest message cannot pull it back.
    scroller.dispatchEvent(new Event('scroll'));
  }, [messages, view.activeTaskId, revealTick]);
  useEffect(() => { setArtifacts(undefined); }, [scopeKey]);
  // Each opening asks again: the host rescans the folder when no turn runs.
  useEffect(() => { if (sourcesOpen) postToHost({ type: 'artifactProvenanceRequest' }); }, [sourcesOpen, scopeKey]);
  useEffect(() => { if (worksOpen) postToHost({ type: 'artifactProvenanceRequest' }); }, [worksOpen, scopeKey]);
  useEffect(() => {
    if (preview && !previewSourceValue) setPreview(null);
    if (request && !sources.some(source => source.url === request.url)) { clearRequestTimer(); updateRequest(null); }
  }, [preview, previewSourceValue, request, sources, clearRequestTimer, updateRequest]);
  useLayoutEffect(() => {
    const reading = readingPosition.current;
    readingPosition.current = null;
    if (reading?.scopeKey === scopeKey && reading.scroller.isConnected) {
      if (reading.anchor?.isConnected) reading.scroller.scrollTop += reading.anchor.getBoundingClientRect().top - reading.scroller.getBoundingClientRect().top - reading.offset;
      else reading.scroller.scrollTop = reading.scrollTop;
      reading.scroller.scrollLeft = reading.scrollLeft;
    }
    const focus = pendingFocus.current, origin = closingFocus.current;
    pendingFocus.current = null;
    closingFocus.current = null;
    // REQ-STUDIO-FOCUS-RESTORE: closing returns to the opener (a citation or 자료); an opener that
    // is gone falls back to 자료, then the composer.
    const target = focus === 'source-title' ? (sourcePanel.current?.querySelector<HTMLElement>('#task-source-title') ?? sourcePanel.current?.querySelector<HTMLElement>('.tw-source-close')) : focus ? returnTarget(focus, sourceToggle.current) : null;
    const focusOrigin = origin ?? document.activeElement;
    if (target?.isConnected) requestAnimationFrame(() => {
      // Both opening and closing yield to a newer editing target while the frame waits.
      // Hiding a focused panel may legitimately move focus to BODY.
      const unchangedFocus = document.activeElement === focusOrigin || document.activeElement === document.body;
      if (target.isConnected && current.current.scopeKey === scopeKey && sourceDisplay.current.open === sourcesOpen && unchangedFocus) target.focus({ preventScroll: true });
    });
  }, [sourcesOpen, preview, memoryShelf, scopeKey, sourceRequest?.requestId]);
  useLayoutEffect(() => {
    // layout-loop-ok: reads two CSS tokens once on mount (no dependencies), so it cannot re-run on its own result.
    const style = workspaceEl.current ? getComputedStyle(workspaceEl.current) : null;
    const read = (name: string, panel: PanelName) => { const px = parseFloat(style?.getPropertyValue(name) ?? ''); return Number.isFinite(px) ? px : PANEL_LIMITS[panel].min; };
    setTokenWidths({ rail: read('--tw-rail-default', 'rail'), sources: read('--tw-source-default', 'sources') });
  }, []);
  useLayoutEffect(() => {
    const held = renameConfigFocus.current;
    renameConfigFocus.current = null;
    // A selection's workspace state can open rename before its config arrives. That
    // config remounts the composer, whose autofocus must not take over this editor.
    // Restore in the same commit, only when rename owned focus before the update.
    if (!held || held.scopeKey !== scopeKey || !renaming || !renameForm.current?.contains(held.origin)) return;
    if (document.activeElement === document.body || document.activeElement?.matches(COMPOSER_SELECTOR)) {
      returnFocus(held.origin, () => titleInput.current);
    }
  });
  useEffect(() => { if (renaming) titleInput.current?.focus({ preventScroll: true }); }, [renaming]);
  useEffect(() => {
    let previousWidth = window.innerWidth;
    const resize = () => {
      const width = window.innerWidth;
      const crossing = previousWidth >= 900 && width < 900;
      const focused = document.activeElement;
      // Narrowing across 900px folds the list by itself; focus inside it moves to the toggle that reopens it.
      if (crossing) setRailOpen(false);
      if ((crossing && (rail.current?.contains(focused) || focused === rail.current || focused?.classList.contains('tw-splitter-rail'))) ||
          (width <= 700 && focused?.classList.contains('tw-splitter-rail'))) railToggle.current?.focus();
      previousWidth = width;
      setViewport(width);
    };
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  // Release inert before the queued focus restoration runs on the next animation frame.
  useLayoutEffect(() => {
    // layout-loop-ok: setRailOpen runs only from an Escape key handler, never from a measurement.
    const dialog = sourceDialog ? sourcePanel.current : railDialog ? rail.current : null;
    if (!dialog) return;
    const restore = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const mainWasInert = main.current?.inert ?? false;
    const railWasInert = rail.current?.inert ?? false;
    if (main.current) main.current.inert = true;
    if (rail.current && sourceDialog) rail.current.inert = true;
    (actionable(dialog)[0] ?? dialog).focus({ preventScroll: true });
    const key = (event: KeyboardEvent) => {
      // CGP-DS-R-027: a native listener sees composer keys too; composition keys belong to the IME.
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (sourceDialog) closeSources(); else setRailOpen(false);
      } else trapTab(event, dialog);
    };
    // The phone-width task list has no backdrop: a press outside it (on the inert page) closes it.
    const outside = (event: PointerEvent) => { if (!sourceDialog && event.target instanceof Node && !dialog.contains(event.target)) setRailOpen(false); };
    dialog.addEventListener('keydown', key);
    document.addEventListener('pointerdown', outside);
    return () => {
      dialog.removeEventListener('keydown', key);
      document.removeEventListener('pointerdown', outside);
      if (main.current) main.current.inert = mainWasInert;
      if (rail.current) rail.current.inert = railWasInert;
      if (!sourceDialog) returnFocusSoon(dialog, restore, railToggle.current);
    };
  }, [sourceDialog, railDialog, closeSources]);
  const restoreRenameFocus = (target: () => HTMLElement | null) => {
    const origin = document.activeElement;
    if (!origin || !renameForm.current?.contains(origin)) return;
    const owner = current.current.scopeKey;
    requestAnimationFrame(() => {
      // A delayed result must not interrupt typing or a later task/panel choice.
      if (current.current.scopeKey !== owner || (document.activeElement !== origin && document.activeElement !== document.body)) return;
      // REQ-STUDIO-FOCUS-RESTORE: the title, else the composer, never <body>.
      returnFocus(target);
    });
  };
  const finishRename = () => {
    renameSelection.current = null;
    restoreRenameFocus(() => renameButton.current);
    renameRequest.current = null;
    setRenamePending(null);
    setRenameError(null);
    setRenaming(false);
  };
  const beginRename = (taskId: string) => {
    const task = view.tasks.find(item => item.id === taskId);
    if (blocked || !task) return;
    finishRename();
    setRailOpen(false);
    if (taskId === view.activeTaskId) {
      setTitle(task.title);
      setRenaming(true);
    } else {
      renameSelection.current = { scope: view.scope, taskId };
      postToHost({ type: 'taskSelect', id: taskId });
    }
  };
  useEffect(() => onHostMessage(message => {
    if (message.type !== 'taskMoveResult' || message.requestId !== moveRequest.current) return;
    moveRequest.current = null;
    setMoveStatus(message.moved && message.title && message.destination ? `‘${message.title}’ 작업을 ‘${message.destination}’ 활동으로 옮겼어요. 그 활동을 열면 이어서 할 수 있어요.` : '');
    // The moved row is gone (or, on failure, focus would otherwise stay on <body>): land on the open task.
    const target = rail.current?.querySelector<HTMLElement>('.tw-task[aria-current="page"]') ?? rail.current;
    requestAnimationFrame(() => { if (!document.activeElement || document.activeElement === document.body) target?.focus({ preventScroll: true }); });
  }), []);
  useEffect(() => onHostMessage(message => {
    if (message.type !== 'taskDeleteResult' || message.requestId !== deleteRequest.current) return;
    deleteRequest.current = null;
    // A failed delete leaves the session listed (the host's error banner says why); the learner can retry.
    setMoveStatus(message.deleted ? '작업을 삭제했어요.' : '');
    const target = rail.current?.querySelector<HTMLElement>('.tw-task[aria-current="page"]') ?? rail.current;
    requestAnimationFrame(() => { if (!document.activeElement || document.activeElement === document.body) target?.focus({ preventScroll: true }); });
  }), []);
  useEffect(() => { if (blocked) setMenuFor(null); }, [blocked]);
  // One request at a time: pressing 삭제 again before the host answers sends nothing more.
  const deleteTask = (taskId: string) => {
    if (blocked || deleteRequest.current) return;
    const requestId = sourceRequestId();
    deleteRequest.current = requestId;
    setMoveStatus('');
    postToHost({ type: 'taskDelete', id: taskId, requestId });
    // A lost reply must not block later deletes; the host answers well within this.
    setTimeout(() => { if (deleteRequest.current === requestId) deleteRequest.current = null; }, 20000);
  };
  const moveTask = (taskId: string, destination: string) => {
    if (blocked || moveRequest.current) return;
    const requestId = sourceRequestId();
    moveRequest.current = requestId;
    setMoveStatus('');
    postToHost({ type: 'taskMove', id: taskId, destination, requestId });
    // A lost reply must not block later moves; the host answers well within this.
    setTimeout(() => { if (moveRequest.current === requestId) moveRequest.current = null; }, 20000);
  };
  useEffect(() => onHostMessage(message => {
    if (message.type === 'config') {
      const next = message.config.taskWorkspace;
      const origin = document.activeElement;
      if (JSON.stringify([next?.scope, next?.activeTaskId]) === current.current.scopeKey && origin && renameForm.current?.contains(origin)) {
        renameConfigFocus.current = { scopeKey: current.current.scopeKey, origin: origin as HTMLElement };
      }
      return;
    }
    if (message.type !== 'taskRenameResult') return;
    const pending = renameRequest.current;
    if (!pending || pending.id !== message.requestId || pending.scopeKey !== current.current.scopeKey || (message.taskId && message.taskId !== pending.taskId)) return;
    renameRequest.current = null;
    setRenamePending(null);
    if (message.saved) {
      finishRename();
      // CGP-CHAT-R-029 — a rename offers 되돌리기; the host puts back the exact prior title it kept.
      const undoId = message.undoId;
      if (undoId) offerUndo({
        kind: 'rename', scope: { taskId: pending.taskId }, hostUndoId: undoId,
        undo: () => postToHost({ type: 'taskRenameUndo', undoId }),
        stillValid: () => current.current.taskId === pending.taskId && currentTitle.current === pending.title,
        focusAfter: () => renameButton.current,
      });
    }
    else {
      setRenameError('이름을 저장하지 못했습니다. 입력한 이름으로 다시 시도해 주세요.');
      restoreRenameFocus(() => titleInput.current);
    }
  }), []);
  useEffect(() => {
    if (!renamePending) return;
    const timer = setTimeout(() => {
      if (renameRequest.current?.id !== renamePending) return;
      renameRequest.current = null;
      setRenamePending(null);
      setRenameError('저장 결과를 확인하지 못했습니다. 입력한 이름은 유지됩니다. 다시 시도해 주세요.');
    }, 15000);
    return () => clearTimeout(timer);
  }, [renamePending]);
  const submitRename = () => {
    if (!title.trim() || blocked || renameRequest.current || !view.activeTaskId) return;
    const id = sourceRequestId();
    renameRequest.current = { id, scopeKey, taskId: view.activeTaskId, title: title.trim() };
    setRenamePending(id);
    setRenameError(null);
    onDismissError();
    postToHost({ type: 'taskRename', taskId: view.activeTaskId, title: title.trim(), requestId: id });
  };
  const toggleSources = () => {
    if (sourcesOpen) closeSources();
    else {
      rememberReadingPosition();
      sourceTrigger.current = sourceToggle.current;
      pendingFocus.current = 'source-title';
      closingFocus.current = null;
      setPreview(null);
      setShelfTab('sources');
      setSourcesOpen(true);
      setRailOpen(false);
    }
  };
  const revealRequestError = () => {
    if (!request) return;
    const citation = sources.find(source => source.url === request.url);
    const trigger = request.trigger?.isConnected ? request.trigger : sourceToggle.current;
    if (citation && trigger) previewSource(citation, trigger);
  };

  const sourcesButton = <button ref={sourceToggle} className="tw-quiet tw-sources-toggle" disabled={!!readTask} aria-expanded={sourcesOpen} aria-controls="task-sources" onClick={toggleSources}>자료{sources.length ? ` ${sources.length}` : ''}</button>;

  return <CitationPreviewContext.Provider value={{ previewSource, openSource, preview: sourcesOpen && tab === 'sources' && previewSourceValue && preview ? { url: preview.url, messageId: preview.messageId } : null, previewMemory, memory: sourcesOpen && tab === 'memory' && memoryAnswer ? { messageId: memoryAnswer.messageId } : null }}><div ref={workspaceEl} className="tw-workspace" style={{ '--tw-rail-width': sizes.rail ? `${sizes.rail}px` : undefined, '--tw-source-width': sizes.sources ? `${sizes.sources}px` : undefined, gridTemplateColumns: !railShown || viewport <= 700 ? (sourcesOpen && viewport > 1050 ? 'minmax(0, 1fr) var(--tw-source-width)' : 'minmax(0, 1fr)') : undefined } as CSSProperties} data-sources-open={sourcesOpen} data-rail-open={railShown} data-compact-header={compactHeader} onKeyDown={event => {
    // D019: a local current-conversation shortcut, never a claim to navigate native approvals.
    if (event.code === 'KeyJ' && event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && !event.repeat && !event.defaultPrevented && !imeComposing(event) && !(event.target as HTMLElement).closest?.('dialog[open], [aria-modal="true"]')) {
      event.preventDefault();
      (readView.current ?? conversation.current)?.focus();
      return;
    }
    // Escape must work even in the frame before focus reaches the newly opened panel.
    if (sourcesOpen && event.key === 'Escape' && !event.defaultPrevented && !imeComposing(event)) {
      event.preventDefault();
      event.stopPropagation();
      // A nonmodal panel does not own focus after the user resumes editing elsewhere.
      const active = document.activeElement;
      const panelOwnsFocus = active === document.body || !!sourcePanel.current?.contains(active);
      closeSources(undefined, panelOwnsFocus);
    }
  }}>
    {/* The workspace owns the 900px breakpoint. The rail toggle and 자료 sit in their own row above the heading, so under
        900px the heading carries only the title, one status dot and the overflow menu (plus a trial seat's remaining count
        or a class seat's activity kind). The doubled .tw-heading raises specificity over the narrow-width heading rules. */}
    <style>{`
      .tw-workspace .tw-navigation { display: flex; align-items: center; gap: var(--hp-space-2); padding-inline: var(--hp-space-4); }
      .tw-workspace .tw-navigation .tw-rail-toggle { display: inline-flex; align-items: center; justify-content: center; }
      .tw-workspace[data-compact-header="true"] .tw-heading.tw-heading { flex-wrap: nowrap; gap: var(--hp-space-2); padding-block: 0; }
      .tw-workspace[data-compact-header="true"] .tw-heading h1 { flex: 1 1 0; min-width: 0; }
      .tw-workspace[data-compact-header="true"] .tw-heading .tw-title-button > span,
      .tw-workspace[data-compact-header="true"] .tw-heading .tw-run-note { display: none; }
      .tw-workspace[data-compact-header="true"] .tw-heading.tw-heading .hps-header > :not(.hps-run-state):not(.tw-chat-menu):not(.hps-trial-left):not(.hps-activity-now--classroom) { display: none; }
      .tw-workspace[data-compact-header="true"] .tw-heading.tw-heading .hps-trial-until,
      .tw-workspace[data-compact-header="true"] .tw-heading.tw-heading .hps-activity-name { display: none; }
      .tw-workspace[data-compact-header="true"] .tw-heading.tw-heading .hps-trial-left { flex: 0 0 auto; min-width: max-content; margin: 0; }
      .tw-workspace[data-compact-header="true"] .tw-heading.tw-heading .hps-activity-now--classroom { position: static; clip-path: none; width: auto; height: auto; margin: 0; flex: 0 0 auto; min-width: max-content; }
      .tw-workspace[data-compact-header="true"] .tw-heading.tw-heading .tw-chat-menu { flex: 0 0 auto; }
      .tw-workspace[data-compact-header="true"] .tw-heading.tw-heading .hps-run-state { display: inline-flex; position: static; inset: auto; flex: 0 0 8px; width: 8px; min-width: 8px; height: 8px; padding: 0; margin: 0; order: 0; }
      .tw-workspace[data-compact-header="true"] .tw-heading.tw-heading .hps-run-state::before { content: ''; width: 8px; height: 8px; border-radius: 50%; background: currentColor; flex: none; }
      .tw-workspace[data-compact-header="true"] .tw-heading .hps-run-state[data-run-state="approval"] { color: var(--hp-text-accent-default); }
      .tw-workspace[data-compact-header="true"] .tw-heading .hps-run-state[data-run-state="error"] { color: var(--vscode-errorForeground, var(--ds-c-status-chip-danger)); }
      .tw-workspace[data-compact-header="true"] .tw-heading .hps-run-state > svg { display: none; }
      .tw-workspace[data-compact-header="true"] .tw-heading .hps-run-state-label { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    `}</style>
    <a className="tw-skip" href="#task-conversation" data-hp-tooltip="대화로 바로 가기 (Alt+Shift+J 또는 Enter)" aria-keyshortcuts="Alt+Shift+J" onClick={event => { event.preventDefault(); (readView.current ?? conversation.current)?.focus(); }}>대화로 바로 가기</a>
    <nav id="task-rail" ref={rail} className="tw-rail" style={{ display: railShown ? undefined : 'none' }} aria-label="내 작업" role={railDialog ? 'dialog' : undefined} aria-modal={railDialog || undefined} tabIndex={-1}>
      {railDialog && <button className="tw-quiet tw-rail-close" onClick={() => setRailOpen(false)}>작업 목록 닫기</button>}
      <div className="tw-brand"><span aria-hidden="true" className="tw-mark">h</span><span>HypeProof</span></div>
      {personalReflection && <button type="button" className="tw-quiet" data-testid="personal-reflection-entry" disabled={blocked} onClick={() => postToHost({ type: 'openPersonalReflection' })}><ChatIcon kind="message" size={20} />나의 질문</button>}
      {/* CGP-KNOW-D-002 — the segmented control sits under the activity title; one line, the full name in the tooltip. */}
      {materials && homeTitle && <h2 id="tw-activity-title" className="tw-activity-title" dir="auto" data-hp-tooltip={homeTitle}>{homeTitle}</h2>}
      {/* CGP-KNOW-R-002 — 작업/자료: one tab stop, arrow keys move between the two views (automatic activation). */}
      {materials && <div ref={homeTabs} className="tw-home-tabs" role="tablist" aria-label="활동 보기" onKeyDown={event => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.defaultPrevented || imeComposing(event)) return;
        const next = nextHomeView(homeView, event.key);
        if (!next) return;
        event.preventDefault();
        chooseHome(next, true);
      }}>
        {HOME_VIEWS.map(option => <button key={option} type="button" role="tab" id={`tw-home-tab-${option}`} className="tw-home-tab" aria-selected={homeView === option} aria-controls={`tw-home-${option}`} tabIndex={homeView === option ? 0 : -1} onClick={() => chooseHome(option)}>{HOME_VIEW_LABEL[option]}</button>)}
      </div>}
      <div id="tw-home-tasks" className="tw-home-panel" role={materials ? 'tabpanel' : undefined} aria-labelledby={materials ? 'tw-home-tab-tasks' : undefined} hidden={homeView !== 'tasks'}>
      <button className="tw-new" disabled={blocked} onClick={() => { setRailOpen(false); postToHost({ type: 'taskCreate' }); }}><span aria-hidden="true">＋</span> 새 작업</button>
      {searchFolded ? <button type="button" className="tw-quiet tw-search-toggle" aria-label="작업 찾기" aria-expanded={false} data-hp-tooltip="작업 찾기" onClick={() => { focusSearch.current = true; setSearchOpenScope(view.scope); }}><ChatIcon kind="search" size={20} /></button>
      : <label className="tw-search"><span>작업 찾기</span><input ref={searchInput} name="task-search" autoComplete="off" type="search" maxLength={TASK_SEARCH_MAX} value={railSearch.text} onChange={event => {
        const text = event.target.value;
        const composing = (event.nativeEvent as InputEvent).isComposing === true;
        setSearch({ scope: view.scope, text, applied: composing ? railSearch.applied : text });
      }} onCompositionEnd={event => { const text = event.currentTarget.value; setSearch({ scope: view.scope, text, applied: text }); }} onBlur={event => {
        if (event.currentTarget.value === '' && !event.currentTarget.closest('.tw-search')?.contains(event.relatedTarget as Node | null)) setSearchOpenScope(null);
      }} placeholder="작업·대화 찾기…" /></label>}
      {/* CGP-SHELL-R-013 — the task list fails alone; 새 작업, search and the chat keep working. */}
      <PanelBoundary panel="task-rail">{() => archiveOpen ? <>
      {/* CGP-CHAT-R-025 — archived tasks keep their whole conversation; 다시 열기 lists and opens one. Nothing here deletes. */}
      <div className="tw-rail-heading tw-archive-heading"><h2 ref={archiveHeading} tabIndex={-1}>보관함</h2><span>{archivedTasks.length}</span></div>
      <button type="button" className="tw-quiet tw-archive-back" onClick={() => openArchive(false)}>최근 작업으로 돌아가기</button>
      <ul className="tw-task-list tw-archive-list" aria-label="보관한 작업">
        {visibleArchived.map(task => <li key={task.id} className="tw-archived">
          <span className="tw-task-title"><TaskMark appearance={task.appearance} />{searching ? <SearchParts parts={markTitleMatches(task.title, railSearch.applied)} /> : task.title}</span>
          <span className="tw-task-meta"><span>{taskCountLine(task.messageCount, null)}</span><time dateTime={new Date(task.archivedAt).toISOString()}>{date.format(task.archivedAt)} 보관</time></span>
          <button type="button" className="tw-quiet tw-reopen" aria-label={`다시 열기: ${task.title}`} disabled={blocked} onClick={() => { reopenPending.current = task.id; setRailOpen(false); postToHost({ type: 'taskRestore', id: task.id }); }}>다시 열기</button>
        </li>)}
      </ul>
      {!visibleArchived.length && <p className="tw-empty-search">{archivedTasks.length ? '찾는 이름이 없습니다. 다른 이름으로 찾아보세요.' : '보관한 작업이 없어요.'}</p>}
      </> : <>
      <div className="tw-rail-heading">최근 작업 <span>{view.tasks.length}</span></div>
      {/* The list grows to fill the rail, so the no-match line sits above it, next to the field. */}
      {/* The polite live region stays mounted so a screen reader announces the line when it appears. */}
      <div role="status" aria-live="polite">{searching && !visibleTasks.length && <p className="tw-empty-search">찾는 이름이 없습니다. 다른 이름으로 찾아보세요.</p>}</div>
      <ul className="tw-task-list">
        {visibleTasks.map(task => {
          // Run state belongs to the execution owner, independently of the conversation being read.
          const state = task.id === view.activeTaskId ? runState : null;
          const metaId = `tw-task-meta-${task.id}`;
          // CGP-VOICE-R-030 — the conversation with a live voice session (only ever the active task).
          const voiceLive = voiceLiveTaskId !== null && voiceLiveTaskId === task.id && task.id === view.activeTaskId;
          return <li key={task.id} className="tw-task-row">
          <button className="tw-task" aria-current={task.id === displayedTaskId ? 'page' : undefined} aria-label={voiceTaskAccessibleName(taskRunAccessibleName(task.title, state), task.title, voiceLive)} aria-describedby={state ? metaId : undefined} disabled={!!view.error} onClick={() => { renameSelection.current = null; setRailOpen(false); if (task.id !== displayedTaskId || readTask || error) postToHost({ type: 'taskSelect', id: task.id }); }}>
            <span className="tw-task-title">{busy && task.id === view.activeTaskId && <svg data-running-task={task.id} width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray="24 14">
                {(typeof document === 'undefined' || !motionReduced()) && <animateTransform attributeName="transform" type="rotate" from="0 8 8" to="360 8 8" dur="1s" repeatCount="indefinite" />}
              </circle>
            </svg>}<TaskMark appearance={task.appearance} />{searching ? <SearchParts parts={markTitleMatches(task.title, railSearch.applied)} /> : task.title}</span>
            {voiceLive && <span className="tw-task-voice" data-voice-live=""><ChatIcon kind="level" size={16} />{VOICE_LIVE_TASK_TEXT}</span>}
            {state && <IntentChip chip={TASK_RUN_CHIPS[state]} status={state} className="tw-task-state" attrs={{ 'data-run-state': state }} />}
            <span id={metaId} className="tw-task-meta"><span>{taskCountLine(task.messageCount, state)}</span><time dateTime={new Date(task.updatedAt).toISOString()}>{date.format(task.updatedAt)}</time></span>
          </button>
          <TaskMenu title={task.title} move={taskMove ?? { allowed: false, reason: TASK_MOVE_NONE_REASON }} messageCount={Math.max(task.messageCount, task.id === view.activeTaskId ? messages.length : 0)} open={menuFor === task.id} disabled={blocked} onOpenChange={open => setMenuFor(open ? task.id : null)} onMove={destination => moveTask(task.id, destination)} onDelete={() => deleteTask(task.id)} onRename={() => beginRename(task.id)} />
        </li>;
        })}
      </ul>
      {archivedTasks.length > 0 && <button ref={archiveToggle} type="button" className="tw-quiet tw-archive-open" onClick={() => openArchive(true)}>보관함 <span>{archivedTasks.length}</span></button>}
      {/* CGP-CHAT-R-026 — tasks that match only in message text, under the filtered title list. */}
      {answered && (answered.results === null || messageResults.length > 0 || !visibleTasks.length) && <div className="tw-search-group">
      <div className="tw-rail-heading">찾은 대화 <span>{answered.results ? messageResults.length : ''}</span></div>
      {answered.results === null && <p className="tw-empty-search" role="status">작업 기록을 읽지 못해 지금은 찾을 수 없어요</p>}
      {messageResults.length > 0 && <ul className="tw-task-list tw-search-results" aria-label="찾은 대화">
        {messageResults.map(result => <li key={result.taskId}>
          <button className="tw-task tw-search-result" aria-current={result.taskId === displayedTaskId ? 'page' : undefined}
            disabled={!!view.error} data-task-id={result.taskId}
            onClick={() => {
              setRailOpen(false);
              pendingReveal.current = { taskId: result.taskId, messageId: result.messageId, from: view.activeTaskId };
              if (result.taskId !== displayedTaskId || readTask || error) postToHost({ type: 'taskSelect', id: result.taskId });
              setRevealTick(tick => tick + 1);
            }}>
            <span className="tw-task-title"><SearchParts parts={result.title} /></span>
            {result.snippet.length > 0 && <span className="tw-task-snippet"><SearchParts parts={result.snippet} /></span>}
            <span className="tw-task-meta"><span>대화에서 찾음</span><time dateTime={new Date(result.at).toISOString()}>{date.format(result.at)}</time></span>
          </button>
        </li>)}
      </ul>}
      {answered.results !== null && !messageResults.length && <p className="tw-empty-search" role="status">찾는 대화가 없어요</p>}
      </div>}
      </>}</PanelBoundary>
      </div>
      {materials && <div id="tw-home-materials" className="tw-home-panel tw-home-materials" role="tabpanel" aria-labelledby="tw-home-tab-materials" hidden={homeView !== 'materials'}>
        {/* Mounted only while chosen: the list asks the host once per opening. */}
        {homeView === 'materials' && <PanelBoundary panel="activity-home-materials"><MaterialsPanel home /></PanelBoundary>}
      </div>}
      {/* CGP-KNOW-D-011 — 내 작품 opens as a drawer over the rail; on the narrow rail the rail closes first. */}
      <button ref={worksButton} type="button" className="tw-quiet tw-works-open" aria-haspopup="dialog" aria-expanded={worksOpen} onClick={() => { setRailOpen(false); setWorksOpen(true); }}><ChatIcon kind="folder" size={20} /><span>내 작품</span></button>
      {taskMove && <p className="tw-move-status" role="status" aria-live="polite">{moveStatus}</p>}
      <p className="tw-local-note" role="status">{unsavedHistory ? '저장되지 않은 대화가 있습니다' : unsavedDraft ? '저장되지 않은 입력이 있습니다' : '이 기기에 보관됩니다'}</p>
    </nav>
    {viewport > 700 && railShown && <KeyboardSplitter panel="rail" label="작업 목록 너비 조절" controls="task-rail" value={sizes.rail ?? tokenWidths.rail ?? PANEL_LIMITS.rail.min} onChange={value => resizePanel('rail', value)} />}
    <section ref={main} className="tw-main" aria-label="작업 공간">
      {/* The rail toggle lives outside the heading at every width, so the heading holds only its own items. */}
      <div className="tw-navigation" style={{ paddingInlineStart: railShown && viewport > 700 ? 'calc(var(--hp-control-min) + var(--hp-space-4))' : undefined }} role="group" aria-label="작업 공간 탐색">
        <button ref={railToggle} className="tw-rail-toggle tw-quiet" aria-label={railShown ? '작업 목록 닫기' : '작업 목록 열기'} aria-controls="task-rail" aria-expanded={railShown} onClick={() => { if (compactHeader) setRailOpen(!railOpen); else setRailCollapsed(!railCollapsed); setSourcesOpen(false); }}><ChatIcon kind="menu" size={20} /></button>
        {compactHeader && sourcesButton}
      </div>
      {/* CGP-KNOW-R-029 (DES-KNOW-47) — always across the top while the temporary task is open. It promises only what this
          computer does (no record here, chat only) and says the request still goes to the Service. */}
      {view.temporaryTaskId && view.activeTaskId === view.temporaryTaskId && <div className="tw-temporary-band" role="note" aria-labelledby="tw-temporary-band-title" data-testid="temporary-band">
        <p id="tw-temporary-band-title" className="tw-temporary-band-title"><ChatIcon kind="lock" size={16} /><span>{TEMPORARY_TASK_COPY.bandTitle}</span></p>
        <p>{TEMPORARY_TASK_COPY.device}</p>
        <p>{TEMPORARY_TASK_COPY.chatOnly} {TEMPORARY_TASK_COPY.service}</p>
      </div>}
      <header className="tw-heading">
        {renaming ? <form ref={renameForm} className="tw-rename" onSubmit={event => { event.preventDefault(); submitRename(); }}>
          <input ref={titleInput} aria-label="작업 이름" name="task-title" autoComplete="off" maxLength={100} readOnly={!!renamePending} aria-describedby={renameError ? 'task-rename-error' : undefined} value={title} onChange={event => setTitle(event.target.value)} onKeyDown={event => {
            // IME confirmation must not trigger the form's implicit submit.
            if (imeComposing(event)) {
              if (event.key === 'Enter') event.preventDefault();
              return;
            }
            if (event.key === 'Escape') finishRename();
          }} />
          <button className="tw-quiet" disabled={!title.trim() || blocked || !!renamePending} aria-busy={!!renamePending}>{renamePending ? '저장 중…' : '저장'}</button><button type="button" className="tw-quiet" onClick={finishRename}>취소</button>
        </form> : <h1><button ref={renameButton} className="tw-title-button" data-hp-tooltip={`작업 이름 바꾸기: ${active?.title ?? '작업 기록'}`} disabled={blocked} onClick={() => { if (active) beginRename(active.id); }}>{active?.title ?? '작업 기록'}<span aria-hidden="true">⌄</span></button></h1>}
        <div ref={setHeadingSlot} className="tw-heading-slot" hidden={!!readTask} style={{ display: readTask ? 'none' : undefined }} />
        <span className="tw-run-note" role="status" aria-live="polite" data-hp-tooltip={busy ? (runState === 'approval' ? '화면에 뜬 확인 창에서 골라 주세요.' : '다른 작업의 대화를 읽을 수 있습니다.') : undefined}>
          {/* CGP-DS-R-006: the heading's run state is the same intent chip as the rail's; the help sentence stays for screen readers. */}
          {busy && (runState === 'approval'
            ? <><IntentChip chip={TASK_RUN_CHIPS.approval} status="approval" className="tw-run-chip" /><span className="tw-run-help">입니다. 화면에 뜬 확인 창에서 골라 주세요.</span></>
            : <><IntentChip chip={TASK_RUN_CHIPS.running} status="running" className="tw-run-chip" /><span className="tw-run-help">입니다. 다른 작업의 대화를 읽을 수 있습니다.</span></>)}
        </span>
        {!compactHeader && sourcesButton}
      </header>
      {personalMaking?.scope === view.scope && personalMaking.taskId === view.activeTaskId && <div className="tw-making-entry">
        <button type="button" className="tw-quiet" disabled={blocked} data-testid="personal-making-entry" onClick={() => postToHost({ type: 'beginPersonalMaking' })}>만들기로 이어가기</button>
      </div>}
      {renaming && renameError && <div id="task-rename-error" className="tw-error" role="alert">{renameError}</div>}
      {(error || view.error) && <div className="tw-error" role="alert"><span>{view.error?.message || error}</span>{!view.error && (unsavedHistory
        ? <button className="tw-quiet" disabled={blocked} onClick={() => postToHost({ type: 'taskSelect', id: view.activeTaskId! })}>대화 저장 다시 시도</button>
        : unsavedDraft
        ? <button className="tw-quiet" disabled={blocked} onClick={() => postToHost({ type: 'taskRecoverDraft' })}>새 작업에 보관</button>
        : <button className="tw-quiet" onClick={onDismissError}>알림 닫기</button>)}</div>}
      {archiveNote?.scopeKey === scopeKey && <p className="tw-archive-note" role="status">‘{archiveNote.title}’ 작업을 보관함에 넣었어요. 대화는 그대로 있고, 작업 목록의 보관함에서 다시 열 수 있어요.</p>}
      {request?.error && !sourcesOpen && <div className="cp-source-open-error" role="alert"><span>{request.error}</span><button type="button" className="tw-quiet" onClick={revealRequestError}>출처 확인</button></div>}
      {/* The running conversation stays mounted in place, only hidden, so its stream and layout are untouched;
          the id follows the conversation on screen. */}
      <div ref={conversation} id={readTask ? undefined : 'task-conversation'} className="tw-conversation" tabIndex={-1} hidden={!!readTask} style={{ display: readTask ? 'none' : undefined }}><HeadingSlotContext.Provider value={headingSlot}><ActivityHomeContext.Provider value={materials ? HOME_WITH_MATERIALS : HOME_WITHOUT_MATERIALS}><TaskAppearanceContext.Provider value={{ open: active && !view.error && !readTask ? () => setAppearanceScope(scopeKey) : null }}>{children}</TaskAppearanceContext.Provider></ActivityHomeContext.Provider></HeadingSlotContext.Provider></div>
      {readTask && <div ref={readView} id="task-conversation" className="tw-conversation" tabIndex={-1}>
        <section className="hps-shell" aria-label="읽기 전용 대화">
          <p role="status">다른 작업이 진행 중이라 이 대화는 읽기만 할 수 있어요.</p>
          <div className="hps-messages">
            {readTask.messages.map(message => <article key={message.id} className={`hps-msg hps-msg-${message.role}`} data-message-id={message.id}>
              <div className="hps-msg-body"><MarkdownText text={message.content || message.tool?.label || ''} /></div>
            </article>)}
          </div>
          <div className="hps-input-area"><div className="hps-input">
            <textarea aria-label="메시지 입력" value={readTask.draft.text} readOnly aria-readonly="true" />
            <button type="button" className="hps-btn-send" aria-label="메시지 보내기" disabled>보내기</button>
          </div></div>
        </section>
      </div>}
    </section>
    {sourcesOpen && !sourceDialog && <KeyboardSplitter panel="sources" label="자료 패널 너비 조절" controls="task-sources" value={sizes.sources ?? tokenWidths.sources ?? PANEL_LIMITS.sources.min} onChange={value => resizePanel('sources', value)} />}
    {sourceDialog && <div className="tw-source-backdrop" aria-hidden="true" onMouseDown={event => event.preventDefault()} onClick={() => closeSources()} />}
    <aside ref={sourcePanel} id="task-sources" className="tw-sources" aria-label="작업 자료" role={sourceDialog ? 'dialog' : undefined} aria-modal={sourceDialog || undefined} tabIndex={-1} hidden={!sourcesOpen} onKeyDown={event => { if (event.key === 'Escape' && !imeComposing(event)) { event.preventDefault(); closeSources(); } }}>
      <header><h2>작업 자료</h2><button type="button" className="tw-quiet tw-source-close" aria-label="자료 닫기" onClick={() => closeSources()}><SourceIcon kind="close" /></button></header>
      {request?.error && request.url !== selected?.url && <div className="cp-source-open-error" role="alert"><span>{request.error}</span><button type="button" className="tw-quiet" onClick={revealRequestError}>출처 확인</button></div>}
      {request?.phase === 'opening' && request.url !== selected?.url && <p className="cp-other-source-status" role="status">출처 여는 중: {citationAddress(request.url)?.hostname}</p>}
      {/* CGP-KNOW-D-026 — 출처 / 기억: one tab stop, arrow keys move between the two (automatic activation). */}
      {memoryAnswer && <div className="tw-shelf-tabs" role="tablist" aria-label={MEMORY_USE_COPY.tabsLabel} onKeyDown={event => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.defaultPrevented || imeComposing(event)) return;
        const next = nextShelfTab(tab, event.key);
        if (!next) return;
        event.preventDefault();
        chooseShelfTab(next, true);
      }}>
        {SHELF_TABS.map(option => <button key={option} type="button" role="tab" id={`tw-shelf-tab-${option}`} className="tw-shelf-tab" aria-selected={tab === option} aria-controls={`tw-shelf-panel-${option}`} tabIndex={tab === option ? 0 : -1} onClick={() => chooseShelfTab(option)}>
          {option === 'memory' && <ChatIcon kind="bookmark" size={16} />}<span>{option === 'memory' ? MEMORY_USE_COPY.tabMemory : MEMORY_USE_COPY.tabSources}</span>
        </button>)}
      </div>}
      <PanelBoundary panel="task-sources">{() => <>
      {memoryAnswer && tab === 'memory' && <div id="tw-shelf-panel-memory" className="tw-shelf-memory" role="tabpanel" aria-labelledby="tw-shelf-tab-memory">
        {/* Mounted per opening, so every opening reads the items as the files hold them now. */}
        {sourcesOpen && <MemoryUseList key={memoryAnswer.messageId} messageId={memoryAnswer.messageId}
          heading={<h3 id="task-source-title" tabIndex={-1}>{MEMORY_USE_COPY.listLabel} {memoryAnswer.count}개</h3>} />}
      </div>}
      <div id="tw-shelf-panel-sources" className="tw-shelf-sources" role={memoryAnswer ? 'tabpanel' : undefined} aria-labelledby={memoryAnswer ? 'tw-shelf-tab-sources' : undefined} hidden={tab !== 'sources'}>
      {selected ? <>
        <CitationPreview citation={selected} pinned={pinned} otherPinned={!!pinnedSource && !pinned} ephemeral={!!previewSourceValue}
          opening={selectedRequest?.phase === 'opening'} blocked={request?.phase === 'opening' || request?.phase === 'returning'} opened={selectedRequest?.phase === 'opened' || selectedRequest?.phase === 'returning'} returning={selectedRequest?.phase === 'returning'} error={selectedRequest?.error}
          onOpen={() => openSource(selected.url)} onReturn={returnFromSource}
          onPin={() => postToHost({ type: 'taskSourceSelection', selection: { url: selected.url, pinned: !pinned } })} />
        <h3 className="tw-source-list-title">이 작업의 출처</h3>
        <ul className="tw-source-list">{sources.map(source => <li key={source.url}><button type="button" aria-pressed={selected.url === source.url} onClick={() => { setPreview({ url: source.url, scopeKey }); pendingFocus.current = 'source-title'; }}><span className="tw-source-name"><span className="hps-source-kind">{citationKindLabel(source.kind)}</span> {source.title || citationAddress(source.url)?.hostname}</span><small>{citationAddress(source.url)?.hostname}{pinnedSource?.url === source.url ? ' · 고정됨' : ''}</small></button></li>)}</ul>
      </> : <div className="tw-source-empty"><span aria-hidden="true"><SourceIcon kind="source" size={24} /></span><h3>출처를 모아 둘 자리</h3><p>대화에서 웹 자료를 찾으면 여기에서 다시 열 수 있습니다.</p></div>}
      {sourcesOpen && <ActivityTrashPanel scopeKey={scopeKey} files={artifacts} onAsk={onAskAboutFile && (filePath => {
        // The narrow layout is a modal dialog: close it without restoring focus, so the host's
        // focus request after the attach reaches the composer.
        if (sourceDialog) closeSources(null, false);
        onAskAboutFile(filePath);
      })} onOpenTurn={(taskId, messageId) => {
        // CGP-KNOW-D-016 — the same jump as a search result: open the task, then scroll to the turn once it is drawn.
        // While a turn runs the host refuses the switch with its own error line, which also drops the jump.
        if (sourceDialog) closeSources(null, false);
        pendingReveal.current = { taskId, messageId, from: view.activeTaskId };
        if (taskId !== view.activeTaskId || error) postToHost({ type: 'taskSelect', id: taskId });
        setRevealTick(tick => tick + 1);
      }} />}
      </div>
      </>}</PanelBoundary>
    </aside>
    {worksOpen && <MyWorksDrawer key={scopeKey} files={artifacts} scopeKey={scopeKey} viewport={viewport} opener={() => worksButton.current} fallback={() => railToggle.current} onClose={() => setWorksOpen(false)}
      onOpenTask={taskId => {
        // REQ-STUDIO-MEMORY-MANAGER — a memory file's 남긴 작업 link: leave the drawer and open that task (while a turn
        // runs the host refuses the switch with its own error line).
        setWorksOpen(false);
        if (taskId !== view.activeTaskId || error) postToHost({ type: 'taskSelect', id: taskId });
      }} />}
    {active && appearanceScope === scopeKey && <TaskAppearanceDialog key={scopeKey} task={active} onClose={() => setAppearanceScope(null)} />}
  </div></CitationPreviewContext.Provider>;
}
