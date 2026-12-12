import { Worktrees } from "./Worktrees";
import { reorderWorkspacePaths } from "../shared/workspace-order";
import { useCommitDelivery } from "./useCommitDelivery";
import { useTabOverflow } from "./useTabOverflow";
import { PracticeGuide } from "./PracticeGuide";
import { ShareReview } from "./ShareReview";
import { HostingAccounts } from "./HostingAccounts";
import { SwitchWork } from "./SwitchWork";
import { ActivityHistory } from "./ActivityHistory";
import { OperationStatus, Elapsed } from "./OperationStatus";
import { useDialog } from "./useDialog";
import { CatMark } from "./CatMark";
import { NotificationCenter } from "./NotificationCenter";
import { addNotification, type Notification } from "../shared/notifications";
import { createContext, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, MouseEvent as ReactMouseEvent } from "react";
import {
  AlertTriangle, Archive, ArrowDownToLine, ArrowDownWideNarrow, ArrowUpFromLine, Check, ChevronDown, ChevronLeft, ChevronRight, CircleDot,
  Clock3, Cloud, CloudDownload, Copy, Ellipsis, Eye, EyeOff, FileDiff, FileMinus, FilePen, FilePlus, FileSymlink, Folder, FolderGit2,
  FolderOpen, FolderPlus, GitBranch, GitBranchPlus, GitCommitHorizontal, GitFork, ArrowLeftRight, GitMerge, Info, Laptop, Lightbulb, List,
  ListTree, LoaderCircle, Maximize2, MessageCircle, MessageSquareText, PanelLeftClose, PanelLeftOpen, Palette, Pencil, PencilLine, Plus,
  RefreshCcw, Search, Send, Settings2, ShieldCheck, Undo2,
  Sparkles, Tag, TerminalSquare, Trash2, TreePine, UserRound, X
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { buildBranchTree, filterBranchTree, groupPathFor, prefixOf } from "../shared/branch-tree";
import type { BranchNode } from "../shared/branch-tree";
import { branchSuggestions, namingCompletions, prefixAliases, variantHint } from "../shared/branch-consistency";
import type { BranchSuggestion } from "../shared/branch-consistency";
import { isProtectedBranch, lifecycleOf, staleDays } from "../shared/branch-lifecycle";
import { buildCommitGraph, familyColour, maxLanes } from "../shared/commit-graph";
import { graphWorktrees, withWorktreeWork, worktreeWipHash } from "../shared/worktree-graph";
import { pullRequestReference } from "../shared/repository-activity";
import { syncDestinations } from "../shared/remote-sync";
import { availableIntegrationTarget, describeNextStep, workOverview, type NextActionId } from "../shared/work-overview";
import { completionSummary, planSummary, type CompletionSummary } from "../shared/plan-summary";
import { refChips } from "../shared/ref-chips";
import { canDiscardFileChange, isPartlyStaged, isUntracked } from "../shared/selected-changes";
import { isSupportedModel, recommendedModel } from "../shared/ai-connection";
import type { RefChip } from "../shared/ref-chips";
import { authorAvatarUrl, avatarKey } from "../shared/avatar";
import { clampGraphColumn, graphColumnRange, parseGraphColumns } from "../shared/graph-columns";
import type { GraphColumn, GraphColumnWidths } from "../shared/graph-columns";
import { autoRefreshIntervalMs, backgroundFetchDue, refreshedProject } from "../shared/auto-refresh";
import type { GraphRow } from "../shared/commit-graph";
import { branchOrderLabels, defaultBranchOrder, isBranchOrder, isMergedIntoDefault, sortBranches } from "../shared/branch-order";
import type { BranchOrder } from "../shared/branch-order";
import type {
  ActionPlan, AiConnectionProblem, AiSharingPreview, AiSharingPurpose, AiSharingScope, AssistantUnavailable, Branch, ClonePreview, CloneResult, Commit, CommitDetail, ConflictApplyResult, ConflictProposal, ConversationMessage, ExecutionFailure,
  ConflictChoice, ConflictChoiceRequest, ConflictChoiceResult, ConflictGuide, ConflictGuideFile, ConflictSideId, ConflictSideIdentity,
  FileChange, FileStats, FolderPreview, FolderProblem, HistoryScope, LlmConfig, LlmConnectResult, Locale, Operation, PendingOperationKind, ProjectLocateResult, ProjectSelectResult, ProjectUnavailableReason,
  RecoveryAction, RecoveryReport, RepoSnapshot, SecretFinding, UnavailableProject, WithheldFile, AuthorReadiness, HelpPage, IdentityScope, Worktree
} from "../shared/types";
import { formatDate, localeTag, readLocale, translate, writeLocale, type MessageKey, type Translate } from "./i18n";
import { folderNameProblem, parseCloneUrl, suggestedFolderName } from "../shared/clone-source";
import { ReadinessActionsContext, ReadinessChecklist, authorOrigin, identityText, useReadiness, type ReadinessActions, type ReadinessState } from "./Readiness";

type ProjectTab = { id: string; snapshot: RepoSnapshot; loadedAt: string; fetchedAt?: string };
/** One tab in the saved order: a project that opened, or a saved one that could not be opened this time. Its id is its saved path. */
type WorkspaceTab = { id: string; path: string; name: string; unavailable?: UnavailableProject };
/** What the panel of an unavailable project is showing besides its reason: a folder that did not fit, or one waiting for an answer. */
type LocateNotice =
  | { kind: "invalid"; result: Extract<ProjectLocateResult, { status: "invalid" }> }
  | { kind: "confirm"; result: Extract<ProjectLocateResult, { status: "confirm" }> };
type GraphFocus = { kind: "wip" } | { kind: "worktree"; path: string } | { kind: "commit"; commit: Commit };
/**
 * Getting a project in: the three ways to start, and the answer to a folder that was picked. Each
 * waiting choice holds only the id the main process issued for that folder, never a path to act on.
 */
type SetupState =
  | { kind: "choose" }
  | { kind: "track"; setupId: string; preview: FolderPreview; intent: "open" | "track"; changed?: boolean; busy?: boolean; error?: string; failure?: { detail: string; cleaned: boolean } }
  | { kind: "parent"; setupId: string; path: string; root: string; rootName: string; busy?: boolean; error?: string }
  | { kind: "invalid"; path: string; problem: FolderProblem; detail?: string }
  | { kind: "clone" };
type InspectorTab = "details" | "assistant";
/** What was right-clicked: a commit, the branch label on it, both, or the uncommitted work. */
type MenuTarget = { x: number; y: number; commit?: Commit; branch?: string; work?: boolean; worktree?: string };
type MenuEntry =
  | { key: string; icon: LucideIcon; label: string; onSelect: () => void; disabled?: boolean; danger?: boolean; hint?: string }
  | { key: string; heading: string }
  | { key: string; separator: true };

const sidebarStorageKey = "gitcat-branch-panel";
function readSidebarHidden() {
  try { return localStorage.getItem(sidebarStorageKey) === "hidden"; } catch { return false; }
}
type ActivityItem = Notification;

/** `from` is the commit a new branch starts at, or the branch a rename starts from. */
type InputDialog = { title: string; label: string; value: string } & (
  | { operation: "create_branch" | "merge" | "rename_branch" | "add_remote"; from?: string }
  | { operation: "edit_remote_url"; repoPath: string; remote: string }
);
/** The identity under review, with where it would be written and what each place holds now. */
type IdentityDialog = { user: string; email: string; scope: IdentityScope; author?: AuthorReadiness };
type Suggestion = { key: string; icon: LucideIcon; label: string } & ({ question: string } | { dialog: InputDialog });
type ConversationTurn = {
  id: number;
  question: string;
  status: "loading" | "ready" | "executing" | "completed" | "cancelled" | "error";
  answer?: string;
  answerDetails?: string;
  answerCommit?: Commit;
  plan?: ActionPlan;
  outcome?: string;
  /** What actually changed, read from the repository before and after, told in terms of the goal. */
  completion?: CompletionSummary;
  /** What Git printed, kept for the technical details; never the summary itself. */
  output?: string;
  error?: string;
  /** Files the assistant could not read while answering, so the answer says what it is missing. */
  withheld?: WithheldFile[];
  /** The output shows a file the assistant may not read: the person sees it, the conversation sent back does not. */
  private?: boolean;
  /** A failure explained from repository facts, with the ways on it supports. Shown whether or not the assistant answers. */
  recovery?: RecoveryReport;
  /** The stopped plan, so a retry prepares only what did not finish. */
  recoveryPlanId?: string;
  recoveryFailure?: ExecutionFailure;
  localRecovery?: boolean;
  /** Where the assistant's view of the failure stands. */
  assistant?: "consulting" | "not_shared" | AssistantUnavailable;
  /** The person chose to leave things as they are. */
  kept?: boolean;
  /** A newer continuation has replaced the actions on this recovery card. */
  resumed?: boolean;
};

/** What goes back to the assistant in place of output it may not read. Model-facing, so it stays in English. */
const privateOutputNote = "[GitCat omitted file content from this turn.]";

/** A finding as a person reads it: the line when there is one and what it looks like, never the value. */
function findingDetail(finding: SecretFinding, t: Translate) {
  const kind = t(`secretKind_${finding.kind}` as MessageKey);
  return finding.line ? t("secretAtLine", { line: finding.line, kind }) : kind;
}

function withheldText(files: WithheldFile[], t: Translate) {
  return files.map((file) => `${file.path} (${t(file.reason === "excluded" ? "withheldExcluded" : "withheldSecret")})`).join(", ");
}

type I18nContextValue = { locale: Locale; t: Translate; setLocale: (locale: Locale) => void };
const I18nContext = createContext<I18nContextValue | undefined>(undefined);

function useI18n() {
  const value = useContext(I18nContext);
  if (!value) throw new Error("I18n context is missing");
  return value;
}

const palette = ["#ec806e", "#bda1e8", "#91c99b", "#86b4dc", "#e4be81"];

/**
 * A remote URL as something you can read at a glance. Both spellings Git accepts say the same thing —
 * `git@host:owner/repo.git` and `https://host/owner/repo.git` — so both collapse to `host/owner/repo`.
 * An SSH alias survives on purpose: on a machine with several accounts, the alias *is* the identity.
 */
function shortRemote(url: string) {
  return url
    .replace(/^[a-z+]+:\/\//i, "")
    .replace(/^[^@/]+@/, "")
    .replace(/:(?!\d)/, "/")
    .replace(/\.git$/, "")
    .replace(/\/$/, "");
}

function remoteLabel(snapshot: RepoSnapshot, t: Translate) {
  const name = snapshot.remotes[0];
  if (!name) return t("noRemote");
  const url = snapshot.remoteUrls[name];
  const extra = snapshot.remotes.length > 1 ? ` +${snapshot.remotes.length - 1}` : "";
  return `${url ? shortRemote(url) : name}${extra}`;
}

function remoteTitle(snapshot: RepoSnapshot, t: Translate) {
  if (!snapshot.remotes.length) return t("noRemoteTitle");
  return snapshot.remotes.map((name) => `${name}: ${snapshot.remoteUrls[name] ?? t("noRemoteUrl")}`).join("\n");
}

function branchColor(index: number) { return palette[index % palette.length]; }

type PaneWidths = { sidebar: number; inspector: number };

const paneStorageKey = "gitcat-pane-widths";
const defaultPanes: PaneWidths = { sidebar: 235, inspector: 330 };
/** The middle column holds the graph, so it keeps a floor no drag can take away. */
const paneRange = { sidebar: [180, 460], inspector: [255, 620], centre: 340 } as const;

function readPaneWidths(): PaneWidths | undefined {
  try {
    const stored = JSON.parse(localStorage.getItem(paneStorageKey) ?? "null");
    if (typeof stored?.sidebar === "number" && typeof stored?.inspector === "number" &&
        Number.isFinite(stored.sidebar) && Number.isFinite(stored.inspector)) {
      return { sidebar: stored.sidebar, inspector: stored.inspector };
    }
  } catch { /* a corrupt entry just means the defaults */ }
  return undefined;
}

function clamp(value: number, min: number, max: number) { return Math.min(Math.max(value, min), max); }

const graphColumnsStorageKey = "gitcat-graph-columns";
const graphColumnVar: Record<GraphColumn, string> = { refs: "--col-refs", graph: "--track-w", changes: "--col-changes", when: "--col-when" };

function readGraphColumns(): GraphColumnWidths {
  try { return parseGraphColumns(JSON.parse(localStorage.getItem(graphColumnsStorageKey) ?? "null")); } catch { return {}; }
}

function writeGraphColumns(widths: GraphColumnWidths) {
  try { localStorage.setItem(graphColumnsStorageKey, JSON.stringify(widths)); } catch { /* a view preference only */ }
}

/** Keeps both side panes inside their own range and never lets them squeeze the graph below its floor. */
function clampPanes({ sidebar, inspector }: PaneWidths, total: number): PaneWidths {
  const room = total > 0 ? total - paneRange.centre : Number.POSITIVE_INFINITY;
  // If saved widths overflow a smaller window, leave room for a readable history and save form.
  const inspectorFloor = clamp(inspector, paneRange.inspector[0], defaultPanes.inspector);
  const nextSidebar = clamp(sidebar, paneRange.sidebar[0], Math.min(paneRange.sidebar[1], room - inspectorFloor));
  const nextInspector = clamp(inspector, paneRange.inspector[0], Math.min(paneRange.inspector[1], room - nextSidebar));
  return { sidebar: Math.round(nextSidebar), inspector: Math.round(nextInspector) };
}

function counted(t: Translate, count: number, singular: MessageKey, many: MessageKey) {
  return t("count", { count, word: t(count === 1 ? singular : many) });
}

/**
 * Electron wraps anything a handler throws in "Error invoking remote method '…': Error: …", which is
 * plumbing the user never asked about. What is left is the sentence the service actually wrote.
 */
function cleanError(error: unknown, fallback: string) {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const stripped = message.replace(/^Error invoking remote method '[^']*':\s*/, "").replace(/^Error:\s*/, "").trim();
  return stripped || fallback;
}

/**
 * How the branch panel is being read right now. It is a view preference, never a change to the
 * repository, so it lives in the browser storage of this machine and belongs to one repository.
 */
type BranchViewMode = "tree" | "flat";
type BranchView = { mode: BranchViewMode; expanded: string[]; order: BranchOrder; hideMerged: boolean; dismissed: string[] };

/** A stable empty list, so "nothing dismissed yet" does not invalidate a memo on every render. */
const noDismissals: string[] = [];

/**
 * How this repository's history is being read. The main view opens on every branch at once, because
 * that is what answers "what changed here"; scoping to one branch is a choice away in its header.
 */
type HistoryPrefs = { scope: HistoryScope; byFamily: boolean };

const historyPrefsStorageKey = (path: string) => `gitcat-graph:${path}`;
/**
 * Where the old History tab kept its choices. Its scope described that tab, not the main view, so
 * only the colouring carries over; the graph starts on every branch until the user narrows it.
 */
const legacyHistoryPrefsStorageKey = (path: string) => `gitcat-history:${path}`;

function readHistoryPrefs(path: string): HistoryPrefs {
  try {
    const stored = JSON.parse(localStorage.getItem(historyPrefsStorageKey(path)) ?? "null");
    const legacy = stored ? null : JSON.parse(localStorage.getItem(legacyHistoryPrefsStorageKey(path)) ?? "null");
    return {
      scope: ["all", "branch", "branch-only"].includes(stored?.scope) ? stored.scope : "all",
      byFamily: (stored ?? legacy)?.byFamily !== false
    };
  } catch { /* a corrupt entry just means the defaults */ }
  return { scope: "all", byFamily: true };
}

function writeHistoryPrefs(path: string, prefs: HistoryPrefs) {
  try { localStorage.setItem(historyPrefsStorageKey(path), JSON.stringify(prefs)); }
  catch { /* a full quota must not break the graph */ }
}

/** What gets scanned. The exact date belongs in a tooltip, and it needs its year to mean anything. */
function relativeTime(date: string, locale: Locale) {
  const value = Date.parse(date);
  if (Number.isNaN(value)) return date || "—";
  const seconds = Math.round((Date.now() - value) / 1000);
  const units: [Intl.RelativeTimeFormatUnit, number][] =
    [["year", 31_536_000], ["month", 2_592_000], ["week", 604_800], ["day", 86_400], ["hour", 3_600], ["minute", 60]];
  const formatter = new Intl.RelativeTimeFormat(localeTag(locale), { numeric: "auto" });
  for (const [unit, size] of units) if (Math.abs(seconds) >= size) return formatter.format(-Math.round(seconds / size), unit);
  return formatter.format(-seconds, "second");
}

function formatDateFull(date: string, locale: Locale) {
  const value = new Date(date);
  if (Number.isNaN(value.valueOf())) return date;
  return new Intl.DateTimeFormat(localeTag(locale), { dateStyle: "full", timeStyle: "short" }).format(value);
}

const branchViewStorageKey = (path: string) => `gitcat-branch-view:${path}`;

function readBranchView(path: string): BranchView | undefined {
  try {
    const stored = JSON.parse(localStorage.getItem(branchViewStorageKey(path)) ?? "null");
    if (stored?.mode !== "tree" && stored?.mode !== "flat") return undefined;
    // Preferences saved before an option existed are still valid; the missing ones take their default.
    return {
      mode: stored.mode,
      expanded: Array.isArray(stored.expanded) ? stored.expanded.filter((key: unknown): key is string => typeof key === "string") : [],
      order: isBranchOrder(stored.order) ? stored.order : defaultBranchOrder,
      hideMerged: stored.hideMerged === true,
      dismissed: Array.isArray(stored.dismissed) ? stored.dismissed.filter((id: unknown): id is string => typeof id === "string") : []
    };
  } catch { /* a corrupt entry just means the defaults */ }
  return undefined;
}

function writeBranchView(path: string, view: BranchView) {
  try { localStorage.setItem(branchViewStorageKey(path), JSON.stringify(view)); }
  catch { /* a full quota must not break the panel */ }
}

/**
 * View choices remembered for a project follow it to its new location, but only once the new folder
 * has been validated as that project. Choices already saved at the new location win.
 */
function moveRepositoryViewState(from: string, to: string) {
  if (from === to) return;
  for (const key of [historyPrefsStorageKey, legacyHistoryPrefsStorageKey, branchViewStorageKey]) {
    try {
      const value = localStorage.getItem(key(from));
      if (value !== null && localStorage.getItem(key(to)) === null) localStorage.setItem(key(to), value);
      localStorage.removeItem(key(from));
    } catch { /* view preferences only */ }
  }
}

const unavailableReasonKeys: Record<ProjectUnavailableReason, { reason: MessageKey; next: MessageKey; short: MessageKey }> = {
  storage: { reason: "unavailableStorage", next: "unavailableStorageNext", short: "reasonShortStorage" },
  missing: { reason: "unavailableMissing", next: "unavailableMissingNext", short: "reasonShortMissing" },
  permission: { reason: "unavailablePermission", next: "unavailablePermissionNext", short: "reasonShortPermission" },
  tool: { reason: "unavailableTool", next: "unavailableToolNext", short: "reasonShortTool" },
  not_repository: { reason: "unavailableNotRepository", next: "unavailableNotRepositoryNext", short: "reasonShortNotRepository" }
};

/**
 * The panel offers what this repository needs right now, so the shortcuts never repeat what the
 * history and changes views already show. They are still ordinary requests: the model decides what
 * each one means and answers or plans accordingly.
 */
function suggestionsFor(snapshot: RepoSnapshot, t: Translate): Suggestion[] {
  const current = snapshot.branches.find((branch) => branch.isCurrent);
  const branch = current?.name ?? snapshot.currentBranch;
  // A branch that only exists on a remote cannot be merged into anything yet, so it is no base.
  const base = snapshot.branches.find(item => item.name === snapshot.defaultBranch && !item.isCurrent && item.presence !== "remote");
  const options: Suggestion[] = [];

  if (snapshot.isRebasing) options.push({
    key: "rebase",
    icon: AlertTriangle,
    label: t("pendingRebase"),
    question: t("rebaseSuggestion", { branch })
  });
  if (snapshot.isDirty) options.push({
    key: "changes",
    icon: FileDiff,
    label: t("reviewUncommitted", { changes: counted(t, snapshot.changes.length, "change", "changes") }),
    question: t("reviewUncommittedQuestion")
  });
  if (current?.behind) options.push({
    key: "behind",
    icon: ArrowDownToLine,
    label: t("bringFromRemote", { commits: counted(t, current.behind, "newCommitWord", "newCommits") }),
    question: current.behind === 1
      ? t("integrateOneRemoteCommit", { branch, upstream: current.upstream ?? t("remote") })
      : t("integrateRemoteCommits", { branch, count: current.behind, upstream: current.upstream ?? t("remote") })
  });
  if (current?.ahead) options.push({
    key: "ahead",
    icon: ArrowUpFromLine,
    label: t("reviewUnpublished", { commits: counted(t, current.ahead, "commit", "commits") }),
    question: current.ahead === 1
      ? t("reviewOneUnpublishedQuestion", { branch })
      : t("reviewUnpublishedQuestion", { count: current.ahead, branch })
  });
  if (!snapshot.remotes.length) options.push({
    key: "publish",
    icon: Cloud,
    label: t("publishRepository"),
    question: t("publishRepositoryQuestion")
  });
  if (base && !base.mergedInto.includes(branch) && !snapshot.pending && !snapshot.isDirty) options.push({
    key: "merge",
    icon: GitMerge,
    label: t("mergeBranchTo", { name: base.name, target: branch }),
    dialog: { operation: "merge", title: t("mergeBranch"), label: t("branchToMerge"), value: base.name }
  });
  if (base) options.push({
    key: "compare",
    icon: GitBranch,
    label: t("compareBranches", { branch, base: base.name }),
    question: t("compareBranchesQuestion", { branch, base: base.name })
  });
  options.push({
    key: "cleanup",
    icon: Trash2,
    label: t("findDeletableBranches"),
    question: t("findDeletableBranchesQuestion")
  });
  options.push({
    key: "authors",
    icon: UserRound,
    label: t("recentAuthors"),
    question: t("recentAuthorsQuestion")
  });
  options.push({
    key: "review",
    icon: Sparkles,
    label: t("reviewRepository"),
    question: t("reviewRepositoryQuestion", { branch })
  });

  return options.slice(0, 2);
}

export default function App() {
  const [locale, setLocaleState] = useState<Locale>(readLocale);
  const t = useMemo(() => translate(locale), [locale]);
  const setLocale = (next: Locale) => { setLocaleState(next); writeLocale(next); };
  const [projects, setProjects] = useState<ProjectTab[]>([]);
  /** Saved projects that could not be opened. They keep their tab and their saved place until removed explicitly. */
  const [unavailable, setUnavailable] = useState<UnavailableProject[]>([]);
  /** The saved order of the workspace, so a project that is back, or found elsewhere, keeps its place. */
  const [workspaceOrder, setWorkspaceOrder] = useState<string[]>([]);
  const [draggedTab, setDraggedTab] = useState<string>();
  // Native drag events can arrive before React renders the drag-start update.
  const draggedTabPath = useRef<string | undefined>(undefined);
  const [tabDrop, setTabDrop] = useState<{ path: string; side: "before" | "after" }>();
  /** The unavailable project being retried or located, so its buttons wait for the answer. */
  const [recoveringPath, setRecoveringPath] = useState<string>();
  const [locateNotice, setLocateNotice] = useState<{ path: string; notice: LocateNotice }>();
  const [activeId, setActiveId] = useState<string>();
  const [selectedBranch, setSelectedBranch] = useState<string>();
  const [commitFilter, setCommitFilter] = useState("");
  const [request, setRequest] = useState("");
  const [conversations, setConversations] = useState<Record<string, ConversationTurn[]>>({});
  const [refreshingPath, setRefreshingPath] = useState<string>();
  /** Which toolbar button started the check in flight, so only that one spins. */
  const [refreshKind, setRefreshKind] = useState<"refresh" | "fetch">("refresh");
  const [activity, setActivity] = useState<ActivityItem[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [config, setConfig] = useState<LlmConfig>({ provider: "openai", model: recommendedModel, configured: false, secureStorage: true });
  /** What the details pane is about: the uncommitted work, or one commit picked in the graph. */
  const [focus, setFocus] = useState<GraphFocus>();
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("details");
  const [graphCommits, setGraphCommits] = useState<Commit[]>([]);
  const [jumpTo, setJumpTo] = useState<{ hash: string; at: number }>();
  const [modalCommit, setModalCommit] = useState<{ commit: Commit; file?: FileChange }>();
  const [menu, setMenu] = useState<MenuTarget>();
  const [sidebarHidden, setSidebarHidden] = useState(readSidebarHidden);
  const [selectedFile, setSelectedFile] = useState<FileChange>();
  const [proposal, setProposal] = useState<ConflictProposal>();
  /** How the last attempt to apply the open proposal went, when it did not settle everything. */
  const [proposalResult, setProposalResult] = useState<ConflictApplyResult>();
  const [applyingResolution, setApplyingResolution] = useState(false);
  const [resolving, setResolving] = useState(false);
  /** The guided resolver: every conflict explained from the repository, decided file by file without any assistant. */
  const [guide, setGuide] = useState<ConflictGuide>();
  const [guideResult, setGuideResult] = useState<ConflictChoiceResult>();
  const [guideBusy, setGuideBusy] = useState(false);
  const [syncDialog, setSyncDialog] = useState<{ path: string; ref?: string; name?: string }>();
  const [inputDialog, setInputDialog] = useState<InputDialog>();
  const [setup, setSetup] = useState<SetupState>();
  const [identityDialog, setIdentityDialog] = useState<IdentityDialog>();
  /** Bumped after every Git action, so the readiness checks read again what an action may have changed. */
  const [readinessEpoch, setReadinessEpoch] = useState(0);
  /** The disclosure on screen. `resolve` answers a request that is waiting for the person's decision. */
  const [practiceBusy, setPracticeBusy] = useState(false);
  const [shareReview, setShareReview] = useState<{path:string;head:string}>();
  const [switchWork, setSwitchWork] = useState<{ path: string; target: string }>();
  const [worktreesPath, setWorktreesPath] = useState<string>();
  const [historyPath, setHistoryPath] = useState<string>();
  const [sharingDialog, setSharingDialog] = useState<{ preview: AiSharingPreview; paths?: string[]; resolve?: (accepted: boolean) => void }>();
  /** Repositories the person already agreed to share with the assistant, so the question is not asked again. */
  const sharingAcknowledged = useRef(new Map<string, AiSharingScope>());
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const [panes, setPanes] = useState<PaneWidths | undefined>(readPaneWidths);
  /** Counts every deliberate snapshot update, so a slower background read never overwrites a newer one. */
  const snapshotWrites = useRef(0);
  const syncing = useRef(false);
  const syncFailedFor = useRef<string>(undefined);
  /** When each repository last asked its remote, whether or not the remote answered. */
  const fetchAttempts = useRef(new Map<string, number>());
  const fetchFailedFor = useRef<string>(undefined);
  const activitySequence = useRef(0);
  const conversationSequence = useRef(0);
  const workspaceRestored = useRef(false);
  const conversationEnd = useRef<HTMLDivElement>(null);
  const layoutRef = useRef<HTMLElement>(null);

  useEffect(() => { document.documentElement.lang = locale; }, [locale]);

  const active = projects.find((project) => project.id === activeId);
  const activeUnavailable = active ? undefined : unavailable.find((project) => project.path === activeId);
  const snapshot = active?.snapshot;
  const tabs = useMemo<WorkspaceTab[]>(() => {
    const all: WorkspaceTab[] = [
      ...projects.map((project) => ({ id: project.id, path: project.snapshot.path, name: project.snapshot.name })),
      ...unavailable.map((project) => ({ id: project.path, path: project.path, name: project.name, unavailable: project }))
    ];
    const rank = (path: string) => { const index = workspaceOrder.indexOf(path); return index < 0 ? Number.MAX_SAFE_INTEGER : index; };
    return all.map((tab, index) => ({ tab, index })).sort((a, b) => rank(a.tab.path) - rank(b.tab.path) || a.index - b.index).map(({ tab }) => tab);
  }, [projects, unavailable, workspaceOrder]);
  const tabOverflow = useTabOverflow(activeId, JSON.stringify(tabs.map(tab => [tab.id, tab.name])));
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  // Git and the commit author, read on this computer for the project on screen (or for this computer alone on Welcome).
  const readiness = useReadiness(snapshot?.path, { key: `${readinessEpoch}:${snapshot?.head ?? ""}`, enabled: workspaceReady });
  const conversation = snapshot ? conversations[snapshot.path] ?? [] : [];
  const planning = conversation.some((turn) => turn.status === "loading" || turn.status === "executing");
  // A hidden branch panel gives its column to the graph; its saved width waits for it to come back.
  const paneStyle = panes || sidebarHidden
    ? { ...(panes ? { "--sidebar-w": `${panes.sidebar}px`, "--inspector-w": `${panes.inspector}px` } : {}), ...(sidebarHidden ? { "--sidebar-w": "0px" } : {}) } as CSSProperties
    : undefined;
  const toggleSidebar = (hidden: boolean) => {
    setSidebarHidden(hidden);
    try { localStorage.setItem(sidebarStorageKey, hidden ? "hidden" : "shown"); } catch { /* a view preference only */ }
  };

  // Adopt whatever widths the stylesheet chose for this window, so the handles start on the real borders.
  useLayoutEffect(() => {
    if (panes || sidebarHidden || !layoutRef.current) return;
    const columns = getComputedStyle(layoutRef.current).gridTemplateColumns.split(" ").map(Number.parseFloat);
    if (columns.length === 3 && columns.every(Number.isFinite)) setPanes({ sidebar: columns[0], inspector: columns[2] });
  }, [panes, snapshot, workspaceReady, config.configured, sidebarHidden]);

  useEffect(() => {
    if (panes) try { localStorage.setItem(paneStorageKey, JSON.stringify(panes)); } catch { /* a full quota must not break resizing */ }
  }, [panes]);

  /**
   * Widths saved on a wide screen may not fit a narrower window, so they are pulled back inside the
   * available room on mount and whenever the window changes size. Unchanged widths keep the same
   * object, so a resize that needs no correction costs no render.
   */
  useEffect(() => {
    const reclamp = () => {
      const total = availableWidth();
      if (!total) return;
      setPanes((current) => {
        if (!current) return current;
        const next = clampPanes(current, total);
        return next.sidebar === current.sidebar && next.inspector === current.inspector ? current : next;
      });
    };
    reclamp();
    window.addEventListener("resize", reclamp);
    return () => window.removeEventListener("resize", reclamp);
  }, [snapshot, panes]);

  /**
   * The room the three columns have to share. Measured on the container, never on the grid itself:
   * a grid whose columns already overflow reports its own stretched width and would confirm any size.
   */
  const availableWidth = () => layoutRef.current?.parentElement?.clientWidth ?? 0;

  const resizePane = (edge: keyof PaneWidths, width: number) => {
    const total = availableWidth();
    setPanes((current) => current && clampPanes({ ...current, [edge]: width }, total));
  };

  const startResize = (edge: keyof PaneWidths) => (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!panes || event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    const startX = event.clientX;
    const startWidth = panes[edge];
    handle.setPointerCapture(event.pointerId);
    // The sidebar grows to the right, the inspector to the left, so their deltas have opposite signs.
    const move = (moveEvent: PointerEvent) => resizePane(edge, startWidth + (edge === "sidebar" ? moveEvent.clientX - startX : startX - moveEvent.clientX));
    const stop = () => {
      handle.releasePointerCapture(event.pointerId);
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", stop);
      handle.removeEventListener("pointercancel", stop);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", stop);
    handle.addEventListener("pointercancel", stop);
  };

  const nudgePane = (edge: keyof PaneWidths, delta: number) => { if (panes) resizePane(edge, panes[edge] + delta); };
  const resetPane = (edge: keyof PaneWidths) => resizePane(edge, defaultPanes[edge]);

  useEffect(() => {
    window.gitcat.getLlmConfig().then(setConfig).catch((error) => {
      notify({ message: error instanceof Error ? error.message : t("fallbackReadConfig"), tone: "error" });
    });
    window.gitcat.restoreWorkspace().then((workspace) => {
      const loadedAt = new Date().toISOString();
      const restored = workspace.projects.map((project) => ({ id: project.path, snapshot: project, loadedAt }));
      const missing = workspace.unavailable ?? [];
      setProjects(restored);
      setUnavailable(missing);
      setWorkspaceOrder(workspace.order ?? [...restored.map((project) => project.snapshot.path), ...missing.map((project) => project.path)]);
      // The project that was in front stays in front, even when it has to explain why it cannot open.
      setActiveId(restored.find((project) => project.snapshot.path === workspace.activePath)?.id
        ?? missing.find((project) => project.path === workspace.activePath)?.path
        ?? restored[0]?.id ?? missing[0]?.path);
    }).catch((error) => {
      notify({ message: error instanceof Error ? error.message : t("fallbackRestoreProjects"), tone: "error" });
    }).finally(() => {
      workspaceRestored.current = true;
      setWorkspaceReady(true);
    });
  }, []);

  useEffect(() => {
    if (!workspaceRestored.current || !workspaceReady) return;
    const paths = tabs.map((tab) => tab.path);
    const activePath = tabs.find((tab) => tab.id === activeId)?.path;
    window.gitcat.saveWorkspace(paths, activePath).catch((error) => {
      notify({ message: error instanceof Error ? error.message : t("fallbackSaveWorkspace"), tone: "error" });
    });
  }, [tabs, activeId, workspaceReady, t]);


  useEffect(() => {
    setRequest("");
    setSelectedBranch(undefined);
    setCommitFilter("");
    setFocus(undefined);
    setMenu(undefined);
    setInspectorTab("details");
    setGraphCommits([]);
  }, [activeId, snapshot?.path]);

  useEffect(() => {
    conversationEnd.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [conversation]);

  const dismissActivity = (id: number) => {
    setActivity((items) => items.filter((item) => item.id !== id));
  };

  const addActivity = (item: Omit<ActivityItem, "id">) => {
    const id = ++activitySequence.current;
    setActivity((items) => addNotification(items, { ...item, id }));
  };

  const notify = ({ message, tone }: { message: string; tone: "success" | "error" }) => {
    addActivity({ label: t(tone === "error" ? "gitNeedsAttention" : "notificationDone"), detail: message, tone: tone === "error" ? "warning" : "success" });
  };

  const dismissAllActivity = () => {
    setActivity([]);
  };

  /** Settings open on the connection as it is now: a request since the last read may have failed or recovered. */
  const openSettings = () => {
    setSettingsOpen(true);
    window.gitcat.getLlmConfig().then(setConfig).catch(() => undefined);
  };

  /**
   * The name and email under review start from what Git uses now, with what this repository and the
   * global settings each hold, so the person sees what a change replaces before choosing where it goes.
   */
  const openIdentityDialog = async () => {
    const path = snapshot?.path;
    if (!path) return;
    let author: AuthorReadiness | undefined;
    try { author = (await window.gitcat.checkReadiness(path)).author; } catch { /* the dialog still works with empty fields */ }
    setIdentityDialog({ user: author?.name?.value ?? "", email: author?.email?.value ?? "", scope: "local", author });
  };

  const openHelpPage = (page: HelpPage) => {
    window.gitcat.openHelpPage(page).catch((error) => notify({ message: cleanError(error, t("fallbackGitAction")), tone: "error" }));
  };

  const readinessActions: ReadinessActions = {
    onSetIdentity: snapshot ? () => void openIdentityDialog() : undefined,
    onConnectRemote: snapshot ? () => setInputDialog({ operation: "add_remote", title: t("connectRemoteTitle"), label: t("remoteAddress"), value: "" }) : undefined,
    onOpenPage: openHelpPage
  };

  const updateSnapshot = (path: string, next: RepoSnapshot, fetched = false) => {
    snapshotWrites.current += 1;
    const now = new Date().toISOString();
    setProjects((items) => items.map((project) => {
      if (project.snapshot.path !== path) return project;
      const { remotes, remoteUrls } = project.snapshot;
      const sameRemotes = remotes.length === next.remotes.length && remotes.every((name) => remoteUrls[name] === next.remoteUrls[name] && next.remotes.includes(name));
      return { ...project, snapshot: next, loadedAt: now, fetchedAt: fetched ? now : sameRemotes ? project.fetchedAt : undefined };
    }));
  };

  /** Puts a project the main process validated and saved in front, in its existing tab when it has one. */
  const showProject = (next: RepoSnapshot, activity: { label: string; detail: string } = { label: t("projectOpen"), detail: next.name }) => {
    setSetup(undefined);
    addActivity({ ...activity, tone: "success" });
    const existing = projects.find((project) => project.snapshot.path === next.path);
    if (existing) { updateSnapshot(next.path, next); setActiveId(existing.id); return; }
    // A saved project that was unavailable and is opened again by hand comes back in its own tab.
    const returning = unavailable.some((project) => project.path === next.path);
    const id = returning ? next.path : `${next.path}-${Date.now()}`;
    if (returning) setUnavailable((items) => items.filter((project) => project.path !== next.path));
    setProjects((items) => [...items, { id, snapshot: next, loadedAt: new Date().toISOString() }]);
    setActiveId(id);
  };

  /** Worktree navigation stays in the repository's tab and preserves each folder's own work. */
  const showWorktree = (next: RepoSnapshot, source = snapshot?.path) => {
    const existing = projects.find(project => project.snapshot.path === next.path);
    if (existing) { updateSnapshot(next.path, next); setActiveId(existing.id); return; }
    snapshotWrites.current += 1;
    setProjects(items => items.map(project => project.snapshot.path === source
      ? { ...project, snapshot: next, loadedAt: new Date().toISOString(), fetchedAt: undefined } : project));
    setFocus(undefined);
    setSelectedBranch(undefined);
  };

  const openWorktree = async (target: string) => {
    if (!snapshot || planning) return;
    const source = snapshot.path;
    try { showWorktree(await window.gitcat.openWorktree(source, target, locale), source); }
    catch (error) {
      notify({ message: cleanError(error, t("worktreeOpenFailed")), tone: "error" });
      await refreshProject(source, false);
    }
  };

  /** A folder that is not a project yet, or sits inside one, is explained and waits for the person's choice. */
  const handleSelection = (result: ProjectSelectResult, changed = false) => {
    switch (result.status) {
      case "canceled": return;
      case "opened":
        showProject(result.project, result.alreadyTracked ? { label: t("projectOpen"), detail: t("alreadyTracked", { name: result.project.name }) } : undefined);
        return;
      case "not_repository": setSetup({ kind: "track", setupId: result.setupId, preview: result.preview, intent: result.intent, changed }); return;
      case "inside_repository": setSetup({ kind: "parent", setupId: result.setupId, path: result.path, root: result.root, rootName: result.rootName }); return;
      case "invalid": setSetup({ kind: "invalid", path: result.path, problem: result.problem, detail: result.detail });
    }
  };

  const openProject = async (intent: "open" | "track" = "open") => {
    try {
      const labels = intent === "track" ? { title: t("trackDialogTitle"), button: t("trackDialogButton") } : { title: t("openDialogTitle"), button: t("openDialogButton") };
      handleSelection(await window.gitcat.selectProject(intent, labels));
    } catch (error) {
      notify({ message: cleanError(error, t("fallbackOpenProject")), tone: "error" });
    }
  };

  /** Runs the preview the person confirmed. The main process checks the folder again and writes nothing if it changed. */
  const startTracking = async () => {
    if (setup?.kind !== "track" || setup.busy) return;
    const current = setup;
    setSetup({ ...current, busy: true, error: undefined });
    try {
      const result = await window.gitcat.startTracking(current.setupId);
      if (result.status === "started") {
        showProject(result.project, { label: t("trackStarted", { name: result.project.name }), detail: t("trackStartedDetail") });
      } else if (result.status === "changed") {
        if (result.result.status === "canceled") setSetup(undefined);
        else handleSelection(result.result, true);
      } else setSetup({ ...current, busy: false, failure: { detail: result.detail, cleaned: result.cleaned } });
    } catch (error) {
      setSetup({ ...current, busy: false, error: cleanError(error, t("fallbackOpenProject")) });
    }
  };

  const openParentProject = async () => {
    if (setup?.kind !== "parent" || setup.busy) return;
    const current = setup;
    setSetup({ ...current, busy: true, error: undefined });
    try {
      handleSelection(await window.gitcat.openParentProject(current.setupId));
    } catch (error) {
      setSetup({ ...current, busy: false, error: cleanError(error, t("fallbackOpenProject")) });
    }
  };

  const closeProject = (id: string) => {
    const index = tabs.findIndex((tab) => tab.id === id);
    const remaining = tabs.filter((tab) => tab.id !== id);
    if (activeId === id) setActiveId(remaining[Math.min(index, remaining.length - 1)]?.id);
    setProjects((items) => items.filter((project) => project.id !== id));
    setUnavailable((items) => items.filter((project) => project.path !== id));
    if (locateNotice?.path === id) setLocateNotice(undefined);
  };

  const clearTabDrag = () => { draggedTabPath.current = undefined; setDraggedTab(undefined); setTabDrop(undefined); };
  const tabDropAt = (strip: HTMLElement, clientX: number, atEnd = false): { path: string; side: "before" | "after" } | undefined => {
    const elements = [...strip.querySelectorAll<HTMLElement>(".window-tab")];
    const index = atEnd ? -1 : elements.findIndex((element) => {
      const bounds = element.getBoundingClientRect();
      return clientX < bounds.left + bounds.width / 2;
    });
    const tab = tabs[index < 0 ? tabs.length - 1 : index];
    return tab ? { path: tab.path, side: index < 0 ? "after" : "before" } : undefined;
  };
  const moveTab = (source: string, target: string, side: "before" | "after") => {
    const paths = tabs.map((tab) => tab.path);
    const next = reorderWorkspacePaths(paths, source, target, side);
    if (next !== paths) setWorkspaceOrder(next);
  };

  /** Asks again whether an unavailable project can be opened. A project that is back keeps its tab and its place. */
  const retryUnavailable = async (project: UnavailableProject) => {
    if (recoveringPath) return;
    setRecoveringPath(project.path);
    setLocateNotice(undefined);
    try {
      const outcome = await window.gitcat.retryProject(project.path);
      if ("project" in outcome) {
        const next = outcome.project;
        setUnavailable((items) => items.filter((item) => item.path !== project.path));
        setWorkspaceOrder((order) => order.map((path) => path === project.path ? next.path : path));
        setProjects((items) => [...items.filter((item) => item.snapshot.path !== next.path), { id: project.path, snapshot: next, loadedAt: new Date().toISOString() }]);
        addActivity({ label: t("projectOpen"), detail: t("projectRecovered", { name: next.name }), tone: "success" });
      } else {
        setUnavailable((items) => items.map((item) => item.path === project.path ? outcome.unavailable : item));
        addActivity({ label: t("gitNeedsAttention"), detail: t("stillUnavailable", { name: project.name, reason: t(unavailableReasonKeys[outcome.unavailable.reason].short) }), tone: "warning" });
      }
    } catch (error) {
      notify({ message: cleanError(error, t("fallbackRetryProject")), tone: "error" });
    } finally { setRecoveringPath(undefined); }
  };

  /** Takes a validated new location in place of the unavailable entry, moving view choices only when it is that project. */
  const adoptLocation = (from: string, result: Extract<ProjectLocateResult, { status: "relocated" }>) => {
    const next = result.project;
    if (result.carriedOver) moveRepositoryViewState(from, next.path);
    const existing = projects.find((project) => project.snapshot.path === next.path);
    // The folder may also be another saved entry that was waiting; it is the same project now, listed once.
    setUnavailable((items) => items.filter((item) => item.path !== from && item.path !== next.path));
    setLocateNotice(undefined);
    if (existing) {
      // The folder was already open in another tab: that tab is the project, and the old entry goes.
      updateSnapshot(next.path, next);
      setWorkspaceOrder((order) => order.filter((path) => path !== from));
      if (activeId === from) setActiveId(existing.id);
    } else {
      setWorkspaceOrder((order) => order.map((path) => path === from ? next.path : path));
      setProjects((items) => [...items, { id: from, snapshot: next, loadedAt: new Date().toISOString() }]);
    }
    addActivity({ label: t("projectOpen"), detail: t(result.carriedOver ? "projectRelocated" : "projectRelocatedFresh", { name: next.name, path: next.path }), tone: "success" });
  };

  const handleLocateResult = (from: string, result: ProjectLocateResult) => {
    if (result.status === "canceled") return;
    if (result.status === "relocated") adoptLocation(from, result);
    else setLocateNotice({ path: from, notice: result.status === "invalid" ? { kind: "invalid", result } : { kind: "confirm", result } });
  };

  /** Lets the person point at the folder's new place. The main process checks it is a repository before anything changes. */
  const locateUnavailable = async (project: UnavailableProject) => {
    if (recoveringPath) return;
    setRecoveringPath(project.path);
    setLocateNotice(undefined);
    try {
      handleLocateResult(project.path, await window.gitcat.locateProject(project.path, { title: t("locateDialogTitle", { name: project.name }), button: t("locateDialogButton") }));
    } catch (error) {
      notify({ message: cleanError(error, t("fallbackLocateProject")), tone: "error" });
    } finally { setRecoveringPath(undefined); }
  };

  const confirmLocation = async (from: string, candidateId: string) => {
    if (recoveringPath) return;
    setRecoveringPath(from);
    setLocateNotice(undefined);
    try {
      handleLocateResult(from, await window.gitcat.confirmLocateProject(candidateId));
    } catch {
      notify({ message: t("locateExpired"), tone: "error" });
    } finally { setRecoveringPath(undefined); }
  };

  /**
   * The Refresh button: "am I up to date?". It reads this computer's copy first, so the answer never waits
   * on the network, then asks the remote for news. Neither step changes a branch or a file. When the
   * remote cannot be reached, the local view is still current and the assistant is asked for a way on.
   *
   * The Fetch button is the same check without the local read first. Refresh already covers it, but
   * people who know Git look for Fetch by name, and a missing verb reads as a missing ability.
   */
  const refreshEverything = async (kind: "refresh" | "fetch" = "refresh") => {
    const path = snapshot?.path;
    if (!path || !snapshot || refreshingPath) return;
    setRefreshingPath(path);
    setRefreshKind(kind);
    let failure: string | undefined;
    try {
      const local = kind === "fetch" ? snapshot : await window.gitcat.getSnapshot(path);
      if (kind === "refresh") updateSnapshot(path, local);
      if (!local.remotes.length) {
        addActivity({ label: t("stateUpdated"), detail: t("refreshedLocal", { branch: local.currentBranch }), tone: "neutral" });
        return;
      }
      fetchAttempts.current.set(path, Date.now());
      try {
        const next = await window.gitcat.fetchRemotes(path);
        updateSnapshot(path, next, true);
        fetchFailedFor.current = undefined;
        addActivity({ label: t("stateUpdated"), detail: t("refreshedRemote", { branch: next.currentBranch, remote: remoteLabel(next, t) }), tone: "neutral" });
      } catch (error) {
        failure = cleanError(error, t("fallbackFetch"));
        addActivity({ label: t("remoteUnreachable"), detail: t("remoteUnreachableDetail", { remote: remoteLabel(local, t), reason: failure }), tone: "warning" });
      }
    } catch (error) {
      notify({ message: cleanError(error, t("fallbackRefresh")), tone: "error" });
    } finally { setRefreshingPath(undefined); }
    // Recovery never waits on the assistant: the facts are read locally, and the assistant is only asked when configured.
    if (failure) await recoverFrom(path, {
      command: "git fetch --all --prune",
      summary: t("checkRemote"),
      error: failure,
      skipped: [],
      stage: "execute"
    });
  };

  const refreshProject = async (path = snapshot?.path, announce = true) => {
    if (!path || refreshingPath) return;
    setRefreshingPath(path);
    try {
      const next = await window.gitcat.getSnapshot(path);
      updateSnapshot(path, next);
      if (announce) addActivity({ label: t("stateUpdated"), detail: next.currentBranch, tone: "neutral" });
    } catch (error) {
      notify({ message: cleanError(error, t("fallbackRefresh")), tone: "error" });
    } finally { setRefreshingPath(undefined); }
  };

  /**
   * A quiet re-read of the repository on screen, so work done in a terminal, an editor or another
   * tool shows up without pressing Refresh. It waits while GitCat itself is reading or changing the
   * repository, and a failure is reported once rather than on every attempt.
   */
  const syncActive = async () => {
    const path = snapshotRef.current?.path;
    if (!path || syncing.current || refreshingPath || planning || resolving) return;
    syncing.current = true;
    const writes = snapshotWrites.current;
    const adopt = (next: RepoSnapshot, fetched = false) => {
      const at = new Date().toISOString();
      setProjects((items) => items.map((project) => project.snapshot.path === path ? refreshedProject(project, next, at, fetched ? at : undefined) : project));
    };
    try {
      const local = await window.gitcat.getSnapshot(path);
      if (snapshotWrites.current !== writes) return;
      adopt(local);
      syncFailedFor.current = undefined;
      const now = Date.now();
      if (!backgroundFetchDue({ hasRemote: local.remotes.length > 0, awaitingDecision, lastAttempt: fetchAttempts.current.get(path), now })) return;
      fetchAttempts.current.set(path, now);
      let next: RepoSnapshot;
      try { next = await window.gitcat.fetchRemotes(path); } catch (error) {
        // Offline or signed out: the local view stays current, and one notice is enough until it recovers.
        if (fetchFailedFor.current !== path) addActivity({ label: t("remoteUnreachable"), detail: t("remoteUnreachableDetail", { remote: remoteLabel(local, t), reason: cleanError(error, t("fallbackFetch")) }), tone: "warning" });
        fetchFailedFor.current = path;
        return;
      }
      fetchFailedFor.current = undefined;
      if (snapshotWrites.current !== writes) return;
      adopt(next, true);
      if (next.stateId !== local.stateId) addActivity({ label: t("remoteHasNews"), detail: t("remoteHasNewsDetail", { remote: remoteLabel(next, t) }), tone: "neutral" });
    } catch (error) {
      if (syncFailedFor.current !== path) notify({ message: cleanError(error, t("fallbackRefresh")), tone: "error" });
      syncFailedFor.current = path;
    } finally { syncing.current = false; }
  };
  const syncActiveRef = useRef(syncActive);
  syncActiveRef.current = syncActive;

  // Opening a tab shows that repository as it is now, not as it was when the tab was last looked at.
  useEffect(() => { if (workspaceReady) void syncActiveRef.current(); }, [activeId, workspaceReady]);

  // While the window is showing, it keeps itself current; coming back to it reads straight away.
  useEffect(() => {
    const sync = () => void syncActiveRef.current();
    const tick = () => { if (document.visibilityState === "visible") sync(); };
    const timer = window.setInterval(tick, autoRefreshIntervalMs);
    window.addEventListener("focus", sync);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", sync);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);

  const updateTurn = (path: string, id: number, update: (turn: ConversationTurn) => ConversationTurn) => {
    setConversations((items) => ({
      ...items,
      [path]: (items[path] ?? []).map((turn) => turn.id === id ? update(turn) : turn)
    }));
  };

  /** A new turn brings the assistant forward, unless it only reports a gesture that explains itself. */
  const addTurn = (path: string, question: string, reveal = true) => {
    const turn: ConversationTurn = { id: ++conversationSequence.current, question, status: "loading" };
    setConversations((items) => ({ ...items, [path]: [...(items[path] ?? []), turn] }));
    if (reveal) setInspectorTab("assistant");
    return turn.id;
  };

  const conversationContext = (turns: ConversationTurn[]): ConversationMessage[] => turns.flatMap((turn) => {
    // Model-facing, so in English: what GitCat proved about a failure, never the raw output.
    if (turn.recovery && !turn.answer && !turn.plan) {
      const report = turn.recovery;
      return [{ role: "user" as const, content: turn.question }, { role: "assistant" as const, content: `GitCat classified the failure of "${report.failedSummary}" as ${report.kind}.${report.completed.length ? ` Completed: ${report.completed.join("; ")}.` : ""}${report.notRun.length ? ` Not run: ${report.notRun.join("; ")}.` : ""}${turn.kept ? " The user chose to leave it as it is." : ""}` }];
    }
    const response = (turn.private || turn.plan?.workingContextUsed ? privateOutputNote : undefined) ?? turn.answer ?? turn.error ?? turn.outcome ?? (turn.plan
      ? `${turn.plan.allowed ? t("planWord") : t("refusalWord")}: ${turn.plan.summary}. ${turn.plan.rationale}`
      : undefined);
    return response ? [{ role: "user" as const, content: turn.question }, { role: "assistant" as const, content: response }] : [];
  });

  const showPlan = async (question: string, loader: () => Promise<ActionPlan>, path = snapshot?.path,
    { review = false, reveal = true, localRecovery = false, saveSelected = false } = {}): Promise<ActionPlan | undefined> => {
    if (!path || planning) return undefined;
    const turnId = addTurn(path, question, reveal);
    try {
      const prepared = await loader();
      if (prepared.repoPath !== path) throw new Error(t("planOtherRepository"));
      // A delayed reply must never switch branches in a project the person left or saw change.
      const current = snapshotRef.current;
      const branchAction = ["checkout", "create_branch", "rename_branch"].includes(prepared.operation);
      const reviewBranch = branchAction && prepared.allowed && (current?.path !== path
        || current.stateId !== prepared.stateId || snapshot?.stateId !== prepared.stateId);
      const plan = reviewBranch ? { ...prepared, requiresConfirmation: true } : prepared;
      if (!reveal && !review && current?.path === path && (plan.requiresConfirmation || !plan.allowed) && !saveSelected) {
        setInspectorTab("assistant");
      }
      if (plan.answer) {
        updateTurn(path, turnId, (turn) => ({ ...turn, answer: plan.answer, answerDetails: plan.answerDetails, answerCommit: plan.answerCommit,
          private: plan.localAnswer || plan.workingContextUsed, withheld: plan.withheld, status: "completed" }));
        return plan;
      }
      const confirmedSave = saveSelected && plan.source === "guardrail" && Boolean(plan.selection && !plan.selection.target)
        && plan.steps.length === 1 && plan.steps[0].operation === "commit";
      if ((review || saveSelected && !confirmedSave) && plan.allowed && plan.requiresConfirmation && snapshotRef.current?.path === path) {
        delivery.setReview({ turnId, plan });
      }
      const unattended = plan.allowed && (!plan.requiresConfirmation || confirmedSave);
      updateTurn(path, turnId, (turn) => ({ ...turn, plan: confirmedSave ? { ...plan, requiresConfirmation: false } : plan, status: plan.allowed ? "ready" : "completed" }));
      if (!plan.allowed) addActivity({
        label: plan.kind === "question" ? t("assistantQuestion") : t("requestRejected"),
        detail: plan.summary,
        tone: plan.kind === "refusal" ? "warning" : "neutral"
      });
      // Immediate actions still use the issued plan, stale-state checks and activity history.
      if (unattended) await runPlan(turnId, plan);
      return plan;
    } catch (error) {
      const message = cleanError(error, t("fallbackPrepareAction"));
      if (message.includes("Operation stopped.")) {
        updateTurn(path, turnId, (turn) => ({ ...turn, outcome: t("operation_stopped"), status: "cancelled" }));
        return undefined;
      }
      updateTurn(path, turnId, (turn) => ({ ...turn, error: message, status: "error" }));
      if (localRecovery) notify({ message, tone: "error" });
      await recoverFrom(path, {
        command: question,
        summary: t("prepareRequestedAction"),
        error: message,
        skipped: [],
        stage: "prepare"
      }, localRecovery);
      return undefined;
    }
  };

  /** Asks the person on screen before the first request that would send this repository's content. */
  const askSharing = (preview: AiSharingPreview, paths?: string[]) => new Promise<boolean>((resolve) => setSharingDialog((open) => {
    // A request still waiting on an older disclosure is answered "not now" rather than left hanging.
    open?.resolve?.(false);
    return { preview, paths, resolve };
  }));

  /**
   * Whether a request may read this repository. The first time, the disclosure explains what would
   * leave the computer and lists the files; declining sends nothing and leaves every Git control working.
   */
  const ensureSharing = async (path: string, purpose: AiSharingPurpose, paths?: string[]) => {
    const accepted = sharingAcknowledged.current.get(path);
    if (accepted === "changes" || (accepted === "metadata" && (purpose === "planning" || purpose === "recovery"))) return true;
    try {
      const preview = await window.gitcat.getAiSharing(path, purpose, paths, locale);
      if (preview.acknowledged) { sharingAcknowledged.current.set(path, preview.scope); return true; }
      return await askSharing(preview, paths);
    } catch (error) {
      notify({ message: cleanError(error, t("fallbackSharing")), tone: "error" });
      return false;
    }
  };

  const openSharingReview = async () => {
    if (!snapshot) return;
    try {
      setSharingDialog({ preview: await window.gitcat.getAiSharing(snapshot.path, "working_changes", undefined, locale) });
    } catch (error) {
      notify({ message: cleanError(error, t("fallbackSharing")), tone: "error" });
    }
  };

  const closeSharing = () => {
    sharingDialog?.resolve?.(false);
    setSharingDialog(undefined);
  };

  const acceptSharing = async () => {
    if (!sharingDialog) return;
    const path = sharingDialog.preview.repoPath;
    const { scope } = sharingDialog.preview;
    await window.gitcat.acknowledgeAiSharing(path, scope);
    sharingAcknowledged.current.set(path, scope);
    sharingDialog.resolve?.(true);
    setSharingDialog(undefined);
  };

  const requestAssistantPlan = async (path: string, question: string, context: ConversationMessage[]) => {
    const plan = await window.gitcat.planAction(path, question, context, locale);
    if (!plan.workingChangesRequired || snapshotRef.current?.path !== path || !(await ensureSharing(path, "working_changes"))) return plan;
    return window.gitcat.planAction(path, question, context, locale, true);
  };

  const propose = async (text: string) => {
    if (!snapshot || !text.trim() || planning) return;
    const question = text.trim();
    const path = snapshot.path;
    const context = conversationContext(conversations[path] ?? []);
    setRequest("");
    // Declining keeps what was typed, so nothing the person wrote is lost.
    if (!(await ensureSharing(path, "planning"))) { setRequest(question); return; }
    const plan = await showPlan(question, () => requestAssistantPlan(path, question, context), path);
    if (plan && plan.stateId !== snapshot.stateId) await refreshProject(path, false);
    // When the assistant could not answer, what was typed comes back, unless something new was typed meanwhile.
    if (snapshotRef.current?.path === path && (!plan || plan.assistantUnavailable || plan.workingChangesRequired)) {
      setRequest((current) => current || question);
    }
  };

  const prepare = async (operation: Operation, args: Record<string, string> = {}, question?: string) => {
    if (!snapshot) return;
    if (operation === "pull") {
      const current = snapshot.branches.find(branch => branch.isCurrent);
      if (snapshot.currentBranch === "HEAD" || (current?.upstream && current.ahead > 0 && current.behind > 0)) {
        openSync(current?.upstream, current?.name);
        return;
      }
    }
    if (operation === "checkout") {
      try {
        const current = await window.gitcat.getSnapshot(snapshot.path);
        if (current.currentBranch === args.name) return;
        const folder = current.branches.find((branch) => branch.name === args.name)?.checkedOutIn;
        if (folder) { await openWorktree(folder); return; }
        if (current.isDirty) { setSwitchWork({ path: current.path, target: args.name }); return; }
      } catch (error) {
        await recoverFrom(snapshot.path, {
          command: `git switch ${args.name}`, summary: t("switchBranch", { name: args.name }),
          error: cleanError(error, t("branchSwitchFailed")), skipped: [], stage: "prepare"
        });
        return;
      }
    }
    const labels: Partial<Record<Operation, string>> = {
      sync_remote: t("syncRemote", { ref: args.ref }),
      stash_push: t("stashTitle"),
      stash_pop: t("stashPopTitle"),
      checkout: t("switchBranch", { name: args.name }),
      create_branch: args.from ? t("createNamedBranchFrom", { name: args.name, hash: args.from.slice(0, 7) }) : t("createNamedBranch", { name: args.name }),
      delete_branch: t("deleteNamedBranch", { name: args.name }),
      rename_branch: t("renameNamedBranch", { name: args.name, to: args.to }),
      fetch: t("updateRemoteRefs"),
      pull: t("pullCurrentBranch"),
      push: t("publishCurrentBranch"),
      merge: t("mergeNamedBranch", { name: args.name }),
      rebase: t("rebaseOnto", { name: args.onto }),
      abort_operation: t("abortHalfFinished"),
      continue_operation: t("continueOperation"),
      skip_operation: t("skipStuckCommit"),
      resolve_conflict: t("resolveConflictNamed", { path: args.path }),
      commit: t("createCommitNamed", { message: args.message ?? "" }),
      ignore_path: t("ignoreFutureChanges", { path: args.path ?? "" }),
      set_identity: t(args.scope === "global" ? "setIdentityQuestionGlobal" : "setIdentityQuestion", { user: args.user ?? "", email: args.email ?? "" }),
      add_remote: t("connectRemoteQuestion", { url: args.url ?? "" }),
      github_create_repo: t("createPrivateRepo", { owner: args.owner, name: args.name, host: args.host })
    };
    const path = snapshot.path;
    await showPlan(question ?? labels[operation] ?? t("prepareGitOperation"), async () => {
      try {
        return await window.gitcat.prepareOperation(path, operation, args, locale);
      } finally {
        // Remote preparation fetches before binding the plan; show those same facts during review.
        if (operation === "sync_remote") await refreshProject(path, false);
      }
    }, path, { reveal: false, localRecovery: snapshot.pending?.kind === "revert" && ["abort_operation", "continue_operation", "skip_operation"].includes(operation) });
  };

  const openSync = (ref?: string, name?: string) => {
    if (snapshot) setSyncDialog({ path: snapshot.path, ref, name });
  };

  const prepareMergeToDefault = async (name: string) => {
    if (!snapshot?.defaultBranch) return;
    const path = snapshot.path;
    const target = snapshot.defaultBranch;
    const question = t("mergeQuestion", { name, target });
    // A clean branch can use the verified direct path. Once the working tree is dirty, the model must
    // decide whether those changes belong to this branch and, if so, place a commit before the merge.
    const context = conversationContext(conversations[path] ?? []);
    if (snapshot.isDirty && !(await ensureSharing(path, "planning"))) return;
    await showPlan(question, snapshot.isDirty
      ? () => requestAssistantPlan(path, question, context)
      : () => window.gitcat.prepareMergeToDefault(path, name, locale), path);
  };

  const applyPlan = async (turnId: number, plan: ActionPlan) => {
    if (!plan.allowed || planning) return;
    await runPlan(turnId, plan);
  };

  /**
   * How to carry on from where the repository actually is. GitCat first reads the repository again and
   * explains the failure from facts: what completed, what failed, what never ran, what is still safe
   * and which ways on this state supports. That part never needs the assistant. The assistant is asked
   * automatically only when its own plan left a decision open. A direct Git action offers help on
   * the recovery card, so the locally verified options are available immediately.
   */
  const recoverFrom = async (path: string, failure: ExecutionFailure, localRecovery = false, fromAssistant = false) => {
    const turnId = addTurn(path, t("actionQuestion"));
    let report: RecoveryReport | undefined;
    try {
      report = await window.gitcat.describeFailure(path, failure);
      if (report.repoPath !== path) throw new Error(t("planOtherRepository"));
      const described = report;
      updateTurn(path, turnId, (turn) => ({ ...turn, recovery: described, recoveryPlanId: failure.planId,
        recoveryFailure: localRecovery ? undefined : failure, localRecovery, status: "completed" }));
    } catch {
      updateTurn(path, turnId, (turn) => ({ ...turn, error: t("recoveryDescribeFailed"), status: "error" }));
    }
    if (fromAssistant && !localRecovery && (!report || report.needsJudgment)) await consultRecovery(path, turnId, failure);
  };

  const consultRecovery = async (path: string, turnId: number, failure: ExecutionFailure) => {
    if (!config.configured) {
      updateTurn(path, turnId, (turn) => ({ ...turn, assistant: "not_configured" }));
      return;
    }
    updateTurn(path, turnId, (turn) => ({ ...turn, assistant: "consulting" }));
    if (!(await ensureSharing(path, "recovery"))) {
      updateTurn(path, turnId, (turn) => turn.recovery ? { ...turn, assistant: "not_shared" }
        : { ...turn, assistant: undefined, answer: t("recoveryNotShared"), status: "completed" });
      return;
    }
    try {
      const context = conversationContext(conversations[path] ?? []);
      const plan = await window.gitcat.planRecovery(path, failure, context, locale);
      if (plan.repoPath !== path) throw new Error(t("planOtherRepository"));
      if (plan.steps.some(step => step.operation === "sync_remote")) await refreshProject(path, false);
      if (plan.assistantUnavailable) {
        const reason = plan.assistantUnavailable;
        updateTurn(path, turnId, (turn) => turn.recovery ? { ...turn, assistant: reason } : { ...turn, assistant: reason, error: plan.rationale, status: "error" });
        return;
      }
      if (plan.answer) {
        updateTurn(path, turnId, (turn) => ({ ...turn, assistant: undefined, answer: plan.answer, answerDetails: plan.answerDetails, answerCommit: plan.answerCommit,
          private: plan.localAnswer || plan.workingContextUsed, withheld: plan.withheld, status: "completed" }));
        return;
      }
      // Never unattended: a way out of a half-finished operation is always the user's call.
      updateTurn(path, turnId, (turn) => ({ ...turn, assistant: undefined }));
      updateTurn(path, turnId, (turn) => ({ ...turn,
        plan: plan.allowed ? { ...plan, requiresConfirmation: true } : plan, status: plan.allowed ? "ready" : "completed" }));
    } catch (error) {
      updateTurn(path, turnId, (turn) => turn.recovery
        ? { ...turn, assistant: "error" }
        : { ...turn, assistant: undefined, error: cleanError(error, t("fallbackRecovery")), status: "error" });
    }
  };

  /**
   * A way on from a recovery card. Each one is an existing, safe path: a re-read, a view, or an
   * allow-listed operation prepared and confirmed like any other. Nothing here runs a change by itself.
   */
  const runRecoveryAction = async (turnId: number, turn: ConversationTurn, action: RecoveryAction) => {
    if (!snapshot || planning || !turn.recovery || turn.resumed) return;
    const path = turn.recovery.repoPath;
    if (path !== snapshot.path) return;
    const facts = turn.recovery.facts;
    switch (action.kind) {
      case "choose_sync": openSync(action.args?.ref, action.args?.name); return;
      case "refresh": await refreshProject(path); return;
      case "retry":
        if (turn.recoveryPlanId) {
          const planId = turn.recoveryPlanId;
          await showPlan(t("recoveryRetryQuestion"), async () => {
            try { return await window.gitcat.prepareRetry(path, planId, locale); }
            finally { await refreshProject(path, false); }
          }, path, { localRecovery: turn.localRecovery });
        }
        return;
      case "inspect_changes": setFocus({ kind: "wip" }); setInspectorTab("details"); return;
      case "configure_identity": await openIdentityDialog(); return;
      case "configure_remote": setInputDialog({ operation: "add_remote", title: t("connectRemoteTitle"), label: t("remoteAddress"), value: "" }); return;
      case "review_remotes": openSettings(); return;
      // The guided resolver works without the assistant; a draft from it stays one optional button inside.
      case "resolve_conflicts": await openGuide(); return;
      case "keep": updateTurn(path, turnId, (item) => ({ ...item, kept: true })); return;
      case "prepare":
        if (action.operation) await prepare(action.operation, action.args ?? {}, recoveryActionLabel(action, facts, t, config.configured));
        return;
    }
  };

  /** Asks the model to draft every conflicted file. Nothing is written until the user accepts it. */
  const resolveConflicts = async () => {
    if (!snapshot || resolving) return;
    if (!(await ensureSharing(snapshot.path, "conflicts"))) return;
    setResolving(true);
    setProposal(undefined);
    setProposalResult(undefined);
    try {
      setProposal(await window.gitcat.proposeConflictResolution(snapshot.path, locale));
    } catch (error) {
      notify({ message: cleanError(error, t("fallbackProposeResolution")), tone: "error" });
    } finally { setResolving(false); }
  };

  const closeProposal = () => {
    setProposal(undefined); setProposalResult(undefined);
    // Back to the guide it was asked from, read again: the draft may have settled some files.
    if (guide) void openGuide();
  };

  /** Reads every open conflict from the repository. Nothing is sent anywhere and nothing is written. */
  const openGuide = async (keepResult = false) => {
    const path = snapshotRef.current?.path;
    if (!path) return;
    setGuideBusy(true);
    if (!keepResult) setGuideResult(undefined);
    try {
      const next = await window.gitcat.describeConflicts(path, locale);
      if (next.repoPath !== path) throw new Error(t("planOtherRepository"));
      setGuide(next);
    } catch (error) {
      // Nothing left to decide (the operation finished elsewhere) is not an error worth a dialog.
      setGuide(undefined);
      notify({ message: cleanError(error, t("fallbackReadConflicts")), tone: "error" });
      await refreshProject(path, false);
    } finally { setGuideBusy(false); }
  };

  const closeGuide = () => { setGuide(undefined); setGuideResult(undefined); };

  /**
   * Sends the guide id and the explicit per-file choices; the main process checks them against the
   * repository before writing anything. Whatever happened, the conflicts are read again, so the next
   * decision is made on what is there now, and the outcome of each file stays on screen.
   */
  const applyGuideChoices = async (choices: ConflictChoiceRequest[]) => {
    if (!snapshot || !guide || !choices.length || guideBusy) return;
    const path = snapshot.path;
    let shouldReopen = true;
    setGuideBusy(true);
    try {
      const result = await window.gitcat.chooseConflictResolutions(path, guide.id, choices, locale);
      if (!result.snapshotStale) updateSnapshot(path, result.snapshot);
      else shouldReopen = false;
      setGuideResult(result);
      if (result.historyWarning) addActivity({ label: t("activityHistoryWarning"), detail: t("conflictHistoryWarning"), tone: "warning" });
      if (result.postActionIssue && result.postActionIssue.kind !== "history_write") {
        addActivity({ label: t("gitNeedsAttention"), detail: result.postActionIssue.detail, tone: "warning" });
      }
      const applied = result.outcomes.filter((outcome) => outcome.status === "applied");
      // Conflicts left by something other than a merge, rebase, cherry-pick or revert end here, with nothing to continue.
      if (!result.snapshotStale && !result.snapshot.pending && !result.snapshot.conflicts.length) {
        if (applied.length) addActivity({ label: t("conflictsResolved"), detail: counted(t, applied.length, "file", "files"), tone: "success" });
        closeGuide();
        return;
      }
      if (applied.length) {
        addActivity({ label: t(result.complete ? "conflictsResolved" : "conflictsPartlyResolved"), detail: counted(t, applied.length, "file", "files"), tone: result.complete ? "success" : "warning" });
      }
    } catch (error) {
      notify({ message: cleanError(error, t("fallbackChooseConflicts")), tone: "error" });
    } finally { setGuideBusy(false); }
    if (shouldReopen) await openGuide(true);
  };

  const openConflictFile = async (file: string) => {
    if (!snapshot) return;
    try {
      const how = await window.gitcat.openConflictFile(snapshot.path, file, locale);
      if (how === "revealed") notify({ message: t("conflictFileRevealed", { path: file }), tone: "success" });
    } catch (error) {
      notify({ message: cleanError(error, t("fallbackOpenFile")), tone: "error" });
    }
  };

  /**
   * Sends only the proposal id and the accepted paths: the reviewed content stays in the main process,
   * which checks it against the repository before writing anything. A refusal keeps the review open
   * with what happened to each file, so the next step is visible rather than a dead end.
   */
  const applyResolutions = async (accepted: string[]) => {
    if (!snapshot || !proposal || !accepted.length || applyingResolution) return;
    const path = snapshot.path;
    setApplyingResolution(true);
    try {
      const result = await window.gitcat.applyConflictResolution(path, proposal.id, accepted, locale);
      if (!result.snapshotStale) updateSnapshot(path, result.snapshot);
      if (result.historyWarning) addActivity({ label: t("activityHistoryWarning"), detail: t("conflictHistoryWarning"), tone: "warning" });
      if (result.postActionIssue && result.postActionIssue.kind !== "history_write") {
        addActivity({ label: t("gitNeedsAttention"), detail: result.postActionIssue.detail, tone: "warning" });
      }
      const applied = result.outcomes.filter((outcome) => outcome.status === "applied").map((outcome) => outcome.path);
      if (result.complete && !result.snapshotStale) {
        closeProposal();
        addActivity({ label: t("conflictsResolved"), detail: counted(t, applied.length, "acceptedFile", "acceptedFiles"), tone: "success" });
        return;
      }
      // Applied files are done and leave the review; the rest can be retried or reviewed again.
      setProposal({ ...proposal, resolutions: proposal.resolutions.filter((item) => !applied.includes(item.path)) });
      setProposalResult(result);
      if (applied.length) addActivity({ label: t(result.complete ? "conflictsResolved" : "conflictsPartlyResolved"), detail: counted(t, applied.length, "acceptedFile", "acceptedFiles"), tone: result.complete ? "success" : "warning" });
    } catch (error) {
      notify({ message: cleanError(error, t("fallbackApplyResolution")), tone: "error" });
      await refreshProject(path, false);
    } finally { setApplyingResolution(false); }
  };

  const runPlan = async (turnId: number, plan: ActionPlan) => {
    const clearDeliveryDraft = delivery.clearDraftOnCommit(plan.repoPath);
    updateTurn(plan.repoPath, turnId, (turn) => ({ ...turn, status: "executing" }));
    const previousAttempt = plan.retryOf;
    if (previousAttempt) setConversations(items => ({
      ...items,
      [plan.repoPath]: (items[plan.repoPath] ?? []).map(turn => {
        if (turn.recoveryPlanId === previousAttempt) {
          return { ...turn, resumed: true, recoveryFailure: undefined, plan: undefined, assistant: undefined };
        }
        if (turn.id !== turnId && turn.plan?.retryOf === previousAttempt && turn.status === "ready") {
          return { ...turn, plan: undefined, status: "cancelled", outcome: t("planDiscarded") };
        }
        return turn;
      })
    }));
    const project = projects.find((item) => item.snapshot.path === plan.repoPath);
    const before = project?.snapshot;
    const remoteEdit = plan.operation === "edit_remote_url";
    const localRecovery = remoteEdit || plan.recovery?.mode === "revert" || before?.pending?.kind === "revert";
    try {
      const result = await window.gitcat.executePlan(plan.repoPath, plan.id, locale);
      const completion = completionSummary({ plan, outcomes: result.outcomes, before, after: result.snapshotStale ? undefined : result.snapshot,
        error: result.error, fetchedAt: remoteEdit ? undefined : project?.fetchedAt }, locale);
      if (!result.snapshotStale) updateSnapshot(plan.repoPath, result.snapshot);
      setReadinessEpoch((epoch) => epoch + 1);
      if (result.error) {
        // A sequence that stopped halfway did change the repository: show what ran, not only the failure.
        const progress = plan.steps.length > 1 ? result.output : undefined;
        updateTurn(plan.repoPath, turnId, (turn) => ({ ...turn, outcome: progress, completion, output: result.output, error: result.error, private: result.withheldFromAssistant, status: "error" }));
        addActivity({ label: t("gitNeedsAttention"), detail: completion.headline, tone: "warning" });
        /**
         * The repository is now holding a half-finished job the user did not ask for, and this is
         * exactly where the conversation used to end. Planning is not acting, so the assistant is
         * asked how to continue straight away; what it proposes still waits for a confirmation.
         */
        const failed = result.outcomes?.find((outcome) => outcome.status === "failed");
        // A failed push or fetch does not create a pending Git operation, but it still needs the
        // assistant's translation and next-step options. Recovery is for any failed plan, not only
        // merge/rebase states that leave metadata in .git.
        // Persistence can fail with no failed Git step; recovery still shows completed work.
        await recoverFrom(plan.repoPath, {
          command: failed?.command ?? plan.command,
          summary: failed?.summary ?? plan.summary,
          error: result.error,
          skipped: (result.outcomes ?? []).filter((outcome) => outcome.status === "skipped").map((outcome) => outcome.summary),
          planId: plan.id,
          stage: "execute"
        }, localRecovery, plan.source === "llm");
      } else {
        // The model still reads what Git printed; the person reads what changed and what is left.
        const outcome = result.output || completion.headline;
        if (plan.source === "guardrail" && !plan.requiresConfirmation) {
          // A button click is already recorded in Activity. Keep it out of the person's chat.
          setConversations(items => ({ ...items, [plan.repoPath]: (items[plan.repoPath] ?? []).filter(turn => turn.id !== turnId) }));
        } else {
          updateTurn(plan.repoPath, turnId, (turn) => ({ ...turn, outcome, completion, output: result.output, private: result.withheldFromAssistant, status: "completed" }));
        }
        addActivity({ label: t("actionExecuted"), detail: completion.headline, tone: "success" });
        if (plan.steps.some((step) => step.operation === "commit")) clearDeliveryDraft();
      }
    } catch (error) {
      const message = cleanError(error, t("fallbackGitAction"));
      const completion = completionSummary({ plan, error: message }, locale);
      setReadinessEpoch((epoch) => epoch + 1);
      updateTurn(plan.repoPath, turnId, (turn) => ({ ...turn, completion, error: message, status: "error" }));
      notify({ message: completion.headline, tone: "error" });
      await refreshProject(plan.repoPath, false);
      // The main process kept what happened to this plan, including whether the repository moved under it.
      await recoverFrom(plan.repoPath, {
        command: plan.command,
        summary: plan.summary,
        error: message,
        skipped: plan.steps.map((step) => step.summary),
        planId: plan.id,
        stage: "execute"
      }, localRecovery, plan.source === "llm");
    }
  };

  const activateBranch = (name: string) => {
    if (!snapshot || planning) return;
    if (name.startsWith("refs/remotes/")) {
      openSync(name.slice("refs/remotes/".length));
      return;
    }
    const branch = snapshot.branches.find((item) => item.name === name);
    if (branch?.isCurrent) return;
    if (branch?.presence === "remote") {
      if (branch.remoteRef) openSync(branch.remoteRef);
    } else if (branch?.checkedOutIn) {
      void openWorktree(branch.checkedOutIn);
    } else {
      void prepare("checkout", { name });
    }
  };

  const submitInputDialog = () => {
    if (!inputDialog?.value.trim() || (inputDialog.operation === "edit_remote_url" && planning)) return;
    const value = inputDialog.value.trim();
    const operation = inputDialog.operation;
    if (operation === "edit_remote_url") {
      const { repoPath, remote, title } = inputDialog;
      setInputDialog(undefined);
      if (repoPath !== snapshot?.path) return;
      void showPlan(title, () => window.gitcat.prepareOperation(repoPath, operation, { name: remote, url: value }, locale), repoPath,
        { review: true, reveal: false, localRecovery: true });
      return;
    }
    const args: Record<string, string> = operation === "add_remote" ? { name: "origin", url: value }
      : operation === "rename_branch" && inputDialog.from ? { name: inputDialog.from, to: value }
      : operation === "create_branch" && inputDialog.from ? { name: value, from: inputDialog.from }
      : { name: value };
    setInputDialog(undefined);
    void prepare(operation, args);
  };

  const delivery = useCommitDelivery({
    activeId, snapshot, locale, t, busy: planning, showPlan,
    openForm: () => {
      setFocus({ kind: "wip" });
      setInspectorTab("details");
    },
    confirmSharing: (path, paths) => ensureSharing(path, "description", paths),
    reportDescriptionError: async (path, error) => {
      notify({ message: cleanError(error, t("fallbackGenerateDescription")), tone: "error" });
      await refreshProject(path, false);
    }
  });
  const { beginDelivery, review: deliveryReview } = delivery;
  const awaitingDecision = delivery.awaitingDecision || conversation.some((turn) => turn.status === "ready")
    || Boolean(syncDialog || inputDialog || proposal);

  /** A rule for one untracked file, previewed before anything is written. The main process builds and checks the line. */
  const ignoreFile = (file: FileChange) => {
    if (!snapshot || planning) return;
    const path = snapshot.path;
    void showPlan(t("ignoreFutureChanges", { path: file.path }), () => window.gitcat.prepareOperation(path, "ignore_path", { path: file.path }, locale), path, { review: true });
  };

  const discardFile = (file: FileChange) => {
    if (!snapshot || planning || !file.version) return;
    const path = snapshot.path;
    const args = { path: file.path, version: file.version };
    void showPlan(t("discardFileChangesReview", { path: file.path }), () => window.gitcat.prepareOperation(path, "discard_file", args, locale), path, { review: true, reveal: false });
  };

  // This fixed shortcut uses Git directly. Typed questions still go through the language model.
  const showNextStep = async () => {
    if (!snapshot || planning) return;
    const path = snapshot.path;
    const id = addTurn(path, t("assistantNextStep"));
    try {
      const fresh = await window.gitcat.getSnapshot(path);
      updateSnapshot(path, fresh);
      const answer = describeNextStep(fresh, locale, { fetchedAt: active?.fetchedAt });
      updateTurn(path, id, turn => ({ ...turn, answer, status: "completed" }));
    } catch (error) {
      updateTurn(path, id, turn => ({ ...turn, error: cleanError(error, t("fallbackRefresh")), status: "error" }));
    }
  };

  /** Suggestions are ordinary questions: the model answers them, in whatever language they arrive. */
  const askSuggestion = (question: string) => { void propose(question); };

  // The list now includes branches that only exist on a remote, so the count has to tell them apart.
  const branchCount = useMemo(() => ({
    local: snapshot?.branches.filter((branch) => branch.presence !== "remote").length ?? 0,
    remoteOnly: snapshot?.branches.filter((branch) => branch.presence === "remote").length ?? 0
  }), [snapshot]);
  /**
   * The branch the window is talking about. It falls back to the checked-out one, and falls back
   * again the moment the selected branch stops existing — a rename or a delete must not leave the
   * history pointing at a name Git no longer knows.
   */
  const selection = snapshot
    ? (selectedBranch && snapshot.branches.some((branch) => branch.name === selectedBranch) ? selectedBranch : snapshot.currentBranch)
    : "";

  /**
   * What the details pane shows when nothing has been picked: the uncommitted work if there is any,
   * because that is what changes next, and otherwise the commit the checkout is standing on. A commit
   * picked from an older list is swapped for the loaded one, which carries its body and stats.
   */
  const richer = (commit: Commit) => graphCommits.find((item) => item.hash === commit.hash || item.hash.startsWith(commit.shortHash || commit.hash)) ?? commit;
  const headCommit = snapshot?.head ? graphCommits.find((commit) => commit.hash === snapshot.head) ?? snapshot.commits.find((commit) => commit.hash === snapshot.head) : undefined;
  const activeFocus: GraphFocus | undefined = !snapshot ? undefined
    : focus?.kind === "commit" ? { kind: "commit", commit: richer(focus.commit) }
    : focus?.kind === "worktree" && snapshot.worktrees?.some(worktree => worktree.path === focus.path) ? focus
    // A project with nothing saved yet has only its working folder to show, and the way to its first save.
    : snapshot.isDirty || !snapshot.head ? { kind: "wip" }
    : headCommit ? { kind: "commit", commit: headCommit } : undefined;
  const waiting = conversation.filter((turn) => turn.status === "ready").length;

  const focusOn = (next: GraphFocus, jump = false) => {
    setFocus(next);
    setInspectorTab("details");
    if (jump && next.kind === "commit") setJumpTo({ hash: next.commit.hash, at: Date.now() });
  };

  const copyText = (text: string, what: string) => {
    void navigator.clipboard?.writeText(text)
      .then(() => addActivity({ label: t("copiedToClipboard"), detail: what, tone: "neutral" }))
      .catch(() => notify({ message: t("clipboardFailed"), tone: "error" }));
  };

  /**
   * What a right click offers, built from the repository as it is now. Every Git change still goes
   * through a plan: the menu only picks the operation, it never runs one that needs a confirmation.
   * Anything without a direct operation is asked of the assistant, which plans it the same way.
   */
  const menuItems = (target: MenuTarget): MenuEntry[] => {
    if (!snapshot) return [];
    const current = snapshot.currentBranch;
    const base = snapshot.defaultBranch;
    const ask = (question: string) => { void propose(question); };
    const assistantHint = config.configured ? undefined : t("assistantNeededHint");
    const entries: MenuEntry[] = [];

    if (target.worktree) {
      return [{ key: "open-worktree", icon: TreePine, label: t("openWorktreeAction"), onSelect: () => void openWorktree(target.worktree!) }];
    }

    if (target.work) {
      if (snapshot.pending || snapshot.conflicts.length) {
        return [{ key: "resolve", icon: GitMerge, label: t("next_finish_pending_button"), onSelect: () => void openGuide() }];
      }
      if (current === "HEAD") {
        return [{ key: "branch", icon: GitBranchPlus, label: t("next_return_to_branch_button"),
          onSelect: () => setInputDialog({ operation: "create_branch", title: t("newBranch"), label: t("branchName"), value: "" }) }];
      }
      const canIntegrate = availableIntegrationTarget(snapshot);
      entries.push({ key: "save", icon: GitCommitHorizontal, label: t("next_save_changes_button"), onSelect: () => beginDelivery(false) });
      if (canIntegrate) entries.push({ key: "save-integrate", icon: GitMerge, label: t("saveAndIntegrate", { target: base! }), onSelect: () => beginDelivery(true) });
      entries.push({ key: "explain-work", icon: MessageSquareText, label: t("explainWork"), onSelect: () => ask(t("explainWorkQuestion", { branch: current })), disabled: !config.configured, hint: assistantHint });
      return entries;
    }

    const remoteRef = target.branch?.startsWith("refs/remotes/") ? target.branch.slice("refs/remotes/".length) : undefined;
    const branch = target.branch ? snapshot.branches.find((item) => remoteRef ? item.remoteRef === remoteRef || item.upstream === remoteRef : item.name === target.branch) ?? (remoteRef && snapshot.remoteRefs?.includes(remoteRef) ? { name: remoteRef.slice([...snapshot.remotes].sort((a, b) => b.length - a.length).find(remote => remoteRef.startsWith(`${remote}/`))!.length + 1), remoteRef, presence: "remote" as const, isCurrent: false, ahead: 0, behind: 0, mergedInto: [] } : undefined) : undefined;
    if (branch) {
      const name = branch.name;
      const local = branch.presence !== "remote" && !remoteRef;
      entries.push({ key: "branch-heading", heading: name });
      const syncRef = remoteRef ?? branch.remoteRef;
      if (syncRef) entries.push({ key: "sync-remote", icon: CloudDownload, label: t("receiveBranchChanges", { ref: syncRef }), onSelect: () => openSync(syncRef, local ? name : undefined) });
      if (!branch.isCurrent && local) {
        const folder = branch.checkedOutIn;
        entries.push(folder
          ? { key: "open-worktree", icon: TreePine, label: t("openBranchWorktree"), hint: folder, onSelect: () => void openWorktree(folder) }
          : { key: "switch", icon: ArrowLeftRight, label: t("switchBranch", { name }), hint: t("doubleClickHint"), onSelect: () => activateBranch(name) });
      }
      if (branch.isCurrent && !remoteRef && branch.upstream) entries.push({ key: "pull", icon: ArrowDownToLine, label: t("pullLatest"), onSelect: () => void prepare("pull") });
      if (branch.isCurrent && !remoteRef) entries.push({ key: "push", icon: ArrowUpFromLine, label: t(branch.upstream ? "pushBranch" : "publishBranch"), onSelect: () => void prepare("push") });
      // An already-contained branch would merge nothing. Rebase is always reviewed before rewriting history.
      if (!remoteRef && !branch.isCurrent && current !== "HEAD" && !branch.mergedInto.includes(current)) entries.push({ key: "merge", icon: GitMerge, label: t("mergeBranchTo", { name, target: current }), onSelect: () => void prepare("merge", { name }) });
      if (local && base && name !== base && base !== current && !branch.mergedInto.includes(base)) entries.push({ key: "merge-default", icon: GitMerge, label: t("mergeBranchTo", { name, target: base }), onSelect: () => void prepareMergeToDefault(name) });
      const onto = remoteRef ? `refs/remotes/${remoteRef}` : local ? name : `refs/remotes/${branch.remoteRef}`;
      if ((!branch.isCurrent || remoteRef) && current !== "HEAD") entries.push({ key: "rebase", icon: GitFork, label: t("rebaseCurrentOnto", { branch: current, onto: remoteRef ?? name }), onSelect: () => void prepare("rebase", { onto }) });
      if (base && name !== base) entries.push({ key: "explain-branch", icon: MessageSquareText, label: t("explainBranch"), onSelect: () => ask(t("explainBranchQuestion", { branch: name, base })), disabled: !config.configured, hint: assistantHint });
      if (local && name !== base) entries.push({ key: "rename", icon: Pencil, label: t("renameBranchAction"), onSelect: () => setInputDialog({ operation: "rename_branch", title: t("renameNamedBranchTitle", { name }), label: t("branchName"), value: name, from: name }) });
      if (!branch.isCurrent && local && name !== base && !isProtectedBranch(name)) entries.push({ key: "delete", icon: Trash2, label: t("deleteBranch", { name }), onSelect: () => void prepare("delete_branch", { name }), danger: true });
    }

    const commit = target.commit;
    if (commit) {
      if (entries.length) entries.push({ key: "commit-separator", separator: true });
      entries.push({ key: "commit-heading", heading: t("commitActions", { hash: commit.shortHash }) });
      entries.push({ key: "branch-here", icon: GitBranchPlus, label: t("createBranchHere"), onSelect: () => setInputDialog({ operation: "create_branch", title: t("newBranchFrom", { hash: commit.shortHash }), label: t("branchName"), value: "", from: commit.hash }) });
      entries.push({ key: "diff", icon: Maximize2, label: t("fullDiff"), onSelect: () => setModalCommit({ commit }) });
      entries.push({ key: "explain-commit", icon: MessageSquareText, label: t("explainCommit"), onSelect: () => ask(t("explainCommitQuestion", { hash: commit.shortHash, subject: commit.subject })), disabled: !config.configured, hint: assistantHint });
      entries.push({ key: "revert", icon: Undo2, label: t("revertCommit"), onSelect: () => {
        const path = snapshot.path;
        void showPlan(t("revertCommitReview", { hash: commit.shortHash }), () => window.gitcat.prepareRevertCommit(path, commit.hash, locale), path,
          { review: true, reveal: false, localRecovery: true });
      }, disabled: planning, hint: t("revertCommitHint") });
    }

    entries.push({ key: "copy-separator", separator: true });
    if (commit) entries.push({ key: "copy-hash", icon: Copy, label: t("copyHash"), onSelect: () => copyText(commit.hash, commit.shortHash) });
    if (commit) entries.push({ key: "copy-message", icon: Copy, label: t("copyMessage"), onSelect: () => copyText(commit.body ? `${commit.subject}\n\n${commit.body}` : commit.subject, commit.subject) });
    if (branch) entries.push({ key: "copy-branch", icon: Copy, label: t("copyBranchName"), onSelect: () => copyText(branch.name, branch.name) });
    return entries;
  };

  /** Picking a branch also points the graph at its tip, so the list answers "where is it" straight away. */
  const selectBranch = (name: string) => {
    setSelectedBranch(name);
    const tip = snapshot?.branches.find((branch) => branch.name === name)?.lastCommit;
    if (tip) focusOn({ kind: "commit", commit: richer(tip) }, true);
  };


  const startPractice = async () => {
    if(practiceBusy)return;setPracticeBusy(true);
    try {showProject(await window.gitcat.createPractice());}catch(error){notify({message:cleanError(error,locale==='es'?'No se pudo crear la práctica.':'Could not create practice.'),tone:'error'});}finally{setPracticeBusy(false);}
  };

  return (
    <I18nContext.Provider value={{ locale, t, setLocale }}>
    <ReadinessActionsContext.Provider value={readinessActions}>
    <div className={`app-shell platform-${window.gitcat.platform}`}>
      <header className="topbar">
        <div className="brand-lockup"><div className="brand-mark"><CatMark size={28} /></div><span>GitCat</span></div>
        <div className="project-tabs"
          onDragOver={(event) => {
            const source = draggedTabPath.current;
            if (!source || !tabs.some((tab) => tab.path === source)) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "move";
            const strip = tabOverflow.viewport.current!;
            const bounds = strip.getBoundingClientRect();
            if (event.clientX < bounds.left + 32) strip.scrollLeft -= 20;
            else if (event.clientX > bounds.right - 32) strip.scrollLeft += 20;
            const drop = tabDropAt(strip, event.clientX, Boolean((event.target as HTMLElement).closest(".tab-add")));
            setTabDrop(drop?.path === source ? undefined : drop);
          }}
          onDrop={(event) => {
            const source = draggedTabPath.current;
            if (!source) return;
            event.preventDefault();
            const drop = tabDropAt(event.currentTarget, event.clientX, Boolean((event.target as HTMLElement).closest(".tab-add")));
            if (drop) moveTab(source, drop.path, drop.side);
            clearTabDrag();
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setTabDrop(undefined);
          }}>
          <div className="tab-navigation" ref={tabOverflow.navigation}>
          {tabOverflow.overflow && <button className="icon-button tab-scroll" disabled={!tabOverflow.left} onClick={() => tabOverflow.scroll(-1)} aria-label={t("scrollProjectsLeft")} title={t("scrollProjectsLeft")}><ChevronLeft size={17} /></button>}
          <div className={`window-tabs ${tabOverflow.left ? "can-scroll-left" : ""} ${tabOverflow.right ? "can-scroll-right" : ""}`} ref={tabOverflow.viewport}>
          <div className="window-tab-items" ref={tabOverflow.content} role="tablist" aria-label={t("openProjects")}>
          {tabs.map((tab) => <div key={tab.id} className={`window-tab ${tab.id === activeId ? "active" : ""} ${tab.unavailable ? "unavailable" : ""} ${draggedTab === tab.path ? "dragging" : ""} ${tabDrop?.path === tab.path ? `drop-${tabDrop.side}` : ""}`}
            title={tab.unavailable ? t("unavailableTab", { name: tab.name, reason: t(unavailableReasonKeys[tab.unavailable.reason].short) }) : tab.path}>
            <button role="tab" aria-selected={tab.id === activeId} tabIndex={tab.id === activeId ? 0 : -1} draggable={tabs.length > 1} aria-description={t("reorderTabHint")}
              title={`${tab.unavailable ? t("unavailableTab", { name: tab.name, reason: t(unavailableReasonKeys[tab.unavailable.reason].short) }) : tab.path}\n${t("reorderTabHint")}`}
              onDragStart={(event) => {
                draggedTabPath.current = tab.path;
                setDraggedTab(tab.path);
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData("application/x-gitcat-tab", tab.path);
                event.dataTransfer.setDragImage(event.currentTarget.parentElement!, 20, 20);
                setTabDrop(undefined);
              }}
              onDragEnd={clearTabDrag}
              onKeyDown={(event) => {
                const index = tabs.findIndex((item) => item.id === tab.id);
                if (event.ctrlKey || event.metaKey || event.shiftKey) return;
                if (!event.altKey) {
                  const targets: Record<string, number> = { Home: 0, End: tabs.length - 1, ArrowLeft: (index - 1 + tabs.length) % tabs.length, ArrowRight: (index + 1) % tabs.length };
                  const targetIndex = targets[event.key];
                  if (targetIndex === undefined) return;
                  event.preventDefault();
                  setActiveId(tabs[targetIndex].id);
                  tabOverflow.content.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[targetIndex]?.focus();
                  return;
                }
                if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                event.preventDefault();
                const target = tabs[index + (event.key === "ArrowLeft" ? -1 : 1)];
                if (target) moveTab(tab.path, target.path, event.key === "ArrowLeft" ? "before" : "after");
              }}
              onClick={() => setActiveId(tab.id)}>{tab.unavailable ? <AlertTriangle size={14} /> : projects.find(project => project.id === tab.id)?.snapshot.worktrees?.some(worktree => worktree.isCurrent && !worktree.isMain) ? <TreePine size={14} role="img" aria-label={t("linkedWorktree")} /> : <GitBranch size={14} />}<span>{tab.name}</span></button>
            <button className="tab-close" onClick={() => closeProject(tab.id)} aria-label={t(tab.unavailable ? "removeFromRecentNamed" : "closeProject", { name: tab.name })}><X size={13} /></button>
          </div>)}
          </div>
          </div>
          {tabOverflow.overflow && <button className="icon-button tab-scroll" disabled={!tabOverflow.right} onClick={() => tabOverflow.scroll(1)} aria-label={t("scrollProjectsRight")} title={t("scrollProjectsRight")}><ChevronRight size={17} /></button>}
          </div>
          <button className="icon-button tab-add" onClick={() => setSetup({ kind: "choose" })} aria-label={t("addProjectTitle")} title={t("addProjectTitle")}><Plus size={16} /></button>
        </div>
        <div className="top-actions">
          {snapshot && <>
            <ProjectTools key={snapshot.path} items={[
              { key: "share-review", label: t("shareReviewTitle"), icon: Send, onSelect: () => setShareReview({ path: snapshot.path, head: selection }) },
              { key: "saved-work", label: t("switchWorkLibrary"), icon: Archive, onSelect: () => setSwitchWork({ path: snapshot.path, target: "" }) },
              { key: "worktrees", label: t("workingFolders", { count: snapshot.worktrees?.length ?? 1 }), icon: TreePine, onSelect: () => setWorktreesPath(snapshot.path) },
              { key: "practice", label: t("practiceWelcomeAction"), icon: Lightbulb, disabled: practiceBusy, onSelect: () => void startPractice() }
            ]} />
            <button className="top-action" onClick={() => setHistoryPath(snapshot.path)} data-action="activity" title={t("activityTitle")} aria-label={t("activityTitle")}><Clock3 size={15} />{t("activityShort")}</button>
          </>}
          <button className="icon-button" onClick={openSettings} aria-label={t("settings")} title={t("settings")}><Settings2 size={17} /></button>
        </div>
      </header>
      <NotificationCenter items={activity} onDismiss={dismissActivity} onClear={dismissAllActivity} t={t} />

      {!workspaceReady ? <div className="workspace-loading"><LoaderCircle className="spin" size={24} /><span>{t("restoringProjects")}</span></div> : activeUnavailable ? <UnavailableProjectPanel
        key={activeUnavailable.path}
        project={activeUnavailable}
        busy={recoveringPath === activeUnavailable.path}
        notice={locateNotice?.path === activeUnavailable.path ? locateNotice.notice : undefined}
        onRetry={() => void retryUnavailable(activeUnavailable)}
        onLocate={() => void locateUnavailable(activeUnavailable)}
        onConfirm={(candidateId) => void confirmLocation(activeUnavailable.path, candidateId)}
        onDismissNotice={() => setLocateNotice(undefined)}
        onRemove={() => closeProject(activeUnavailable.path)}
      /> : !snapshot ? <Welcome onOpen={() => void openProject()} onClone={() => setSetup({ kind: "clone" })} onTrack={() => void openProject("track")} config={config} onConnect={openSettings} readiness={readiness} onPractice={() => void startPractice()} practiceBusy={practiceBusy} /> : <>


        <WorkOverviewStrip
          key={`overview:${snapshot.path}`}
          toolbar={(action, moreActions, next) => <RepoToolbar
            snapshot={snapshot}
            busy={planning}
            refreshing={refreshingPath === snapshot.path && refreshKind === "refresh"}
            fetching={refreshingPath === snapshot.path && refreshKind === "fetch"}
            refreshDisabled={Boolean(refreshingPath)}
            onRefresh={() => void refreshEverything()}
            onFetch={() => void refreshEverything("fetch")}
            onPull={() => void prepare("pull")}
            onPush={() => void prepare("push")}
            onStash={() => void prepare("stash_push")}
            onBranch={() => setInputDialog({ operation: "create_branch", title: t("newBranch"), label: t("branchName"), value: "" })}
            action={action}
            moreActions={moreActions}
            next={next}
          />}
          snapshot={snapshot}
          fetchedAt={active?.fetchedAt}
          busy={planning || delivery.generating}
          handlers={{
            onGuide: () => void openGuide(),
            onActivate: activateBranch,
            onNewBranch: () => setInputDialog({ operation: "create_branch", title: t("newBranch"), label: t("branchName"), value: "" }),
            onSave: () => beginDelivery(false),
            onIntegrate: () => beginDelivery(true),
            onPull: () => void prepare("pull"),
            onConnectRemote: () => setInputDialog({ operation: "add_remote", title: t("connectRemoteTitle"), label: t("remoteAddress"), value: "" }),
            onPrepare: (operation, args) => void prepare(operation, args)
          }}
        />
        <PracticeGuide key={snapshot.path} snapshot={snapshot} locale={locale} onUpdated={value=>updateSnapshot(value.path,value)} onSave={beginDelivery} onAction={(operation,args)=>void prepare(operation,args)} onHistory={()=>setHistoryPath(snapshot.path)} onResolve={()=>void openGuide()} onReplay={()=>void startPractice()} onRemoved={()=>closeProject(snapshot.path)} />
        <main className="main-layout" ref={layoutRef} style={paneStyle}>
          {panes && !sidebarHidden && <PaneDivider edge="sidebar" width={panes.sidebar} onPointerDown={startResize("sidebar")} onNudge={(delta) => nudgePane("sidebar", delta)} onReset={() => resetPane("sidebar")} />}
          {panes && <PaneDivider edge="inspector" width={panes.inspector} onPointerDown={startResize("inspector")} onNudge={(delta) => nudgePane("inspector", delta)} onReset={() => resetPane("inspector")} />}
          {!sidebarHidden && <aside className="sidebar">
            <BranchPanel
              key={snapshot.path}
              snapshot={snapshot}
              busy={planning}
              selected={selection}
              onSelect={selectBranch}
              onCreate={() => setInputDialog({ operation: "create_branch", title: t("newBranch"), label: t("branchName"), value: "" })}
              onActivate={activateBranch}
              onDelete={(name) => void prepare("delete_branch", { name })}
              onRename={(name, to) => void prepare("rename_branch", { name, to })}
              onMenu={(branch, x, y) => setMenu({ x, y, branch: branch.name })}
              onCollapse={() => toggleSidebar(true)}
            />
          </aside>}

          <section className={`graph-area ${sidebarHidden ? "full-width" : ""}`}>
            {(snapshot.pending || snapshot.conflicts.length > 0) && <PendingBanner
              snapshot={snapshot}
              busy={planning}
              configured={config.configured}
              onContinue={() => void prepare("continue_operation")}
              onSkip={() => void prepare("skip_operation")}
              onAbort={() => void prepare("abort_operation")}
              onGuide={() => void openGuide()}
              onResolve={() => void resolveConflicts()}
            />}
            <HistoryView
              key={snapshot.path}
              snapshot={snapshot}
              selection={selection}
              filter={commitFilter}
              onFilterChange={setCommitFilter}
              focus={activeFocus}
              jumpTo={jumpTo}
              onFocus={focusOn}
              onOpen={(commit) => setModalCommit({ commit })}
              onLoaded={setGraphCommits}
              onCheckout={activateBranch}
              onWorktree={(path) => void openWorktree(path)}
              onMenu={(target) => setMenu(target)}
              sidebarHidden={sidebarHidden}
              onShowSidebar={() => toggleSidebar(false)}
            />
          </section>

          <aside className="inspector">
            <div className="inspector-tabs" role="tablist" aria-label={t("inspectorTabs")}>
              <button role="tab" aria-selected={inspectorTab === "details"} className={inspectorTab === "details" ? "active" : ""} onClick={() => setInspectorTab("details")}><FileDiff size={14} />{t("detailsTab")}</button>
              <button role="tab" aria-selected={inspectorTab === "assistant"} className={inspectorTab === "assistant" ? "active" : ""} onClick={() => setInspectorTab("assistant")}><CatMark size={15} outline />{t("assistantTab")}{planning ? <LoaderCircle className="spin" size={12} /> : waiting > 0 ? <span className="tab-count attention" title={t("plansWaiting", { count: waiting })}>{waiting}</span> : conversation.length > 0 && <span className="tab-count">{conversation.length}</span>}</button>
            </div>
            {inspectorTab === "details" ? <div className="inspector-body">
              {activeFocus?.kind === "wip"
                ? <ChangesView key={snapshot.path} readiness={readiness} snapshot={snapshot} delivery={delivery} configured={config.configured}
                    busy={planning} onIgnore={ignoreFile} onDiscard={discardFile} />
                : activeFocus?.kind === "worktree"
                  ? <WorktreeInspector worktree={snapshot.worktrees!.find(worktree => worktree.path === activeFocus.path)!} onOpen={() => void openWorktree(activeFocus.path)} />
                : activeFocus
                  ? <CommitInspector key={activeFocus.commit.hash} commit={activeFocus.commit} snapshot={snapshot} known={graphCommits} onFocus={(commit) => focusOn({ kind: "commit", commit }, true)} onOpen={(file) => setModalCommit({ commit: activeFocus.commit, file })} />
                  : <div className="graph-empty"><GitCommitHorizontal size={26} /><strong>{t("noCommitSelected")}</strong><span>{t("noCommitSelectedHint")}</span></div>}
            </div> : <div className="assistant-body">
              {!config.configured && <AssistantSetupCard onConnect={openSettings} />}
              {(!config.configured || !conversation.length) && <div className="suggestion-list">
              <button data-action="next-step" disabled={planning} onClick={() => void showNextStep()}><Sparkles size={15} /><span>{t("assistantNextStep")}</span></button>
              {config.configured && suggestionsFor(snapshot, t).map((suggestion) => <button key={suggestion.key} onClick={() => "question" in suggestion ? askSuggestion(suggestion.question) : setInputDialog(suggestion.dialog)} disabled={planning} title={"question" in suggestion ? suggestion.question : suggestion.label}><suggestion.icon size={15} /><span>{suggestion.label}</span></button>)}
              </div>}
              {(config.configured || conversation.length > 0) && <div className="conversation-toolbar">
                <span>{conversation.length ? counted(t, conversation.length, "message", "messages") : t("newConversation")}</span>
                {config.configured && <button onClick={() => void openSharingReview()}><Eye size={12} /> {t("sharingOpen")}</button>}
                {conversation.length > 0 && <button onClick={() => setConversations((items) => ({ ...items, [snapshot.path]: [] }))} disabled={planning}><Trash2 size={12} /> {t("clearConversation")}</button>}
              </div>}
              <div className="conversation" aria-live="polite">{conversation.map((turn) => <ConversationEntry key={turn.id} turn={turn} snapshot={snapshot} busy={planning} configured={config.configured} onRecoveryAction={(action) => void runRecoveryAction(turn.id, turn, action)} onApply={(plan) => void applyPlan(turn.id, plan)} onShowCommit={(commit) => setModalCommit({ commit })} onAskAssistant={turn.recoveryFailure && config.configured && !turn.answer && !turn.plan ? () => void consultRecovery(snapshot.path, turn.id, turn.recoveryFailure!) : undefined} onDismiss={() => updateTurn(snapshot.path, turn.id, (item) => ({ ...item, status: "cancelled", outcome: t("planDiscarded") }))} />)}<div ref={conversationEnd} /></div></div>}
            {inspectorTab === "assistant" && config.configured && <div className="chat-compose"><textarea aria-label={t("assistantRequest")} value={request} onChange={(event) => setRequest(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void propose(request); } }} placeholder={t("assistantPlaceholder")} rows={2} /><button className="send-button" aria-label={t("prepareRequest")} onClick={() => void propose(request)} disabled={planning || !request.trim()}>{planning ? <LoaderCircle className="spin" size={16} /> : <Send size={16} />}</button></div>}
          </aside>
        </main>
        <footer className="statusbar"><div className="status-left"><span>{counted(t, branchCount.local, "localBranch", "localBranches")}{branchCount.remoteOnly ? `, ${branchCount.remoteOnly} ${t("remoteOnly")}` : ""}</span></div><div className="status-right"><span><Clock3 size={12} /> {t("lastRead", { date: formatDate(active.loadedAt, locale) })}</span><span className="remote-status" title={snapshot.remotes.length ? `${remoteTitle(snapshot, t)}\n${active.fetchedAt ? t("remoteCheckedAt", { date: formatDate(active.fetchedAt, locale) }) : t("remoteNotChecked")}` : remoteTitle(snapshot, t)}><Cloud size={12} /> {remoteLabel(snapshot, t)}</span><button className={`provider-status ${config.lastProblem ? "attention" : ""}`} onClick={openSettings} title={t("aiStatusTitle")}><Sparkles size={12} /> {config.configured ? t(config.lastProblem ? "statusAiAttention" : "statusAiConnected", { model: config.model }) : t("llmNotConfigured")}</button></div></footer>
      </>}
      <OperationStatus path={snapshot?.path} t={t} />
      {shareReview && snapshot?.path===shareReview.path && <ShareReview snapshot={snapshot} head={shareReview.head} locale={locale} onClose={()=>setShareReview(undefined)} onUpdated={value=>updateSnapshot(value.path,value)} />}
      {switchWork && <SwitchWork key={`${switchWork.path}\0${switchWork.target}`} {...switchWork} locale={locale} onClose={()=>setSwitchWork(undefined)} onSave={()=>{setSwitchWork(undefined);beginDelivery(false);}} onPrepare={(request, previewState)=>{
        const path = switchWork.path;
        setSwitchWork(undefined);
        const carry = request.mode === "carry";
        void showPlan(carry ? t("switchBranch", { name: switchWork.target }) : locale === "es" ? "Revisar trabajo sin terminar" : "Review unfinished work", async () => {
          const plan = await window.gitcat.prepareSwitchWork(path, request, locale);
          // “Take changes with me” already chose the exact files and destination shown in the dialog.
          const chosen = carry && plan.stateId === previewState && plan.switchWork?.mode === "carry"
            && plan.steps.length === 1 && plan.operation === "checkout" && plan.args.name === switchWork.target;
          return chosen ? { ...plan, requiresConfirmation: false } : plan;
        }, path, { review: true, reveal: !carry });
      }} />}
      {worktreesPath && projects.find(project => project.snapshot.path === worktreesPath) && <Worktrees
        snapshot={projects.find(project => project.snapshot.path === worktreesPath)!.snapshot} locale={locale}
        onClose={() => setWorktreesPath(undefined)} onOpen={(next) => showWorktree(next, worktreesPath)} />}
      {historyPath && <ActivityHistory key={historyPath} path={historyPath} locale={locale} onClose={() => setHistoryPath(undefined)} onRecover={(id, mode) => {
        const path=historyPath; setHistoryPath(undefined);
        void showPlan(locale === 'es' ? 'Revisar recuperación' : 'Review recovery', () => window.gitcat.prepareHistoryRecovery(path,id,mode,locale),path,{ review: true, localRecovery: mode === "revert" });
      }} />}
      {deliveryReview && <DeliveryReviewModal review={deliveryReview} snapshot={projects.find((item) => item.snapshot.path === deliveryReview.plan.repoPath)?.snapshot} busy={planning}
        onClose={() => { updateTurn(deliveryReview.plan.repoPath, deliveryReview.turnId, (turn) => ({ ...turn, status: "cancelled", outcome: t("planDiscarded") })); delivery.setReview(undefined); }}
        onApply={async () => { const review = deliveryReview; delivery.setReview(undefined); await applyPlan(review.turnId, review.plan); }} />}
      {setup && <SetupModal setup={setup} onClose={() => setSetup(undefined)} onChoose={(intent) => void openProject(intent)} onClone={() => setSetup({ kind: "clone" })}
        onStartTracking={() => void startTracking()} onOpenParent={() => void openParentProject()} onRemoteLogin={openSettings}
        onCloned={(project, empty) => showProject(project, { label: t("cloneDone", { name: project.name }), detail: empty ? t("cloneDoneEmpty", { name: project.name }) : project.path })} />}
      {settingsOpen && <SettingsModal key={snapshot?.path} config={config} locale={locale} onLocaleChange={setLocale} onClose={() => setSettingsOpen(false)} onConfigChange={setConfig}
        onNotice={(message) => notify({ message, tone: "success" })}
        onSetAuthor={snapshot ? () => { setSettingsOpen(false); void openIdentityDialog(); } : undefined}
        snapshot={snapshot} readinessKey={readinessEpoch}
        onEditRemote={snapshot && !planning ? (remote) => {
          setSettingsOpen(false);
          setInputDialog({ operation: "edit_remote_url", title: t("editRemoteUrlTitle", { name: remote }), label: t("newRemoteAddress"), value: "", repoPath: snapshot.path, remote });
        } : undefined}
        onConnectRemote={snapshot ? () => { setSettingsOpen(false); readinessActions.onConnectRemote?.(); } : undefined} />}
      {syncDialog && snapshot?.path === syncDialog.path && <SyncModal snapshot={snapshot} initial={syncDialog}
        onClose={() => setSyncDialog(undefined)}
        onPrepare={(args) => { setSyncDialog(undefined); void prepare("sync_remote", args); }}
        onStash={() => { setSyncDialog(undefined); void prepare("stash_push"); }}
        onGuide={() => { setSyncDialog(undefined); void openGuide(); }}
        onFetch={() => { setSyncDialog(undefined); void refreshEverything("fetch"); }}
        onConnect={() => { setSyncDialog(undefined); setInputDialog({ operation: "add_remote", title: t("connectRemoteTitle"), label: t("remoteAddress"), value: "" }); }}
      />}
      {identityDialog && <IdentityModal dialog={identityDialog} onChange={setIdentityDialog} onClose={() => setIdentityDialog(undefined)} onSubmit={() => { const identity = identityDialog; setIdentityDialog(undefined); void prepare("set_identity", { user: identity.user.trim(), email: identity.email.trim(), scope: identity.scope }); }} />}
      {inputDialog && <InputModal dialog={inputDialog} branches={snapshot?.branches ?? []} onChange={(value) => setInputDialog({ ...inputDialog, value })} onClose={() => setInputDialog(undefined)} onSubmit={submitInputDialog} />}
      {menu && snapshot && <ContextMenu x={menu.x} y={menu.y} items={menuItems(menu)} label={menu.work ? t("uncommittedHeading") : menu.commit ? t("commitActions", { hash: menu.commit.shortHash }) : t("actionsFor", { name: menu.branch ?? "" })} onClose={() => setMenu(undefined)} />}
      {sharingDialog && <SharingDialog key={sharingDialog.preview.repoPath} initial={sharingDialog.preview} paths={sharingDialog.paths}
        repoName={projects.find((project) => project.snapshot.path === sharingDialog.preview.repoPath)?.snapshot.name ?? sharingDialog.preview.repoPath}
        onAccept={acceptSharing} onClose={closeSharing}
        onShowFile={(file) => { const change = snapshot?.changes.find((item) => item.path === file || item.from === file); if (change) setSelectedFile(change); }} />}
      {modalCommit && snapshot && <CommitModal commit={modalCommit.commit} initialFile={modalCommit.file} repoPath={snapshot.path} onClose={() => setModalCommit(undefined)} />}
      {selectedFile && snapshot && <FileDiffModal file={selectedFile} repoPath={snapshot.path} onClose={() => setSelectedFile(undefined)} />}
      {proposal && snapshot?.path === proposal.repoPath && <ConflictProposalModal key={proposal.id} proposal={proposal} result={proposalResult} busy={planning || applyingResolution || resolving} onApply={(accepted) => void applyResolutions(accepted)} onReviewAgain={() => void resolveConflicts()} onClose={closeProposal} />}
      {guide && snapshot?.path === guide.repoPath && !proposal && <ConflictResolverModal guide={guide} result={guideResult} snapshot={snapshot} busy={guideBusy || planning || resolving} configured={config.configured}
        onApply={(choices) => void applyGuideChoices(choices)} onReadAgain={() => void openGuide()} onOpenFile={(file) => void openConflictFile(file)}
        onAskAssistant={() => void resolveConflicts()} onClose={closeGuide}
        onNext={(operation) => { closeGuide(); void prepare(operation); }} />}
      {guideBusy && !guide && <div className="resolving-overlay" role="status"><LoaderCircle className="spin" size={22} /><span>{t("guideLoading")}</span></div>}
      {resolving && <div className="resolving-overlay" role="status"><LoaderCircle className="spin" size={22} /><span>{t("readConflictSides")}</span></div>}
    </div>
    </ReadinessActionsContext.Provider>
    </I18nContext.Provider>
  );
}

/**
 * A saved project that could not be opened. It says what happened in plain words, keeps the last
 * known path in view, and offers the ways on that fit: try again, point at the new folder, or let
 * it go. Removing is always a separate, explicit choice.
 */
function UnavailableProjectPanel({ project, busy, notice, onRetry, onLocate, onConfirm, onDismissNotice, onRemove }: {
  project: UnavailableProject;
  busy: boolean;
  notice?: LocateNotice;
  onRetry: () => void;
  onLocate: () => void;
  onConfirm: (candidateId: string) => void;
  onDismissNotice: () => void;
  onRemove: () => void;
}) {
  const { t, locale } = useI18n();
  const keys = unavailableReasonKeys[project.reason];
  const checked = new Date(project.checkedAt);
  // A folder that moved or stopped being a repository is found, not waited for; the rest usually comes back.
  const locateFirst = project.reason === "missing" || project.reason === "not_repository";
  const retry = <button key="retry" className={`${locateFirst ? "ghost-button" : "primary-button"} welcome-button`} disabled={busy} onClick={onRetry}>{busy ? <LoaderCircle className="spin" size={15} /> : <RefreshCcw size={15} />} {t("retryProject")}</button>;
  const locate = <button key="locate" className={`${locateFirst ? "primary-button" : "ghost-button"} welcome-button`} disabled={busy} onClick={onLocate}><FolderOpen size={15} /> {t("locateMovedFolder")}</button>;
  return <div className="welcome unavailable-project" role="region" aria-label={t("unavailableTab", { name: project.name, reason: t(keys.short) })}>
    <div className="welcome-glow" />
    <div className="welcome-card">
      <div className="welcome-mark"><AlertTriangle size={30} /></div>
      <div className="eyebrow">{t("unavailableEyebrow")}</div>
      <h1>{project.name}</h1>
      <p className="unavailable-reason">{t(keys.reason)} {t(keys.next)}</p>
      <div className="unavailable-location"><span>{t("lastKnownLocation")}</span><code>{project.path}</code></div>
      {notice?.kind === "invalid" && <div className="unavailable-notice warning" role="alert">
        <p>{t("locateInvalid", { path: notice.result.path, reason: t(unavailableReasonKeys[notice.result.reason].short) })}</p>
        {notice.result.detail && <code>{notice.result.detail}</code>}
      </div>}
      {notice?.kind === "confirm" && <div className="unavailable-notice" role="alert">
        <p>{t(notice.result.match === "different" ? "locateConfirmDifferent" : "locateConfirmUnverified", { path: notice.result.path, name: project.name })}</p>
        <p>{t(notice.result.match === "different" ? "locateConfirmDifferentNext" : "locateConfirmUnverifiedNext")}</p>
        <div className="unavailable-notice-actions">
          <button className="primary-button small" disabled={busy} onClick={() => onConfirm(notice.result.candidateId)}><Check size={13} /> {t("useThisFolder")}</button>
          <button className="outline-button small" disabled={busy} onClick={onLocate}><FolderOpen size={13} /> {t("chooseAnotherFolder")}</button>
          <button className="ghost-button small" disabled={busy} onClick={onDismissNotice}>{t("cancel")}</button>
        </div>
      </div>}
      {locateFirst ? [locate, retry] : [retry, locate]}
      <button className="ghost-button welcome-button unavailable-remove" disabled={busy} onClick={onRemove}><Trash2 size={15} /> {t("removeFromRecent")}</button>
      <div className="welcome-footnote">{t("unavailableKept")} {Number.isNaN(checked.valueOf()) ? "" : t("lastChecked", { time: checked.toLocaleTimeString(localeTag(locale)) })}</div>
      {project.detail && <details className="unavailable-detail"><summary>{t("systemDetail")}</summary><code>{project.detail}</code></details>}
    </div>
  </div>;
}

/**
 * The first screen needs nothing configured: opening a project and every Git button work on their
 * own. The AI assistant is offered as help that can be connected later, never as a gate.
 */
function Welcome({ onPractice, practiceBusy, onOpen, onClone, onTrack, config, onConnect, readiness }: { onPractice:()=>void; practiceBusy:boolean; onOpen: () => void; onClone: () => void; onTrack: () => void; config: LlmConfig; onConnect: () => void; readiness: ReadinessState }) {
  const { t } = useI18n();
  // Without Git nothing below can work, so a missing or broken Git is said first, with how to get it.
  const gitMissing = readiness.report && !readiness.report.repoPath && readiness.report.git.status !== "ok";
  return <div className="welcome"><div className="welcome-glow" /><div className="welcome-card first-run">
    <div className="welcome-intro"><div className="welcome-mark"><CatMark size={42} /></div><h1>{t("yourGitClearer")}</h1><p>{t("welcomeCopy")}</p></div>
    {gitMissing && <ReadinessChecklist readiness={readiness} items={["git"]} t={t} />}
    <div className="welcome-content"><div className="welcome-projects">
    <ProjectStartOptions onOpen={onOpen} onClone={onClone} onTrack={onTrack} />
    </div><div className="welcome-extras">
    <div className="practice-welcome"><strong>{t("practiceWelcomeTitle")}</strong><p>{t("practiceWelcomeCopy")}</p><button className="outline-button" disabled={practiceBusy} onClick={onPractice}><Lightbulb size={15} />{t("practiceWelcomeAction")}</button></div>
    <div className={`welcome-ai ${config.configured ? "connected" : ""}`}><Sparkles size={15} /><div><strong>{config.configured ? t("welcomeAiConnected", { model: config.model }) : t("welcomeAiTitle")}</strong><span>{t("welcomeAiCopy")}</span></div>{!config.configured && <button className="outline-button small" onClick={onConnect}>{t("connectAssistant")}</button>}</div>
    </div></div>
  </div></div>;
}

/**
 * The three ways a project gets into GitCat, each said in terms of what the person has: a folder
 * that already uses Git, an address, or an ordinary folder. None of them asks for Git words first.
 */
function ProjectStartOptions({ onOpen, onClone, onTrack }: { onOpen: () => void; onClone: () => void; onTrack: () => void }) {
  const { t } = useI18n();
  const options: { key: string; icon: LucideIcon; title: string; copy: string; onClick: () => void }[] = [
    { key: "open", icon: FolderOpen, title: t("startOpenTitle"), copy: t("startOpenCopy"), onClick: onOpen },
    { key: "clone", icon: CloudDownload, title: t("startCloneTitle"), copy: t("startCloneCopy"), onClick: onClone },
    { key: "track", icon: FolderPlus, title: t("startTrackTitle"), copy: t("startTrackCopy"), onClick: onTrack }
  ];
  return <div className="start-options" role="group" aria-label={t("startOptionsTitle")}>
    {options.map((option) => <button key={option.key} type="button" data-option={option.key} className={`start-option ${option.key === "open" ? "primary" : ""}`} onClick={option.onClick}>
      <option.icon size={18} /><span><strong>{option.title}</strong><small>{option.copy}</small></span>
    </button>)}
  </div>;
}

function trackFilesText(preview: FolderPreview, t: Translate) {
  if (preview.files === undefined) return t("trackFilesUnknown");
  if (preview.filesCapped) return t("trackFilesCapped", { count: preview.files });
  if (preview.files === 0) return t("trackFilesNone");
  return preview.files === 1 ? t("trackFilesOne") : t("trackFiles", { count: preview.files });
}

/**
 * Everything about adding a project that needs a decision: which way to start, what starting to
 * track a folder will do, a folder picked inside another project, a folder that cannot be used, and
 * copying from an address. Nothing is written until the person presses the button that says so.
 */
function SetupModal({ setup, onClose, onChoose, onClone, onStartTracking, onOpenParent, onRemoteLogin, onCloned }: {
  setup: SetupState; onClose: () => void; onChoose: (intent: "open" | "track") => void; onClone: () => void;
  onStartTracking: () => void; onOpenParent: () => void; onRemoteLogin: () => void; onCloned: (project: RepoSnapshot, empty: boolean) => void;
}) {
  const { t } = useI18n();
  if (setup.kind === "clone") return <CloneModal onClose={onClose} onRemoteLogin={onRemoteLogin} onCloned={onCloned} />;
  return <SetupFrame onClose={onClose} eyebrow={setup.kind === "track" ? t("trackEyebrow") : t("addProjectTitle")}
    title={setup.kind === "choose" ? t("startOptionsTitle")
      : setup.kind === "track" ? (setup.intent === "open" ? t("notRepositoryTitle") : t("trackTitle", { name: setup.preview.name }))
      : setup.kind === "parent" ? t("insideRepositoryTitle") : t("folderProblemTitle")}>
    {setup.kind === "choose" && <ProjectStartOptions onOpen={() => onChoose("open")} onClone={onClone} onTrack={() => onChoose("track")} />}
    {setup.kind === "track" && <TrackPreview setup={setup} />}
    {setup.kind === "parent" && <>
      <p className="setup-copy">{t("insideRepositoryCopy", { path: setup.path, rootName: setup.rootName, root: setup.root })}</p>
      <div className="setup-location"><FolderGit2 size={14} /><code>{setup.root}</code></div>
      {setup.error && <p className="setup-problem" role="alert">{setup.error}</p>}
    </>}
    {setup.kind === "invalid" && <>
      <p className="setup-problem" role="alert">{t(`folderProblem_${setup.problem}` as MessageKey)}</p>
      <div className="setup-location"><FolderOpen size={14} /><code>{setup.path}</code></div>
      {setup.detail && <details className="unavailable-detail"><summary>{t("systemDetail")}</summary><code>{setup.detail}</code></details>}
    </>}
    {setup.kind !== "choose" && <div className="modal-actions">
      <button type="button" className="ghost-button" onClick={onClose}>{t("cancel")}</button>
      <button type="button" className={setup.kind === "invalid" || (setup.kind === "track" && (setup.preview.blocked || setup.failure)) ? "primary-button" : "outline-button"}
        onClick={() => onChoose(setup.kind === "track" && setup.intent === "track" ? "track" : "open")}><FolderOpen size={14} /> {t("chooseAnotherFolder")}</button>
      {setup.kind === "track" && !setup.preview.blocked && !setup.failure && <button type="button" className="primary-button" onClick={onStartTracking} disabled={setup.busy}>
        {setup.busy ? <LoaderCircle className="spin" size={14} /> : <FolderPlus size={14} />} {t("startTrackingButton")}</button>}
      {setup.kind === "parent" && <button type="button" className="primary-button" onClick={onOpenParent} disabled={setup.busy}>
        {setup.busy ? <LoaderCircle className="spin" size={14} /> : <FolderGit2 size={14} />} {t("openParentButton", { rootName: setup.rootName })}</button>}
    </div>}
  </SetupFrame>;
}

function SetupFrame({ eyebrow, title, onClose, children }: { eyebrow: string; title: string; onClose: () => void; children: ReactNode }) {
  const { t } = useI18n();
  const dialogRef = useDialog(onClose);
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="setup-modal" ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="setup-modal-title">
      <div className="modal-heading"><div><div className="eyebrow">{eyebrow}</div><h2 id="setup-modal-title">{title}</h2></div><button type="button" className="icon-button soft" onClick={onClose} aria-label={t("close")}><X size={17} /></button></div>
      {children}
    </div>
  </div>;
}

/** What starting to track a folder will do, read from the folder. The .gitignore lines are only ever shown. */
function TrackPreview({ setup }: { setup: Extract<SetupState, { kind: "track" }> }) {
  const { t } = useI18n();
  const { preview } = setup;
  const many = preview.filesCapped || (preview.files ?? 0) > 5_000;
  return <div className="track-preview">
    {setup.intent === "open" && <p className="setup-copy">{t("notRepositoryCopy")}</p>}
    {setup.changed && <p className="setup-notice" role="status">{t("trackChanged")}</p>}
    <div className="setup-location"><FolderOpen size={14} /><code>{preview.path}</code></div>
    {preview.blocked ? <p className="setup-problem" role="alert">{t(`trackBlocked_${preview.blocked}` as MessageKey, { name: preview.name })}</p> : <>
      <strong className="setup-subtitle">{t("trackWhatHappens")}</strong>
      <ul className="setup-facts">
        <li data-fact="files"><FilePlus size={13} /><span>{trackFilesText(preview, t)}</span></li>
        {many && <li className="warning"><AlertTriangle size={13} /><span>{t("trackManyFiles")}</span></li>}
        <li><Laptop size={13} /><span>{t("trackNothingUploaded")}</span></li>
        <li><ShieldCheck size={13} /><span>{t("trackFilesUnchanged")}</span></li>
        <li><FolderGit2 size={13} /><span>{t("trackGitFolder")}</span></li>
        <li><GitBranch size={13} /><span>{t("trackBranch", { branch: preview.branch })}</span></li>
        {preview.hasGitignore && <li><EyeOff size={13} /><span>{t("trackGitignoreRespected")}</span></li>}
      </ul>
      {preview.suggestions.length > 0 && <div className="setup-suggestions">
        <strong><Lightbulb size={13} /> {t("trackSuggestionsTitle")}</strong>
        <span>{t("trackSuggestionsCopy")}</span>
        <ul>{preview.suggestions.map((item) => <li key={item.pattern}><code>{item.pattern}</code><span>{t(`suggestionKind_${item.kind}` as MessageKey)} · {counted(t, item.files, "file", "files")}</span></li>)}</ul>
        <pre className="setup-gitignore" aria-label=".gitignore">{preview.suggestions.map((item) => item.pattern).join("\n")}</pre>
        <small>{t("trackSuggestionsLater")}</small>
      </div>}
    </>}
    {setup.failure && <div className="setup-problem" role="alert">
      <p>{t("trackFailed")} {t(setup.failure.cleaned ? "trackFailedCleaned" : "trackFailedLeft")}</p>
      <details className="unavailable-detail"><summary>{t("systemDetail")}</summary><code>{setup.failure.detail}</code></details>
    </div>}
    {setup.error && <p className="setup-problem" role="alert">{setup.error}</p>}
  </div>;
}

type CloneOutcomeShown = Exclude<CloneResult, { status: "cloned" }>;

/**
 * Copying a project from an address. The address is checked here as it is typed and again in the
 * main process; the place is always one the person picked in the system's folder dialog, and the
 * destination is previewed, never guessed. A copy can be stopped, and stopping removes it.
 */
function CloneModal({ onClose, onRemoteLogin, onCloned }: { onClose: () => void; onRemoteLogin: () => void; onCloned: (project: RepoSnapshot, empty: boolean) => void }) {
  const { t } = useI18n();
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [nameEdited, setNameEdited] = useState(false);
  const [parent, setParent] = useState<{ id: string; path: string }>();
  const [preview, setPreview] = useState<ClonePreview>();
  const [running, setRunning] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cloneStarted, setCloneStarted] = useState(0);
  const [cloneProgress, setCloneProgress] = useState<{ phase: string; percent: number }>();
  useEffect(() => window.gitcat.onCloneProgress(setCloneProgress), []);
  const [outcome, setOutcome] = useState<CloneOutcomeShown>();
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const check = useMemo(() => parseCloneUrl(url), [url]);
  const host = check.ok ? check.source.host : "";
  const nameProblem = folderNameProblem(name, window.gitcat.platform);

  useEffect(() => { if (!nameEdited) setName(check.ok ? suggestedFolderName(url, window.gitcat.platform) : ""); }, [url, check.ok, nameEdited]);
  useEffect(() => {
    setPreview(undefined);
    if (!check.ok || !parent || nameProblem) return;
    let live = true;
    const timer = setTimeout(() => {
      window.gitcat.previewClone(url, parent.id, name).then((next) => { if (live) setPreview(next); }).catch((reason) => { if (live) setError(cleanError(reason, t("fallbackOpenProject"))); });
    }, 200);
    return () => { live = false; clearTimeout(timer); };
  }, [url, name, parent?.id, check.ok, nameProblem, attempt]);

  const cancel = async () => {
    setCancelling(true);
    try { await window.gitcat.cancelClone(); } catch { /* the copy's own answer says how it ended */ }
  };
  const close = () => { if (running) void cancel(); else onClose(); };
  const chooseParent = async () => {
    setError(undefined);
    try {
      const chosen = await window.gitcat.chooseCloneParent({ title: t("cloneParentDialogTitle"), button: t("cloneParentDialogButton") });
      if (chosen.status === "chosen") setParent({ id: chosen.parentId, path: chosen.path });
    } catch (reason) { setError(cleanError(reason, t("fallbackOpenProject"))); }
  };
  const start = async () => {
    if (!parent || !preview?.ok || running) return;
    setCloneStarted(Date.now()); setCloneProgress(undefined);
    setRunning(true); setCancelling(false); setOutcome(undefined); setError(undefined);
    try {
      const result = await window.gitcat.startClone(url, parent.id, name);
      if (result.status === "cloned") { onCloned(result.project, result.empty); return; }
      setOutcome(result);
    } catch (reason) {
      setError(cleanError(reason, t("fallbackOpenProject")));
    } finally {
      setRunning(false); setCancelling(false); setAttempt((value) => value + 1);
    }
  };

  const problemText = (problem: string) => t((problem in { name_invalid: 1, parent_missing: 1, parent_not_writable: 1, destination_not_empty: 1, destination_is_file: 1 } ? `cloneProblem_${problem}` : `cloneUrlProblem_${problem}`) as MessageKey, { name: name.trim() });
  const failed = outcome?.status === "failed";
  return <SetupFrame onClose={close} eyebrow={t("cloneEyebrow")} title={t("cloneTitle")}>
    <form className="clone-form" onSubmit={(event) => { event.preventDefault(); void start(); }}>
      <p className="setup-copy">{t("cloneCopy")}</p>
      <label>{t("cloneUrlLabel")}<input autoFocus value={url} spellCheck={false} autoCapitalize="off" autoCorrect="off" disabled={running} placeholder={t("cloneUrlPlaceholder")} onChange={(event) => { setUrl(event.target.value); setOutcome(undefined); }} maxLength={1100} /></label>
      {url.trim() && !check.ok ? <p className="setup-problem" role="alert" data-problem={check.problem}>{problemText(check.problem)}</p> : <small className="setup-hint">{t("cloneUrlHint")}</small>}
      <div className="setup-field"><span>{t("cloneParentLabel")}</span><div className="setup-parent"><code>{parent?.path ?? t("cloneParentNone")}</code><button type="button" className="outline-button small" onClick={() => void chooseParent()} disabled={running}><FolderOpen size={13} /> {t("chooseFolder")}</button></div></div>
      <label>{t("cloneNameLabel")}<input value={name} spellCheck={false} disabled={running} onChange={(event) => { setName(event.target.value); setNameEdited(true); }} maxLength={255} /></label>
      {name && nameProblem && <p className="setup-problem" role="alert">{t("cloneProblem_name_invalid")}</p>}
      {preview && (preview.ok ? <div className="setup-preview" role="status">
        <span>{t("cloneDestination")}</span><code>{preview.destination}</code>
        {preview.destinationState === "empty" && <p>{t("cloneDestinationEmpty", { name: preview.name })}</p>}
        <p>{t("cloneDestinationSafe", { parent: preview.parent })}</p>
        {preview.insideRepository && <p className="warning">{t("cloneInsideRepository", { root: preview.insideRepository })}</p>}
      </div> : <p className="setup-problem" role="alert" data-problem={preview.problem}>{problemText(preview.problem)}</p>)}
      <p className="setup-note"><Cloud size={13} /> <span>{t("cloneLogin")}</span></p>
      {running && <div className="setup-running" role="status"><LoaderCircle className="spin" size={16} /><div><strong>{t("cloneRunning", { host })}</strong><span>{t("cloneRunningHint")}</span></div></div>}
      {outcome?.status === "cancelled" && <p className="setup-notice" role="status">{outcome.cleaned ? t("cloneCancelled") : t("cloneLeftBehind", { path: outcome.leftAt ?? "" })}</p>}
      {outcome?.status === "invalid" && <p className="setup-problem" role="alert" data-problem={outcome.problem}>{problemText(outcome.problem)}</p>}
      {outcome?.status === "failed" && <div className="setup-problem clone-failure" role="alert" data-reason={outcome.reason}>
        <strong>{t("cloneFailedTitle")}</strong>
        <p>{t(`cloneFailed_${outcome.reason}` as MessageKey, { host })} {outcome.cleaned ? t("cloneFailedClean") : outcome.leftAt ? t("cloneLeftBehind", { path: outcome.leftAt }) : ""}</p>
        {outcome.reason === "auth" && <button type="button" className="outline-button small" onClick={onRemoteLogin}><Cloud size={13} /> {t("openRemoteLogin")}</button>}
        {outcome.detail && <details className="unavailable-detail"><summary>{t("systemDetail")}</summary><code>{outcome.detail}</code></details>}
      </div>}
      {error && <p className="setup-problem" role="alert">{error}</p>}
      {running && <p role="status">{t("operationClone")} · <Elapsed since={cloneStarted} />{cloneProgress && <> · {cloneProgress.phase}: {cloneProgress.percent}%</>}</p>}
      <div className="modal-actions">
        {running ? <button type="button" className="outline-button" onClick={() => void cancel()} disabled={cancelling}>{cancelling ? <LoaderCircle className="spin" size={14} /> : <X size={14} />} {t(cancelling ? "cloneCancelling" : "cloneCancel")}</button> : <>
          <button type="button" className="ghost-button" onClick={onClose}>{t("cancel")}</button>
          <button type="submit" className="primary-button" disabled={!preview?.ok}>{failed ? <RefreshCcw size={14} /> : <CloudDownload size={14} />} {t(failed ? "tryAgain" : "cloneButton")}</button>
        </>}
      </div>
    </form>
  </SetupFrame>;
}

/**
 * The assistant tab without a provider. Interpreting what someone writes is the model's job only —
 * there is no keyword fallback — so the box says how to connect one and what already works without it.
 */
function AssistantSetupCard({ onConnect }: { onConnect: () => void }) {
  const { t } = useI18n();
  return <div className="assistant-setup" role="note"><div className="assistant-setup-title"><Sparkles size={15} /><strong>{t("assistantUnconfiguredTitle")}</strong></div><p>{t("assistantUnconfiguredCopy")}</p><button className="outline-button small" onClick={onConnect}><Sparkles size={13} /> {t("connectAssistant")}</button></div>;
}

/**
 * The draggable border between two panes. It sits on top of the grid line instead of inside the grid,
 * so the three columns stay a plain template. Arrow keys move it too, and a double click resets it.
 */
function PaneDivider({ edge, width, onPointerDown, onNudge, onReset }: {
  edge: keyof PaneWidths; width: number;
  onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onNudge: (delta: number) => void; onReset: () => void;
}) {
  const { t } = useI18n();
  const label = edge === "sidebar" ? t("branchColumnWidth") : t("assistantColumnWidth");
  const keys: Record<string, number> = { ArrowLeft: -16, ArrowRight: 16 };
  return <div
    className={`pane-divider ${edge}`}
    role="separator"
    aria-orientation="vertical"
    aria-label={label}
    aria-valuenow={Math.round(width)}
    aria-valuemin={paneRange[edge][0]}
    aria-valuemax={paneRange[edge][1]}
    tabIndex={0}
    title={`${label} · ${t("resizePaneHint")}`}
    onPointerDown={onPointerDown}
    onDoubleClick={onReset}
    onKeyDown={(event) => {
      const step = keys[event.key];
      if (step === undefined) return;
      event.preventDefault();
      onNudge(edge === "sidebar" ? step : -step);
    }}
  ><span /></div>;
}

/**
 * The branch list, read through whatever convention the repository already follows. Grouping is a
 * view: nothing is renamed, every group opens with one click, and the flat list with its filter is
 * still one click away for whoever already knows the name they are looking for.
 */
function BranchPanel({ snapshot, busy, selected, onSelect, onCreate, onActivate, onDelete, onRename, onMenu, onCollapse }: {
  snapshot: RepoSnapshot; busy: boolean; selected: string; onSelect: (name: string) => void; onCreate: () => void;
  onActivate: (name: string) => void; onDelete: (name: string) => void;
  onRename: (from: string, to: string) => void; onMenu: (branch: Branch, x: number, y: number) => void; onCollapse: () => void;
}) {
  const { t } = useI18n();
  const [saved, setSaved] = useState<BranchView | undefined>(() => readBranchView(snapshot.path));
  const [filter, setFilter] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const rows = useRef(new Map<string, HTMLButtonElement>());
  const pending = useRef<{ scrollTop: number; focused?: string }>(undefined);

  const order = saved?.order ?? defaultBranchOrder;
  const hideMerged = saved?.hideMerged ?? false;
  const merged = useMemo(
    () => snapshot.branches.filter((branch) => isMergedIntoDefault(branch, snapshot.defaultBranch)).map((branch) => branch.name),
    [snapshot.branches, snapshot.defaultBranch]
  );
  const mergedNames = useMemo(() => new Set(merged), [merged]);
  // Ordering comes before grouping, so the groups follow the most recent branch each one holds.
  const listed = useMemo(() => {
    const kept = hideMerged ? snapshot.branches.filter((branch) => !mergedNames.has(branch.name)) : snapshot.branches;
    return sortBranches(kept, order, { dirty: snapshot.isDirty });
  }, [snapshot.branches, snapshot.isDirty, order, hideMerged, mergedNames]);

  const dismissed = saved?.dismissed ?? noDismissals;
  const suggestions = useMemo(() => branchSuggestions(snapshot.branches, dismissed), [snapshot.branches, dismissed]);
  // Naming remarks are tidying, not work: they wait behind a disclosure so the beginner path stays on the work itself.
  const [showSuggestions, setShowSuggestions] = useState(false);
  // Both spellings share a header; the rows keep the name Git actually has.
  const aliases = useMemo(() => prefixAliases(suggestions), [suggestions]);
  const variants = useMemo(
    () => new Set(suggestions.flatMap((item) => item.kind === "prefix" ? item.renames.map((rename) => rename.from) : [])),
    [suggestions]
  );
  const tree = useMemo(() => buildBranchTree(listed, { aliases }), [listed, aliases]);
  // Nothing stored yet: the branch you are standing on is the one worth having open.
  const fallbackExpanded = useMemo(() => groupPathFor(tree, snapshot.currentBranch), [tree, snapshot.currentBranch]);
  const view = saved ?? { mode: "tree" as BranchViewMode, expanded: fallbackExpanded, order, hideMerged, dismissed };
  const update = (next: Partial<BranchView>) => {
    const updated = { ...view, ...next };
    setSaved(updated);
    writeBranchView(snapshot.path, updated);
  };

  const query = filter.trim();
  const filtering = query.length > 0;
  const visible = useMemo(() => filterBranchTree(tree, query), [tree, query]);
  const matches = useMemo(
    () => listed.filter((branch) => branch.name.toLocaleLowerCase().includes(query.toLocaleLowerCase())),
    [listed, query]
  );
  // The colour belongs to the branch, not to the row, so it does not change with the mode or the filter.
  const colours = useMemo(() => new Map(snapshot.branches.map((branch, index) => [branch.name, branchColor(index)])), [snapshot.branches]);

  /**
   * Changing mode redraws the whole list, so where the user was is captured first and put back after:
   * the same branch keeps the focus and the list stays where it was left.
   */
  const setMode = (mode: BranchViewMode) => {
    if (mode === view.mode) return;
    const focused = [...rows.current].find(([, node]) => node === document.activeElement)?.[0];
    pending.current = { scrollTop: listRef.current?.scrollTop ?? 0, focused };
    update({ mode, expanded: mode === "tree" && focused ? [...new Set([...view.expanded, ...groupPathFor(tree, focused)])] : view.expanded });
  };

  useLayoutEffect(() => {
    const restore = pending.current;
    if (!restore) return;
    pending.current = undefined;
    if (listRef.current) listRef.current.scrollTop = restore.scrollTop;
    const node = restore.focused ? rows.current.get(restore.focused) : undefined;
    if (node) { node.focus(); node.scrollIntoView({ block: "nearest" }); }
  }, [view.mode]);

  const toggle = (key: string) => update({
    expanded: view.expanded.includes(key) ? view.expanded.filter((item) => item !== key) : [...view.expanded, key]
  });

  const register = (name: string) => (node: HTMLButtonElement | null) => {
    if (node) rows.current.set(name, node); else rows.current.delete(name);
  };

  const openContextMenu = (branch: Branch, event: ReactMouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    onMenu(branch, event.clientX, event.clientY);
  };

  const branchRow = (branch: Branch, depth: number, trim: string) => <BranchRow
    key={branch.name}
    branch={branch}
    // The header already says the prefix, so the row drops it — unless the row spells it differently,
    // in which case hiding the difference would be hiding the very thing the mark is pointing at.
    label={trim && prefixOf(branch.name) === trim ? branch.name.slice(trim.length + 1) : branch.name}
    variant={variants.has(branch.name)}
    merged={mergedNames.has(branch.name)}
    selected={branch.name === selected}
    onSelect={() => onSelect(branch.name)}
    defaultBranch={snapshot.defaultBranch}
    colour={colours.get(branch.name) ?? branchColor(0)}
    depth={depth}
    busy={busy}
    register={register(branch.name)}
    onActivate={() => onActivate(branch.presence === "remote" && branch.remoteRef ? `refs/remotes/${branch.remoteRef}` : branch.name)}
    onDelete={() => onDelete(branch.name)}
    onContextMenu={(event) => openContextMenu(branch, event)}
  />;

  const renderNodes = (nodes: BranchNode[], depth: number, trim: string): ReactNode[] => nodes.flatMap((node) => {
    // A branch that continues another is drawn under it: the indent is the implicit rebase order.
    if (node.kind === "branch") return [branchRow(node.branch, depth, trim), ...node.stacked.map((branch) => branchRow(branch, depth + 1, trim))];
    // A filter is a search: it opens whatever it had to look inside, without touching the stored state.
    const open = filtering || view.expanded.includes(node.group.key);
    return [
      <button
        key={`group:${node.group.key}`}
        className="branch-group"
        style={{ paddingLeft: 8 + depth * 13 }}
        aria-expanded={open}
        onClick={() => toggle(node.group.key)}
        title={`${node.group.label}/ · ${counted(t, node.group.count, "branch", "branches")}`}
      ><ChevronRight className={`branch-chevron ${open ? "open" : ""}`} size={12} /><span className="branch-group-label">{node.group.label}</span><span className="branch-group-count">{node.group.count}</span></button>,
      ...(open ? renderNodes(node.group.children, depth + 1, trim || node.group.label) : [])
    ];
  });

  // A lone group, and the group of branches with no prefix at all, are headings over nothing.
  const topLevel: BranchNode[] = visible.groups.flatMap((group) =>
    visible.showHeaders && group.kind === "prefix" ? [{ kind: "group" as const, group }] : group.children);

  return <div className="sidebar-section branch-section">
    <div className="section-heading"><span>{t("branches")}</span><div className="branch-tools">
      <div className="mode-toggle" role="group" aria-label={t("branchListMode")}>
        <button className={view.mode === "tree" ? "active" : ""} aria-pressed={view.mode === "tree"} onClick={() => setMode("tree")} title={t("groupByPrefix")}><ListTree size={13} /></button>
        <button className={view.mode === "flat" ? "active" : ""} aria-pressed={view.mode === "flat"} onClick={() => setMode("flat")} title={t("flatList")}><List size={13} /></button>
      </div>
      <button className="mini-icon" onClick={onCreate} aria-label={t("createBranch")}><Plus size={14} /></button>
      <button className="mini-icon" onClick={onCollapse} aria-label={t("hideBranchPanel")} title={t("hideBranchPanel")}><PanelLeftClose size={14} /></button>
    </div></div>
    <div className="search-field"><Search size={14} /><input aria-label={t("filterBranches")} value={filter} onChange={(event) => setFilter(event.target.value)} placeholder={t("filterBranches")} /></div>
    <div className="branch-filters">
      <label className="order-field"><ArrowDownWideNarrow size={12} /><span className="visually-hidden">{t("orderBranches")}</span><select aria-label={t("orderBranches")} value={order} onChange={(event) => update({ order: event.target.value as BranchOrder })}>
        {(Object.keys(branchOrderLabels) as BranchOrder[]).map((value) => <option value={value} key={value}>{t(value === "activity" ? "recentActivity" : value === "active" ? "activeFirst" : "alphabetical")}</option>)}
      </select></label>
      {/* A repository with nothing integrated has nothing to hide, so the control does not appear at all. */}
      {merged.length > 0 && <button
        className={`merged-toggle ${hideMerged ? "active" : ""}`}
        aria-pressed={hideMerged}
        onClick={() => update({ hideMerged: !hideMerged })}
        title={t("mergedHiddenTitle", { count: merged.length, branch: snapshot.defaultBranch ?? "" })}
      >{hideMerged ? <EyeOff size={12} /> : <Eye size={12} />}<span>{t("mergedBranches")}</span><span className="merged-count">{merged.length}</span></button>}
    </div>
    {/* Each suggestion needs its own explicit click. */}
    {!filtering && suggestions.length > 0 && <button className="more-suggestions" aria-expanded={showSuggestions} onClick={() => setShowSuggestions((value) => !value)}>
      <Lightbulb size={12} /><span>{showSuggestions ? t("fewerSuggestions") : t("moreSuggestions", { count: suggestions.length })}</span><ChevronRight size={12} className={`branch-chevron ${showSuggestions ? "open" : ""}`} />
    </button>}
    {!filtering && showSuggestions && suggestions.map((suggestion) => <NamingSuggestion
      key={suggestion.id}
      suggestion={suggestion}
      busy={busy}
      onRename={onRename}
      onDismiss={() => update({ dismissed: [...dismissed, suggestion.id] })}
    />)}
    <div className="branch-list" ref={listRef}>
      {view.mode === "tree" ? renderNodes(topLevel, 0, "") : matches.map((branch) => branchRow(branch, 0, ""))}
      {/* La lista plana sigue siendo plana: apilar es estructura, y ahí no se dibuja ninguna. */}
      {/* Nada oculto en silencio: si lo que falta lo esconde el filtro de integradas, la fila lo dice. */}
      {!matches.length && <div className="empty-small">{!filtering && hideMerged && merged.length
        ? t("allOtherBranchesMerged", { branch: snapshot.defaultBranch ?? "" })
        // Before the first save a branch has a name but nothing to point at, so Git lists none yet.
        : !snapshot.head && !snapshot.branches.length ? t("branchAfterFirstSave", { branch: snapshot.currentBranch })
        : t("noMatchingBranches")}</div>}
    </div>
  </div>;
}

/** Each suggestion shows the exact old and new local names before the user chooses it. */
function NamingSuggestion({ suggestion, busy, onRename, onDismiss }: {
  suggestion: BranchSuggestion; busy: boolean; onRename: (from: string, to: string) => void; onDismiss: () => void;
}) {
  const { t } = useI18n();
  const [title, detail] = suggestion.kind === "prefix"
    ? [`${suggestion.variant}/ vs ${suggestion.canonical}/`,
       `${counted(t, suggestion.variantCount, "branchWrites", "branchesWrite")} ${suggestion.variant}/; ${counted(t, suggestion.canonicalCount, "writes", "write")} ${suggestion.canonical}/.`]
    : [`${suggestion.token}-… vs ${suggestion.token}/…`,
       `${counted(t, suggestion.renames.length, "branchUses", "branchesUse")} “-” where the rest of the repository uses “/”.`];
  return <div className="naming-suggestion">
    <div className="naming-heading">
      <Lightbulb size={13} />
      <div><strong>{title}</strong><span>{detail}</span></div>
      <button className="mini-icon" onClick={onDismiss} aria-label={t("dismissSuggestion", { title })} title={t("neverSuggestAgain")}><X size={13} /></button>
    </div>
    <ul>{suggestion.renames.map((rename) => <li key={rename.from}>
      <code title={`${rename.from} → ${rename.to}`}>{rename.from} → {rename.to}</code>
      <button className="outline-button small" disabled={busy} onClick={() => onRename(rename.from, rename.to)} title={t("prepareRename", { from: rename.from, to: rename.to })}>{t("rename")}</button>
    </li>)}</ul>
  </div>;
}

function presenceLabel(presence: Branch["presence"], t: Translate) {
  return presence === "local" ? t("branchLocal") : presence === "remote" ? t("branchRemote") : t("branchBoth");
}

/** Where the branch lives, at a glance: the machine, the cloud, or both. */
function PresenceBadge({ branch }: { branch: Branch }) {
  const { t } = useI18n();
  const detail = branch.remoteRef ? `${presenceLabel(branch.presence, t)} (${branch.remoteRef})` : presenceLabel(branch.presence, t);
  return <span className={`branch-presence ${branch.presence}`} title={detail} aria-label={detail} role="img">
    {branch.presence !== "remote" && <Laptop size={12} />}
    {branch.presence !== "local" && <Cloud size={12} />}
    {branch.presence === "both" && <BranchSyncBadge branch={branch} />}
  </span>;
}

function branchSyncText(branch: Branch, t: Translate) {
  const ahead = branch.remoteAhead ?? branch.ahead;
  const behind = branch.remoteBehind ?? branch.behind;
  return t(ahead && behind ? "copiesDiverged" : ahead ? "copyAhead" : behind ? "copyBehind" : "copiesSynced", { ahead, behind, ref: branch.remoteRef ?? branch.upstream ?? "" });
}

function BranchSyncBadge({ branch, hideSynced = false }: { branch: Branch; hideSynced?: boolean }) {
  const { t } = useI18n();
  const ahead = branch.remoteAhead ?? branch.ahead;
  const behind = branch.remoteBehind ?? branch.behind;
  // The current graph label already has a check; its tooltip still explains matching copies.
  if (hideSynced && !ahead && !behind) return null;
  return <span className={`branch-sync-badge ${ahead && behind ? "diverged" : ""}`} title={branchSyncText(branch, t)} aria-label={branchSyncText(branch, t)} role="img">{ahead && behind ? <GitFork size={11} /> : ahead ? <ArrowUpFromLine size={11} /> : behind ? <ArrowDownToLine size={11} /> : <Check size={11} />}</span>;
}

/**
 * One click prepares the switch as a plan; a double click just does it. The single-click action waits
 * out the double-click window so the same gesture never produces both.
 */
function branchTooltip(branch: Branch, defaultBranch: string | undefined, t: Translate) {
  const parts = [branch.name, presenceLabel(branch.presence, t)];
  if (branch.name === defaultBranch) parts.push(t("mainBranch"));
  // Integration is what tells you whether deleting the branch would lose anything.
  if (branch.mergedInto.length) parts.push(t("mergedInto", { branches: branch.mergedInto.join(t("and")) }));
  else if (!branch.isCurrent) parts.push(t("notMerged"));
  if (branch.checkedOutIn) parts.push(t("worktreeUse", { path: branch.checkedOutIn }));
  if (branch.stackedOn) parts.push(t("stackedOn", { branch: branch.stackedOn }));
  const lifecycle = lifecycleOf(branch.name);
  if (lifecycle !== "unknown") parts.push(t("lifecycle", { label: t(`lifecycle_${lifecycle}` as MessageKey) }));
  return parts.join(" · ");
}

/**
 * A click selects, a double click switches. Selecting is not a Git operation: it only decides which
 * branch the rest of the window is talking about, which is the thing you want far more often than a
 * checkout. Changing branch stays an explicit gesture — the double click, or the button on the row.
 */
function BranchRow({ branch, label, variant, merged, selected, defaultBranch, colour, depth, busy, register, onSelect, onActivate, onDelete, onContextMenu }: { branch: Branch; label: string; variant: boolean; merged: boolean; selected: boolean; defaultBranch?: string; colour: string; depth: number; busy: boolean; register: (node: HTMLButtonElement | null) => void; onSelect: () => void; onActivate: () => void; onDelete: () => void; onContextMenu: (event: ReactMouseEvent<HTMLDivElement>) => void }) {
  const { t } = useI18n();
  const isDefault = branch.name === defaultBranch;
  const protectedByPrefix = isProtectedBranch(branch.name);
  // Read once per render rather than per row: the panel redraws on every snapshot anyway.
  const stale = staleDays(branch, Date.now());
  const folder = !branch.isCurrent ? branch.checkedOutIn : undefined;
  const remoteOnly = branch.presence === "remote" ? branch.remoteRef : undefined;
  const switchLabel = folder ? t("openBranchWorktree") : remoteOnly ? t("receiveBranchChanges", { ref: remoteOnly }) : t("switchBranch", { name: branch.name });
  const switchTitle = folder ? `${switchLabel} · ${folder}` : remoteOnly ? switchLabel : t("switchBranchTitle", { name: branch.name });
  const clickHint = t(branch.isCurrent ? "currentBranchHint" : folder ? "worktreeOpenHint" : remoteOnly ? "doubleClickRemoteHint" : "branchClickHint");
  return <div onContextMenu={onContextMenu} onKeyDown={(event) => {
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      event.preventDefault(); const box = event.currentTarget.getBoundingClientRect();
      event.currentTarget.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: box.left + 20, clientY: box.bottom }));
    }
  }} className={`branch-row ${branch.isCurrent ? "current" : ""} ${selected ? "selected" : ""} ${merged ? "merged" : ""} ${branch.stackedOn ? "stacked" : ""} ${branch.presence}`}>
    <button ref={register} className="branch-main" style={{ paddingLeft: 8 + depth * 13 }} onClick={onSelect} onDoubleClick={onActivate} aria-current={branch.isCurrent} aria-pressed={selected} title={`${branchTooltip(branch, defaultBranch, t)}\n${clickHint}`}>
      <span className="branch-color" style={{ background: colour }} />
      {branch.stackedOn ? <GitFork size={14} className="branch-stack-icon" /> : <GitBranch size={14} />}
      {folder ? <span className="branch-worktree-name">
        <span className="branch-label">{label}</span>
        <span className="branch-worktree-path">{folder}</span>
      </span> : <span className="branch-label">{label}</span>}
      {variant && <span className="branch-variant" title={t("variantPrefix", { name: branch.name })}>{t("variant")}</span>}
      {merged && <span className="branch-merged" role="img" aria-label={t("mergedBadge", { branch: defaultBranch ?? "" })} title={t("mergedTitle", { branch: defaultBranch ?? "" })}><GitMerge size={12} /></span>}
      {branch.checkedOutIn && !folder && <span className="branch-worktree" role="img" aria-label={t("worktreeBadge", { path: branch.checkedOutIn })} title={t("worktreeBadge", { path: branch.checkedOutIn })}><TreePine size={12} /></span>}
      {protectedByPrefix && <span className="branch-protected" role="img" aria-label={t("protectedBadge")} title={t("protectedTitle")}><ShieldCheck size={12} /></span>}
      {stale > 0 && <span className="branch-stale" role="img" aria-label={t("staleBadge", { days: stale })} title={t("staleTitle", { days: stale })}><Clock3 size={12} /></span>}
      <PresenceBadge branch={branch} />
      {branch.isCurrent && <Check size={13} className="current-indicator" aria-label={t("current")} />}
      {isDefault && <span className="current-pill">{t("primary")}</span>}
      {(branch.ahead > 0 || branch.behind > 0) && <span className="ahead-behind">{branch.ahead > 0 ? `↑${branch.ahead}` : ""}{branch.behind > 0 ? ` ↓${branch.behind}` : ""}</span>}
    </button>
    {!branch.isCurrent && <button className={`branch-switch${folder ? " open-worktree" : ""}`} onClick={onActivate} disabled={busy} aria-label={folder ? switchTitle : switchLabel} title={switchTitle}>
      {folder ? <><TreePine size={12} /> <span>{switchLabel}</span></> : remoteOnly ? <CloudDownload size={12} /> : <ArrowLeftRight size={12} />}
    </button>}
    {!branch.isCurrent && !isDefault && !protectedByPrefix && branch.presence !== "remote" && <button className="branch-delete" onClick={onDelete} disabled={busy} aria-label={t("deleteBranch", { name: branch.name })} title={branch.mergedInto.length ? t("deleteMergedBranch", { name: branch.name, branches: branch.mergedInto.join(t("and")) }) : t("deleteUnmergedBranch", { name: branch.name })}><Trash2 size={12} /></button>}
  </div>;
}

/**
 * A coarse "when" for the graph's margin. It only appears where it changes from the row above, so a
 * run of commits from the same day reads as one block instead of repeating itself on every line.
 */
function timeMarker(date: string, locale: Locale) {
  const value = Date.parse(date);
  if (Number.isNaN(value)) return "";
  const startOfDay = (time: number) => { const day = new Date(time); day.setHours(0, 0, 0, 0); return day.valueOf(); };
  const days = Math.round((startOfDay(Date.now()) - startOfDay(value)) / 86_400_000);
  const formatter = new Intl.RelativeTimeFormat(localeTag(locale), { numeric: "auto" });
  if (days < 7) return formatter.format(-Math.max(days, 0), "day");
  if (days < 30) return formatter.format(-Math.round(days / 7), "week");
  if (days < 365) return formatter.format(-Math.round(days / 30), "month");
  return formatter.format(-Math.round(days / 365), "year");
}

type FileKind = "added" | "modified" | "deleted" | "renamed" | "conflict";

/** Conflicts first: "DU" or "AA" is a file both sides touched, whatever else its letters say. */
function fileKind(code: string): FileKind {
  if (code.includes("U") || code === "AA" || code === "DD") return "conflict";
  if (code.includes("?") || code.includes("A")) return "added";
  if (code.includes("R") || code.includes("C")) return "renamed";
  if (code.includes("D")) return "deleted";
  return "modified";
}

const fileKindIcons: Record<FileKind, LucideIcon> = {
  added: FilePlus, modified: FilePen, deleted: FileMinus, renamed: FileSymlink, conflict: AlertTriangle
};

function workSummary(files: FileChange[], t: Translate) {
  const counts = new Map<FileKind, number>();
  for (const file of files) counts.set(fileKind(file.code), (counts.get(fileKind(file.code)) ?? 0) + 1);
  const words: Record<FileKind, [MessageKey, MessageKey]> = {
    modified: ["summaryModifiedOne", "summaryModified"], added: ["summaryAddedOne", "summaryAdded"], deleted: ["summaryDeletedOne", "summaryDeleted"],
    renamed: ["summaryRenamedOne", "summaryRenamed"], conflict: ["summaryConflictOne", "summaryConflict"]
  };
  return (Object.keys(words) as FileKind[]).flatMap((kind) => {
    const count = counts.get(kind) ?? 0;
    return count ? [{ kind, count, label: t(words[kind][count === 1 ? 0 : 1], { count }) }] : [];
  });
}

/**
 * The whole repository as one graph, newest first: which branch each line of work belongs to, what
 * every commit said and how much it changed, and — above it all — the work that is not saved yet.
 */
function HistoryView({ snapshot, selection, filter, onFilterChange, focus, jumpTo, onFocus, onOpen, onLoaded, onCheckout, onWorktree, onMenu, sidebarHidden, onShowSidebar }: {
  snapshot: RepoSnapshot; selection: string; filter: string; onFilterChange: (value: string) => void;
  focus?: GraphFocus; jumpTo?: { hash: string; at: number }; onFocus: (focus: GraphFocus) => void;
  onOpen: (commit: Commit) => void; onLoaded: (commits: Commit[]) => void;
  onCheckout: (branch: string) => void; onMenu: (target: MenuTarget) => void;
  onWorktree: (path: string) => void;
  sidebarHidden: boolean; onShowSidebar: () => void;
}) {
  const { t, locale } = useI18n();
  const [prefs, setPrefs] = useState(() => readHistoryPrefs(snapshot.path));
  const [page, setPage] = useState<{ commits: Commit[]; hasMore: boolean; comparedTo?: string }>({ commits: [], hasMore: false });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  // Every load is numbered, so a slow answer for a scope the user already left cannot overwrite the
  // one they are looking at.
  const request = useRef(0);
  const scroller = useRef<HTMLDivElement>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const jumped = useRef(0);
  const [columns, setColumns] = useState<GraphColumnWidths>(readGraphColumns);

  const { byFamily, scope } = prefs;
  const branch = scope === "all" ? undefined : selection;

  const fetchPage = (skip: number) => {
    const id = ++request.current;
    setLoading(true);
    window.gitcat.loadHistory(snapshot.path, { scope, branch, skip }).then((next) => {
      if (request.current !== id) return;
      setPage((current) => ({
        commits: skip === 0 ? next.commits : [...current.commits, ...next.commits],
        hasMore: next.hasMore,
        comparedTo: next.comparedTo
      }));
      setError(undefined);
    }).catch((reason) => {
      if (request.current !== id) return;
      setError(cleanError(reason, t("fallbackReadHistory")));
    }).finally(() => {
      if (request.current === id) setLoading(false);
    });
  };

  useEffect(() => { fetchPage(0); }, [snapshot.path, snapshot.head, snapshot.stateId, scope, branch]);
  useEffect(() => { onLoaded(page.commits); }, [page.commits]);

  const update = (next: Partial<HistoryPrefs>) => {
    const merged = { ...prefs, ...next };
    setPrefs(merged);
    writeHistoryPrefs(snapshot.path, merged);
  };

  const needle = filter.trim().toLocaleLowerCase();
  const worktrees = useMemo(() => graphWorktrees(snapshot, scope, branch), [snapshot, scope, branch]);
  const workByHash = useMemo(() => new Map(worktrees.map(worktree => [worktreeWipHash(worktree), worktree])), [worktrees]);
  const listed = useMemo(
    () => needle ? page.commits : withWorktreeWork(page.commits, worktrees),
    [needle, page.commits, worktrees]
  );
  const graph = useMemo(
    () => buildCommitGraph(listed, snapshot.remotes, snapshot.defaultBranch),
    [listed, snapshot.remotes, snapshot.defaultBranch]
  );
  const rows = useMemo(() => new Map(graph.rows.map((row) => [row.commit.hash, row])), [graph]);
  const visible = useMemo(() => needle
    ? page.commits.filter((commit) => [commit.subject, commit.body ?? "", commit.author, commit.hash, ...commit.refs]
        .some((field) => field.toLocaleLowerCase().includes(needle)))
    : listed, [page.commits, listed, needle]);
  // A filtered list is a selection of commits, not a graph: the lanes between them no longer connect.
  const lanes = needle ? 0 : Math.min(graph.laneCount, maxLanes);
  const trackWidth = lanes ? Math.max(40, lanes * laneWidth + laneOffset) : 40;
  const columnStyle = {
    ...Object.fromEntries(Object.entries(columns).map(([column, width]) => [graphColumnVar[column as GraphColumn], `${width}px`])),
    "--track-w": `${columns.graph ?? trackWidth}px`
  } as CSSProperties;

  const setColumn = (column: GraphColumn, width: number | undefined) => setColumns((current) => {
    const next = { ...current };
    if (width === undefined) delete next[column]; else next[column] = clampGraphColumn(column, width);
    writeGraphColumns(next);
    return next;
  });

  /**
   * Dragging writes the width straight onto the scroller, so a long history does not re-render on
   * every pointer move; the width becomes state, and is remembered, when the drag ends. A grip on a
   * column's leading edge grows the column leftwards, so its delta is reversed.
   */
  const startColumnResize = (column: GraphColumn, side: "start" | "end") => (event: ReactPointerEvent<HTMLSpanElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const grip = event.currentTarget;
    const cell = grip.parentElement;
    const target = scroller.current;
    if (!cell || !target) return;
    const startX = event.clientX;
    const startWidth = cell.getBoundingClientRect().width;
    let width = startWidth;
    let moved = false;
    grip.setPointerCapture(event.pointerId);
    const move = (moveEvent: PointerEvent) => {
      moved = true;
      const delta = moveEvent.clientX - startX;
      width = clamp(startWidth + (side === "end" ? delta : -delta), ...graphColumnRange[column]);
      target.style.setProperty(graphColumnVar[column], `${width}px`);
    };
    const stop = () => {
      grip.releasePointerCapture(event.pointerId);
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", stop);
      grip.removeEventListener("pointercancel", stop);
      if (moved) setColumn(column, width);
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", stop);
    grip.addEventListener("pointercancel", stop);
  };

  const columnGrip = (column: GraphColumn, side: "start" | "end", label: string) => <span
    className={`column-grip ${side}`}
    role="separator"
    aria-orientation="vertical"
    aria-label={t("resizeColumn", { column: label })}
    aria-valuemin={graphColumnRange[column][0]}
    aria-valuemax={graphColumnRange[column][1]}
    tabIndex={0}
    title={`${t("resizeColumn", { column: label })} · ${t("resizePaneHint")}`}
    onPointerDown={startColumnResize(column, side)}
    onDoubleClick={() => setColumn(column, undefined)}
    onKeyDown={(event) => {
      const step = ({ ArrowLeft: -16, ArrowRight: 16 } as Record<string, number>)[event.key];
      const cell = event.currentTarget.parentElement;
      if (step === undefined || !cell) return;
      event.preventDefault();
      setColumn(column, cell.getBoundingClientRect().width + (side === "end" ? step : -step));
    }}
  />;
  const markers = useMemo(() => {
    let previous = "";
    return visible.map((commit) => {
      const label = commit.date ? timeMarker(commit.date, locale) : "";
      if (!label || label === previous) return "";
      previous = label;
      return label;
    });
  }, [visible, locale]);
  const isFocused = (commit: Commit) => workByHash.has(commit.hash)
    ? workByHash.get(commit.hash)!.isCurrent ? focus?.kind === "wip" : focus?.kind === "worktree" && focus.path === workByHash.get(commit.hash)!.path
    : focus?.kind === "commit" && (commit.hash === focus.commit.hash || commit.hash.startsWith(focus.commit.shortHash || focus.commit.hash));
  const focusCommit = (commit: Commit) => {
    const worktree = workByHash.get(commit.hash);
    onFocus(worktree ? worktree.isCurrent ? { kind: "wip" } : { kind: "worktree", path: worktree.path } : { kind: "commit", commit });
  };

  // Picking a branch in the sidebar brings its tip into view once, and never again on a later reload.
  useEffect(() => {
    if (!jumpTo || jumped.current === jumpTo.at) return;
    const target = visible.find((commit) => commit.hash.startsWith(jumpTo.hash) || jumpTo.hash.startsWith(commit.hash));
    const node = target && buttons.current.get(target.hash);
    if (!node) return;
    jumped.current = jumpTo.at;
    node.scrollIntoView({ block: "center" });
  }, [jumpTo, visible]);

  /** Up and down walk the graph the way a list of files is walked, and the details pane follows. */
  const walk = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const index = visible.findIndex(isFocused);
    const next = visible[Math.min(Math.max(index + (event.key === "ArrowDown" ? 1 : -1), 0), visible.length - 1)];
    if (!next || next === visible[index]) return;
    event.preventDefault();
    focusCommit(next);
    const node = buttons.current.get(next.hash);
    node?.focus();
    node?.scrollIntoView({ block: "nearest" });
  };

  const scopeLabels: Record<HistoryScope, string> = {
    all: t("allBranches"),
    branch: t("branchScope", { branch: selection }),
    "branch-only": t("branchOnlyScope", { branch: selection })
  };

  return <div className="graph-panel">
    <div className="graph-header">
      {sidebarHidden && <button className="mini-icon" onClick={onShowSidebar} aria-label={t("showBranchPanel")} title={t("showBranchPanel")}><PanelLeftOpen size={15} /></button>}
      <div className="graph-scope">
        <label className="scope-field"><GitBranch size={12} /><span className="visually-hidden">{t("historyScope")}</span><select aria-label={t("historyScope")} value={scope} onChange={(event) => update({ scope: event.target.value as HistoryScope })}>
          {(Object.keys(scopeLabels) as HistoryScope[]).map((value) => <option value={value} key={value}>{scopeLabels[value]}</option>)}
        </select></label>
        {scope === "branch-only" && <span className="scope-note">{page.comparedTo
          ? t("comparedTo", { branch: page.comparedTo })
          : t("noDefaultComparison")}</span>}
      </div>
      <div className="graph-header-right">
        <button className="graph-colour-toggle" aria-pressed={byFamily} onClick={() => update({ byFamily: !byFamily })} title={byFamily
          ? t("familyColourTitle")
          : t("positionColourTitle")}><Palette size={12} /> {byFamily ? t("byFamily") : t("byPosition")}</button>
        <span className="graph-count">{needle
          ? t("loadedCommits", { shown: visible.length, total: page.commits.length })
          : page.hasMore ? t("commitsMore", { count: page.commits.length }) : t("noMoreCommits", { count: page.commits.length })}</span>
        <div className="search-field commit-search"><Search size={13} /><input aria-label={t("searchCommits")} value={filter} onChange={(event) => onFilterChange(event.target.value)} placeholder={t("searchCommits")} /></div>
      </div>
    </div>
    {needle && <div className="graph-note">{t("filteredHistoryNote", { count: page.commits.length })}</div>}
    {error && <div className="graph-note error" role="alert">{error}</div>}
    <div className="graph-scroll" ref={scroller} style={columnStyle} onKeyDown={walk}>
      <div className="graph-columns">
        <span><span aria-hidden="true">{t("branchesAndTags")}</span>{columnGrip("refs", "end", t("branchesAndTags"))}</span>
        <span><span aria-hidden="true">{t("graphLabel")}</span>{columnGrip("graph", "end", t("graphLabel"))}</span>
        <span aria-hidden="true">{t("columnMessage")}</span>
        <span className="col-changes">{columnGrip("changes", "start", t("columnChanges"))}<span aria-hidden="true">{t("columnChanges")}</span></span>
        <span className="col-when">{columnGrip("when", "start", t("columnWhen"))}<span aria-hidden="true">{t("columnWhen")}</span></span>
      </div>
      {visible.length ? visible.map((commit, index) => <CommitRow
        key={commit.hash}
        commit={commit}
        work={workByHash.get(commit.hash)}
        head={commit.hash === snapshot.head}
        selected={isFocused(commit)}
        marker={markers[index]}
        row={rows.get(commit.hash)}
        lanes={lanes}
        remotes={snapshot.remotes}
        branches={snapshot.branches}
        worktrees={snapshot.worktrees ?? []}
        colour={byFamily ? familyColour(rows.get(commit.hash)?.family ?? "") : branchColor(index)}
        byFamily={byFamily}
        register={(node) => { if (node) buttons.current.set(commit.hash, node); else buttons.current.delete(commit.hash); }}
        onSelect={() => focusCommit(commit)}
        onOpen={() => {
          const worktree = workByHash.get(commit.hash);
          if (worktree && !worktree.isCurrent) onWorktree(worktree.path);
          else if (worktree) focusCommit(commit);
          else onOpen(commit);
        }}
        onCheckout={onCheckout}
        onMenu={(branch, x, y) => {
          focusCommit(commit);
          const worktree = workByHash.get(commit.hash);
          onMenu(worktree ? worktree.isCurrent ? { x, y, work: true } : { x, y, worktree: worktree.path } : { x, y, commit, branch });
        }}
      />) : !loading && (!snapshot.head && !needle
        ? <div className="graph-empty first-save" role="status"><GitCommitHorizontal size={26} /><strong>{t("firstSaveTitle")}</strong><span>{t(snapshot.isDirty ? "firstSaveWithFiles" : "firstSaveEmpty")}</span>{!snapshot.isDirty && <code>{snapshot.path}</code>}</div>
        : <div className="graph-empty"><GitCommitHorizontal size={26} /><strong>{t("noCommits")}</strong><span>{needle ? t("filterNoCommits") : scope === "branch-only" ? t("branchNoUniqueCommits", { branch: selection, base: page.comparedTo ?? t("primary") }) : t("branchNoHistory")}</span></div>)}
      {loading && <div className="graph-loading"><LoaderCircle className="spin" size={15} /> {t("readHistory")}</div>}
      {!loading && page.hasMore && !needle && <button className="load-more" onClick={() => fetchPage(page.commits.length)}>{t("loadMoreCommits")}</button>}
    </div>
  </div>;
}

const laneWidth = 20;
const laneOffset = 14;
const laneX = (lane: number) => lane * laneWidth + laneOffset;

/**
 * One row of the graph. The lines are an SVG stretched to whatever height the row ends up with, and
 * the node stays a DOM element so that stretching never turns the circle into an ellipse. Both are
 * anchored to the same midpoint, so the joint always lands on the node whatever the row measures.
 * A row with refs also draws the short rule that ties its labels to the node they name.
 */
function GraphLanes({ row, lanes, colour, byFamily, connector, dashed }: { row: GraphRow; lanes: number; colour: string; byFamily: boolean; connector: boolean; dashed: boolean }) {
  const width = lanes * laneWidth + laneOffset;
  const visible = (lane: number) => lane < lanes;
  const tone = (family: string) => byFamily ? familyColour(family) : "#4a4d4b";
  const dash = dashed ? "3 3" : undefined;
  // A fixed width, so a graph column dragged wider leaves room beside the lanes instead of stretching them.
  return <svg className="graph-lanes" viewBox={`0 0 ${width} 100`} preserveAspectRatio="none" style={{ width }} aria-hidden="true">
    {connector && visible(row.lane) && <line className="ref-link" x1={0} y1={50} x2={laneX(row.lane)} y2={50} stroke={colour} />}
    {row.through.filter((line) => visible(line.lane)).map((line) =>
      <line key={`t${line.lane}`} x1={laneX(line.lane)} y1={0} x2={laneX(line.lane)} y2={100} stroke={tone(line.family)} />)}
    {row.incoming.filter(visible).map((lane) => lane === row.lane
      ? <line key={`i${lane}`} x1={laneX(lane)} y1={0} x2={laneX(lane)} y2={50} stroke={colour} />
      : <path key={`i${lane}`} d={`M ${laneX(lane)} 0 L ${laneX(lane)} 20 Q ${laneX(lane)} 50 ${laneX(row.lane)} 50`} fill="none" stroke={colour} />)}
    {row.outgoing.filter(visible).map((lane) => lane === row.lane
      ? <line key={`o${lane}`} x1={laneX(lane)} y1={50} x2={laneX(lane)} y2={100} stroke={colour} strokeDasharray={dash} />
      : <path key={`o${lane}`} d={`M ${laneX(row.lane)} 50 Q ${laneX(lane)} 50 ${laneX(lane)} 80 L ${laneX(lane)} 100`} fill="none" stroke={colour} strokeDasharray={dash} />)}
  </svg>;
}

/** Same name, same colour, on every machine: the tone comes from the author, not from the list. */
function authorTone(key: string) {
  let hash = 2166136261;
  for (let index = 0; index < key.length; index += 1) { hash ^= key.charCodeAt(index); hash = Math.imul(hash, 16777619); }
  const hue = [14, 34, 56, 96, 128, 168, 190, 212, 246, 276, 302, 344][(hash >>> 0) % 12];
  return { background: `hsl(${hue} 30% 30%)`, color: `hsl(${hue} 75% 86%)` };
}

function initials(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? [words[0], words[words.length - 1]] : words;
  return letters.map((word) => [...word][0] ?? "").join("").toLocaleUpperCase() || "?";
}

/** Photo answers are kept for the session, and a photo that failed to load is not asked for again. */
const avatarUrls = new Map<string, string | undefined>();
const avatarLookups = new Map<string, Promise<string | undefined>>();
const missingAvatars = new Set<string>();

function lookupAvatar(key: string) {
  let lookup = avatarLookups.get(key);
  if (!lookup) {
    lookup = authorAvatarUrl(key).catch(() => undefined);
    void lookup.then((url) => avatarUrls.set(key, url));
    avatarLookups.set(key, lookup);
  }
  return lookup;
}

/** The author's photo laid over their initials, which stay underneath for as long as there is no photo. */
function AuthorPhoto({ email }: { email: string }) {
  const key = avatarKey(email);
  const [url, setUrl] = useState(() => key && !missingAvatars.has(key) ? avatarUrls.get(key) : undefined);
  useEffect(() => {
    let live = true;
    setUrl(key && !missingAvatars.has(key) ? avatarUrls.get(key) : undefined);
    if (key && !missingAvatars.has(key)) void lookupAvatar(key).then((next) => { if (live) setUrl(next); });
    return () => { live = false; };
  }, [key]);
  if (!url) return null;
  return <img className="author-photo" src={url} alt="" draggable={false} referrerPolicy="no-referrer" onError={() => { missingAvatars.add(key); setUrl(undefined); }} />;
}

function Avatar({ name, email, size }: { name: string; email: string; size: number }) {
  return <span className="avatar-chip" style={{ ...authorTone(email || name), width: size, height: size, fontSize: Math.round(size * 0.4) }} title={email ? `${name} <${email}>` : name} aria-hidden="true">{initials(name)}<AuthorPhoto email={email} /></span>;
}

/** Small counts stay exact; past a thousand lines the scale matters more than the last digit. */
function compactCount(value: number, locale: Locale) {
  return new Intl.NumberFormat(localeTag(locale), value >= 1_000 ? { notation: "compact", maximumFractionDigits: 1 } : {}).format(value);
}

/** Lines in and out, and a five-block bar for the proportion — the shape of a change, readable at a glance. */
function ChangeStats({ additions, deletions, files, binary = false }: { additions: number; deletions: number; files?: number; binary?: boolean }) {
  const { t, locale } = useI18n();
  const total = additions + deletions;
  const title = files === undefined ? undefined : t("commitStatsTitle", { files, additions, deletions });
  if (binary) return <span className="change-stats binary">{t("binaryFile")}</span>;
  if (!total) return <span className="change-stats empty" title={title}>{files ? counted(t, files, "file", "files") : "—"}</span>;
  const added = Math.round((additions / total) * 5);
  return <span className="change-stats" title={title}>
    {additions > 0 && <span className="stat-add">+{compactCount(additions, locale)}</span>}
    {deletions > 0 && <span className="stat-del">−{compactCount(deletions, locale)}</span>}
    <span className="stat-bar" aria-hidden="true">{Array.from({ length: 5 }, (_, index) => <i key={index} className={index < added ? "add" : "del"} />)}</span>
  </span>;
}

function CommitRow({ commit, row, lanes, remotes, branches, worktrees, colour, byFamily, selected, head, marker, work, register, onSelect, onOpen, onCheckout, onMenu }: {
  commit: Commit; row?: GraphRow; lanes: number; remotes: string[]; branches: Branch[]; colour: string; byFamily: boolean;
  worktrees: Worktree[];
  selected: boolean; head: boolean; marker: string;
  work?: Worktree;
  register: (node: HTMLButtonElement | null) => void; onSelect: () => void; onOpen: () => void;
  onCheckout: (branch: string) => void; onMenu: (branch: string | undefined, x: number, y: number) => void;
}) {
  const { t, locale } = useI18n();
  const lane = row && lanes ? Math.min(row.lane, lanes - 1) : 0;
  const chips = work ? [] : refChips(commit.refs, remotes);
  const [first, ...rest] = chips;
  // "+N" opens every label on the commit, stacked over the rows below, the way the row would show them
  // if it were tall enough. It closes on a click elsewhere or Escape.
  const [stackOpen, setStackOpen] = useState(false);
  const stackRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!stackOpen) return;
    const close = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!stackRef.current?.contains(target) && !moreRef.current?.contains(target)) setStackOpen(false);
    };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setStackOpen(false); };
    document.addEventListener("pointerdown", close, true);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", close, true); document.removeEventListener("keydown", escape); };
  }, [stackOpen]);
  const pr = pullRequestReference(commit.subject);
  const merge = commit.parents.length > 1;
  const chipBranch = (chip: RefChip) => branches.find(branch => branch.presence !== "remote" && (chip.kind === "remote" ? branch.remoteRef === chip.ref : branch.name === chip.label));
  const chipWorktree = (chip: RefChip) => chip.kind === "head" || chip.kind === "local"
    ? worktrees.find(worktree => worktree.branch === chip.label && !worktree.bare) : undefined;
  const chipTitle = (chip: RefChip) => `${chip.ref ?? chip.label} · ${t(chip.kind === "remote" ? "remoteCopyTitle" : chip.remoteRefs?.length ? "branchBoth" : "localCopyTitle")}${chipBranch(chip)?.remoteRef ? ` · ${branchSyncText(chipBranch(chip)!, t)}` : ""}`;
  const node = work ? "wip" : merge ? "merge" : "avatar";
  // A branch label is the branch: a double click moves there, a right click is about that branch.
  const branchOf = (chip?: RefChip) => chip && chip.kind !== "tag" ? chip.ref ? `refs/remotes/${chip.ref}` : chip.label : undefined;
  const chipEvents = (chip: RefChip) => chip.kind === "tag" ? {} : {
    onDoubleClick: (event: ReactMouseEvent) => { event.stopPropagation(); if (chip.kind !== "head") onCheckout(branchOf(chip)!); },
    onContextMenu: (event: ReactMouseEvent) => { event.preventDefault(); event.stopPropagation(); onMenu(branchOf(chip), event.clientX, event.clientY); }
  };
  const size = node === "merge" ? 10 : 20;
  const chipTag = (chip: RefChip) => {
    const branch = chipBranch(chip);
    const folder = chipWorktree(chip);
    const hint = t(chip.kind === "remote" ? "doubleClickRemoteHint" : chip.kind === "head"
      ? "currentBranchHint" : folder ? "worktreeOpenHint" : "doubleClickSwitchHint");
    return <span className={`ref-tag ${chip.kind} ${branch?.remoteAhead && branch.remoteBehind ? "diverged" : ""}`}
      key={`${chip.kind}:${chip.ref ?? chip.label}`} title={`${chip.kind === "tag" ? chip.label : chipTitle(chip)}${chip.kind === "tag" ? "" : `\n${hint}`}`} {...chipEvents(chip)}>
      {chip.kind === "head" && <span role="img" aria-label={t("currentBranchHint")} title={t("currentBranchHint")}><Check size={11} /></span>}
      {chip.kind === "tag" ? <Tag size={11} /> : chip.kind === "remote" ? <Cloud size={11} /> : folder
        ? <span className="ref-worktree" data-worktree-path={folder.path} role="img" aria-label={t("worktreeBadge", { path: folder.path })} title={`${folder.path}\n${hint}`}>
            {folder.isMain ? <Laptop size={11} /> : <TreePine size={11} />}
          </span> : <Laptop size={11} />}
      {chip.remoteRefs?.map(ref => <button type="button" className="ref-cloud" key={ref} title={t("receiveBranchChanges", { ref })} aria-label={t("receiveBranchChanges", { ref })}
        onClick={event => { event.stopPropagation(); onCheckout(`refs/remotes/${ref}`); }}
        onDoubleClick={event => event.stopPropagation()}
        onContextMenu={event => { event.preventDefault(); event.stopPropagation(); onMenu(`refs/remotes/${ref}`, event.clientX, event.clientY); }}><Cloud size={11} /></button>)}
      <span>{chip.kind === "remote" ? chip.ref : chip.label}</span>
      {branch?.remoteRef && <BranchSyncBadge branch={branch} hideSynced={chip.kind === "head"} />}
    </span>;
  };
  return <div
    className={`commit-row ${selected ? "selected" : ""} ${head ? "head" : ""} ${work ? "wip" : ""}`}
    style={{ "--lane": colour } as CSSProperties}
    data-hash={commit.hash}
    data-worktree-path={work?.path}
    onClick={onSelect}
    onDoubleClick={onOpen}
    onKeyDown={(event) => {
      if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
        event.preventDefault(); event.stopPropagation(); const box = event.currentTarget.getBoundingClientRect();
        onMenu(branchOf(first), box.left + 20, box.bottom);
      }
    }}
    onContextMenu={(event) => { event.preventDefault(); onMenu(branchOf(first), event.clientX, event.clientY); }}
  >
    <div className="commit-refs">
      {first && chipTag(first)}
      {rest.length > 0 && <button
        ref={moreRef}
        className="ref-tag more"
        aria-expanded={stackOpen}
        aria-label={t("showAllRefs", { count: chips.length })}
        title={rest.map(chipTitle).join("\n")}
        onClick={(event) => { event.stopPropagation(); setStackOpen((open) => !open); }}
        onDoubleClick={(event) => event.stopPropagation()}
      >+{rest.length}</button>}
      {first && <span className="ref-connector" />}
    </div>
    {stackOpen && <div className="ref-stack" ref={stackRef} role="group" aria-label={t("showAllRefs", { count: chips.length })}>{chips.map(chipTag)}</div>}
    <div className="graph-track">
      {row && lanes > 0 ? <GraphLanes row={row} lanes={lanes} colour={colour} byFamily={byFamily} connector={Boolean(first)} dashed={Boolean(work)} /> : <span className="track-line" />}
      <span className={`commit-node ${node}`} style={{ left: laneX(lane) - size / 2, borderColor: colour, ...(node === "avatar" ? authorTone(commit.email || commit.author) : node === "merge" ? { background: colour } : {}) }} title={work ? undefined : `${commit.author} · ${formatDateFull(commit.date, locale)}`}>
        {node === "avatar" ? <>{initials(commit.author)}<AuthorPhoto email={commit.email} /></> : node === "wip" ? <PencilLine size={10} /> : null}
      </span>
    </div>
    <button className="commit-content" ref={register} aria-pressed={selected} aria-label={work ? t("inspectWork", { branch: work.branch ?? work.head.slice(0, 7) }) : t("inspectCommit", { hash: commit.shortHash, subject: commit.subject })}>
      {work ? <>
        <span className="wip-tag">{t("unsavedShort")}</span>
        <span className="commit-subject">{!work.isCurrent && `${work.branch ?? work.head.slice(0, 7)} · `}{workSummary(work.changes ?? [], t).map(item => item.label).join(" · ")}</span>
      </> : <>
        {pr && <span className="pr-badge" title={t("prReferenceNote")}>PR #{pr}</span>}
        {merge && <GitMerge size={12} className="merge-marker" />}
        <span className="commit-subject" title={commit.subject}>{commit.subject || t("commitWithoutMessage")}</span>
        {commit.body && <span className="commit-body">{commit.body.replace(/\s+/g, " ")}</span>}
      </>}
    </button>
    <div className="commit-changes">
      {work ? <span className="change-stats wip-count">{counted(t, work.changes?.length ?? 0, "file", "files")}</span>
        : commit.stats && <ChangeStats additions={commit.stats.additions} deletions={commit.stats.deletions} files={commit.stats.files} />}
    </div>
    <div className="commit-when" title={commit.date ? formatDateFull(commit.date, locale) : undefined}>{marker && <span>{marker}</span>}</div>
  </div>;
}

function WorktreeInspector({ worktree, onOpen }: { worktree: Worktree; onOpen: () => void }) {
  const { t } = useI18n();
  return <section className="worktree-preview">
    <h3><TreePine size={16} /> {worktree.branch ?? worktree.head.slice(0, 7)}</h3>
    <code>{worktree.path}</code>
    <p>{t("worktreePreviewNote")}</p>
    <button className="outline-button" onClick={onOpen}><FolderOpen size={14} /> {t("openWorktreeAction")}</button>
    <ul>{worktree.changes?.map(change => <li key={change.path}><span>{changeStatus(change.xy ?? change.code, t)}</span><code>{change.path}</code></li>)}</ul>
  </section>;
}

function changeStatus(code: string, t: Translate) {
  if (code.includes("?")) return t("untracked");
  if (code.includes("R")) return t("renamed");
  if (code.includes("C")) return t("copied");
  if (code.includes("A")) return t("added");
  if (code.includes("D")) return t("deleted");
  if (code.includes("U")) return t("conflict");
  return t("modified");
}

/**
 * The repository bar: where you are, the everyday Git verbs, and the next step for this branch. The
 * verbs still go through a plan, so a click here explains itself before anything changes.
 */
function ProjectTools({ items }: { items: MenuEntry[] }) {
  const { t } = useI18n();
  const [menu, setMenu] = useState<{ x: number; y: number }>();
  return <>
    <button className="top-action" data-action="tools" aria-haspopup="menu" aria-expanded={Boolean(menu)}
      onClick={(event) => {
        const box = event.currentTarget.getBoundingClientRect();
        setMenu(menu ? undefined : { x: box.left, y: box.bottom + 5 });
      }}>{t("projectTools")}<ChevronDown size={14} /></button>
    {menu && <ContextMenu {...menu} label={t("projectTools")} items={items} onClose={() => setMenu(undefined)} />}
  </>;
}

function RepoToolbar({ snapshot, busy, refreshing, fetching, refreshDisabled, onRefresh, onFetch, onPull, onPush, onStash, onBranch, action, moreActions, next }: {
  snapshot: RepoSnapshot; busy: boolean; refreshing: boolean; fetching: boolean; refreshDisabled: boolean;
  onRefresh: () => void; onFetch: () => void; onPull: () => void; onPush: () => void; onStash: () => void; onBranch: () => void;
  action: ReactNode; moreActions: MenuEntry[]; next: NextActionId;
}) {
  const { t } = useI18n();
  const source = snapshot.branches.find((branch) => branch.isCurrent);
  const moreButton = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number }>();
  const closeMenu = () => { setMenu(undefined); moreButton.current?.focus(); };
  const openMenu = () => {
    const box = moreButton.current?.getBoundingClientRect();
    if (box) setMenu({ x: box.right, y: box.bottom + 5 });
  };
  useEffect(() => setMenu(undefined), [snapshot.path, snapshot.stateId, busy, next]);
  useEffect(() => {
    const listen = (event: KeyboardEvent) => {
      if (event.code !== "KeyG" || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.repeat || event.defaultPrevented) return;
      if (document.querySelector('[aria-modal="true"], [role="menu"]')) return;
      if (event.target instanceof HTMLElement && event.target.closest("input, textarea, select, [contenteditable]")) return;
      event.preventDefault();
      openMenu();
    };
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, []);
  const remote = snapshot.remotes.length > 0;
  const pending = Boolean(snapshot.pending || snapshot.conflicts.length);
  const entries: MenuEntry[] = [
    ...moreActions,
    { key: "fetch", icon: fetching ? LoaderCircle : CloudDownload, label: t("fetch"), hint: t(remote ? "fetchTitle" : "noRemoteFetchTitle"), onSelect: onFetch, disabled: refreshDisabled || !remote },
    ...(next === "get_latest" || next === "combine_diverged" ? [] : [{ key: "pull", icon: ArrowDownToLine, label: t("pull"), hint: t("pullTitle"), onSelect: onPull, disabled: busy }]),
    ...(next === "publish_saved" || next === "publish_branch" ? [] : [{ key: "push", icon: ArrowUpFromLine, label: t("push"), hint: t("pushTitle"), onSelect: onPush, disabled: busy }]),
    { key: "stash", icon: Archive, label: t("stash"), hint: t("stashTitle"), onSelect: onStash, disabled: busy || pending || !snapshot.isDirty || !snapshot.head },
    ...(next === "return_to_branch" ? [] : [{ key: "branch", icon: GitBranchPlus, label: t("newBranch"), onSelect: onBranch, disabled: busy }])
  ];
  return <div className="repo-toolbar">
    <div className="toolbar-context">
      <div className="toolbar-field branch"><span className="toolbar-caption">{t("toolbarBranch")}</span><strong title={snapshot.currentBranch}><GitBranch size={13} /><span>{snapshot.currentBranch}</span></strong></div>
      {source?.upstream && (source.ahead > 0 || source.behind > 0) && <span className="toolbar-sync" title={t("syncTitle", { ahead: source.ahead, behind: source.behind, upstream: source.upstream })}>
        {source.behind > 0 && <span><ArrowDownToLine size={11} />{source.behind}</span>}
        {source.ahead > 0 && <span><ArrowUpFromLine size={11} />{source.ahead}</span>}
      </span>}
    </div>
    <div className="toolbar-tools">
      <button className="tool-button" data-action="refresh" onClick={onRefresh} disabled={refreshDisabled} title={t("refreshTitle")}>
        {refreshing || fetching ? <LoaderCircle className="spin" size={16} /> : <RefreshCcw size={16} />}<span>{t("refreshStatus")}</span>
      </button>
      <button ref={moreButton} className="tool-button toolbar-more" aria-keyshortcuts="Alt+G"
        aria-label={t("toolbarMoreActions")} title={`${t("toolbarMoreActions")} (Alt+G)`}
        aria-haspopup="menu" aria-expanded={Boolean(menu)} onClick={() => menu ? closeMenu() : openMenu()}>
        <Ellipsis size={16} />
      </button>
    </div>
    <div className={`toolbar-delivery ${snapshot.isDirty ? "is-dirty" : "is-saved"}`}>
      {action}
    </div>
    {menu && <ContextMenu {...menu} items={entries} label={t("toolbarMoreActions")} onClose={closeMenu} />}
  </div>;
}

type OverviewHandlers = {
  onActivate: (name: string) => void;
  onGuide: () => void; onNewBranch: () => void; onSave: () => void; onIntegrate: () => void;
  onPull: () => void; onConnectRemote: () => void;
  onPrepare: (operation: Operation, args?: Record<string, string>) => void;
};

const overviewStorageKey = "gitcat-work-overview-details";

function readOverviewCollapsed() {
  try { return localStorage.getItem(overviewStorageKey) !== "open"; } catch { return true; }
}

/**
 * Where the work is, in the four places it can be, and the one step that moves it on. Edits, saves,
 * integration and publishing are separate facts here, so a save is never mistaken for a backup and a
 * merge on this computer is never mistaken for a published one. Every button opens an existing flow
 * that still shows its plan before Git runs; the Git term is offered underneath, never required.
 */
function WorkOverviewStrip({ snapshot, fetchedAt, busy, handlers, toolbar }: {
  snapshot: RepoSnapshot; fetchedAt?: string; busy: boolean; handlers: OverviewHandlers;
  toolbar: (action: ReactNode, moreActions: MenuEntry[], next: NextActionId) => ReactNode;
}) {
  const { t, locale } = useI18n();
  const [collapsed, setCollapsed] = useState(readOverviewCollapsed);
  const detailsId = useId();
  const toggle = () => setCollapsed((value) => {
    try { localStorage.setItem(overviewStorageKey, value ? "open" : "collapsed"); } catch { /* only a preference */ }
    return !value;
  });
  const overview = workOverview(snapshot, { fetchedAt });
  const { edited, integration, published, freshness, next } = overview;
  const files = (count: number) => counted(t, count, "file", "files");
  const commits = (count: number) => counted(t, count, "commit", "commits");
  const target = integration.target;
  const remote = published.remote ?? t("theRemote");

  const editedCell = overview.conflicts
    ? { value: t("overviewConflicts", { files: files(overview.conflicts) }), note: t("overviewEditedNote"), tone: "attention" }
    : edited.count ? { value: t("overviewEditedSome", { files: files(edited.count) }), note: t("overviewEditedNote"), tone: "attention" }
    : { value: t("overviewEditedNone"), tone: "calm" };
  const localOnly = published.state === "no_remote" || published.state === "no_upstream";
  const savedCell = overview.detached ? { value: t("overviewSavedDetached"), tone: "attention" }
    : !overview.saved.hasCommits ? { value: t("overviewSavedNone"), tone: "muted" }
    : published.ahead ? { value: t("overviewSavedLocal", { commits: commits(published.ahead) }), note: t("overviewNotBackup"), tone: "attention" }
    : localOnly ? { value: t("overviewSavedAllLocal"), note: t("overviewNotBackup"), tone: "attention" }
    : published.state === "behind" ? { value: t("overviewSavedBehind"), tone: "calm" }
    : { value: t("overviewSavedPublished"), tone: "calm" };
  const integratedNote = integration.state !== "integrated" ? undefined
    : !integration.targetTracked ? t("overviewTargetLocal", { target: target! })
    : integration.targetUnpublished ? t("overviewTargetUnpublished", { target: target!, commits: commits(integration.targetUnpublished) })
    : t("overviewTargetPublished", { target: target! });
  const integrationCell = integration.state === "on_target" ? { value: t("overviewOnTarget", { target: target! }), tone: "calm" }
    : integration.state === "integrated" ? { value: t(integration.targetTracked && !integration.targetUnpublished ? "overviewIncluded" : "overviewIncludedHere"), note: integratedNote, tone: integration.targetTracked && !integration.targetUnpublished ? "calm" : "attention" }
    : integration.state === "not_integrated" ? { value: integration.notIntegrated ? t("overviewNotIntegratedCount", { commits: commits(integration.notIntegrated), target: target! }) : t("overviewNotIntegrated", { target: target! }), tone: "attention" }
    : integration.state === "no_target" ? { value: t("overviewNoTarget"), tone: "muted" }
    : { value: t("overviewNothingToCompare"), tone: "muted" };
  const freshnessNote = freshness.state === "unknown" ? t("overviewFreshUnknown")
    : freshness.state === "checked" ? t("overviewFreshChecked", { when: relativeTime(freshness.checkedAt!, locale) })
    : freshness.state === "stale" ? t("overviewFreshStale", { when: relativeTime(freshness.checkedAt!, locale) }) : undefined;
  const publishedCell = published.state === "no_remote" ? { value: t("overviewNoRemote"), tone: "attention" }
    : published.state === "no_upstream" ? { value: t("overviewNoUpstream"), tone: "attention" }
    : published.state === "in_sync" ? { value: t("overviewInSync"), tone: freshness.state === "checked" ? "calm" : "muted" }
    : published.state === "ahead" ? { value: t("overviewAhead", { commits: commits(published.ahead) }), tone: "attention" }
    : published.state === "behind" ? { value: t("overviewBehind", { commits: counted(t, published.behind, "newCommitWord", "newCommits") }), tone: "attention" }
    : published.state === "diverged" ? { value: t("overviewDiverged", { ahead: commits(published.ahead), behind: commits(published.behind) }), tone: "attention" }
    : { value: t("overviewNothingToPublish"), tone: "muted" };
  const cells = [
    { key: "edited", icon: Laptop, caption: t("overviewEdited"), ...editedCell },
    { key: "saved", icon: GitCommitHorizontal, caption: t("overviewSaved"), ...savedCell },
    { key: "integrated", icon: GitMerge, caption: target ? t("overviewIn", { target }) : t("overviewInNoTarget"), ...integrationCell },
    { key: "published", icon: Cloud, caption: published.remote ? t("overviewPublishedTo", { remote: published.remote }) : t("overviewPublished"), ...publishedCell, note: freshnessNote }
  ];

  const values = {
    operation: overview.pending ? pendingLabel(overview.pending, t) : t("guideTitle_none"),
    files: files(edited.count), remote, target: next.target ?? target ?? "",
    commits: commits(next.action === "get_latest" ? published.behind : next.action === "publish_target" ? integration.targetUnpublished ?? 0 : published.ahead),
    ahead: commits(published.ahead), behind: commits(published.behind)
  };
  const key = (suffix: string) => `next_${next.action}${suffix}` as MessageKey;
  const button = (label: string, onClick: () => void) =>
    <button className="primary-button" disabled={busy} onClick={onClick}>{label}</button>;
  let action: ReactNode;
  const moreActions: MenuEntry[] = [];
  switch (next.action) {
    case "finish_pending": action = button(t(key("_button")), handlers.onGuide); break;
    case "return_to_branch": action = button(t(key("_button")), handlers.onNewBranch); break;
    case "save_changes": case "first_save": action = button(t("next_save_changes_button"), handlers.onSave); break;
    case "combine_diverged":
      if (next.upstream) {
        const onto = next.upstream;
        action = button(t("next_combine_merge_button"), handlers.onPull);
        moreActions.push({ key: "rebase", icon: GitFork, label: t("next_combine_rebase_button"),
          onSelect: () => handlers.onPrepare("rebase", { onto }), disabled: busy });
      }
      break;
    case "get_latest": action = button(t(key("_button")), handlers.onPull); break;
    case "connect_remote": action = button(t(key("_button")), handlers.onConnectRemote); break;
    case "publish_branch": action = button(t("next_publish_button"), () => handlers.onPrepare("push", next.remote ? { setUpstream: next.remote } : {})); break;
    case "publish_saved": action = button(t("next_publish_count_button", values), () => handlers.onPrepare("push")); break;
    case "open_target": case "prepare_target": action = button(t(key("_button"), values), () => handlers.onActivate(next.target!)); break;
    case "integrate": action = button(t(key("_button")), handlers.onIntegrate); break;
    case "publish_target": action = button(t(key("_button"), values), () => handlers.onPrepare("checkout", { name: next.target! })); break;
  }
  const detail = t(key("_detail"), values);
  const title = t(`next_${next.action}` as MessageKey, values);
  const source = snapshot.branches.find((branch) => branch.isCurrent);
  const canIntegrate = source && availableIntegrationTarget(snapshot) && (snapshot.isDirty || integration.state === "not_integrated");
  if (canIntegrate && next.action !== "integrate") moreActions.push({
    key: "integrate", icon: GitMerge,
    label: t(snapshot.isDirty ? "saveAndIntegrate" : "integrateInto", { target: target! }),
    onSelect: handlers.onIntegrate, disabled: busy
  });
  const summary = [
    { key: "edited", icon: overview.pending || overview.conflicts || overview.detached ? AlertTriangle : edited.count ? CircleDot : Check,
      value: overview.pending ? pendingLabel(overview.pending, t) : overview.detached ? savedCell.value : edited.count || overview.conflicts ? editedCell.value : overview.saved.hasCommits ? t("overviewEditedNone") : savedCell.value,
      tone: overview.pending || overview.detached ? "attention" : editedCell.tone },
    { key: "published", icon: Cloud, value: localOnly && overview.saved.hasCommits ? t("overviewLocalOnly")
      : published.state === "in_sync" && freshness.state !== "checked" ? t("overviewRemoteUnchecked")
      : publishedCell.value, tone: publishedCell.tone },
    { key: "integrated", icon: GitMerge, value: integration.state === "integrated" ? t("overviewSavedIn", { target: target! }) : integrationCell.value, tone: integrationCell.tone }
  ];
  return <>
    {toolbar(action, moreActions, next.action)}
    <section className={`work-overview ${collapsed ? "collapsed" : ""}`} aria-label={t("overviewLabel")} data-next={next.action}>
      <div className="overview-summary">
        <ul className="overview-statuses">
          {summary.filter(item => item.key !== "integrated" || integration.state === "integrated" || integration.state === "not_integrated").map((item) => <li key={item.key} className={`overview-status tone-${item.tone}`}><item.icon size={13} aria-hidden="true" /><span>{item.value}</span></li>)}
        </ul>
        <button className="overview-toggle" onClick={toggle} aria-expanded={!collapsed} aria-controls={detailsId}>
          {t("overviewDetails")}<ChevronDown size={13} className={collapsed ? "" : "open"} />
        </button>
      </div>
      {!collapsed && <div className="overview-details" id={detailsId}>
        <dl className="overview-stages">
          {cells.map((cell) => <div key={cell.key} className={`overview-stage tone-${cell.tone}`} data-stage={cell.key}>
            <dt className="overview-caption"><cell.icon size={13} aria-hidden="true" />{cell.caption}</dt>
            <dd><strong>{cell.value}</strong>{cell.note && <small>{cell.note}</small>}</dd>
          </div>)}
        </dl>
        <div className="overview-next">
          <div className="overview-next-text">
            <span className="overview-caption">{t("overviewNext")}</span>
            <strong>{title}</strong>
            <small>{detail}</small>
            <code className="overview-git">{t("overviewGitHint", { command: next.git })}</code>
          </div>
        </div>
      </div>}
    </section>
  </>;
}

type FileListMode = "path" | "tree";
const fileListStorageKey = "gitcat-file-list-mode";

function readFileListMode(): FileListMode {
  try { return localStorage.getItem(fileListStorageKey) === "tree" ? "tree" : "path"; }
  catch { return "path"; }
}

/** How many files of each kind, and how many lines in and out when they were counted. */
function ChangeSummary({ files, stats }: { files: FileChange[]; stats?: Record<string, FileStats> }) {
  const { t } = useI18n();
  const totals = stats && Object.values(stats).reduce((sum, file) => ({ additions: sum.additions + file.additions, deletions: sum.deletions + file.deletions }), { additions: 0, deletions: 0 });
  return <div className="change-summary">
    {workSummary(files, t).map((item) => { const Icon = fileKindIcons[item.kind]; return <span key={item.kind} className={`kind-${item.kind}`}><Icon size={13} />{item.label}</span>; })}
    {totals && (totals.additions > 0 || totals.deletions > 0) && <ChangeStats additions={totals.additions} deletions={totals.deletions} files={files.length} />}
  </div>;
}

/** The uncommitted list's include/exclude controls. Commit details show the same list without them. */
type FileSelection = {
  excluded: Set<string>;
  disabled: boolean;
  onToggle: (file: FileChange) => void;
  onToggleAll: (include: boolean) => void;
  onIgnore: (file: FileChange) => void;
};

/**
 * The files a change touched, as a flat list of paths or as the folders they live in. Either way
 * each file says what happened to it and how much, and a click opens exactly that file's diff.
 */
function FileList({ files, stats, onOpen, selection }: { files: FileChange[]; stats?: Record<string, FileStats>; onOpen: (file: FileChange) => void; selection?: FileSelection }) {
  const { t } = useI18n();
  const [mode, setModeState] = useState<FileListMode>(readFileListMode);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const setMode = (next: FileListMode) => {
    setModeState(next);
    try { localStorage.setItem(fileListStorageKey, next); } catch { /* the default is fine */ }
  };
  const sorted = useMemo(() => [...files].sort((a, b) => a.path.localeCompare(b.path)), [files]);

  const fileRow = (file: FileChange, depth: number, label: string, folder: string, index: number) => {
    const kind = fileKind(file.code);
    const Icon = fileKindIcons[kind];
    const counts = stats?.[file.path];
    if (selection) {
      const included = !selection.excluded.has(file.path);
      const untracked = isUntracked(file);
      const partly = isPartlyStaged(file);
      const status = untracked ? t(included ? "newFileIncluded" : "newFileExcluded") : `${changeStatus(file.code, t)}${included ? "" : ` · ${t("leftOutOfSave")}`}`;
      return <div className={`change-row selectable kind-${kind}${included ? "" : " excluded"}`} key={`${file.path}-${index}`} style={{ paddingLeft: 8 + depth * 14 }} title={`${status} · ${file.from ? `${file.from} → ` : ""}${file.path}${partly ? `\n${t("partlyStagedHint")}` : ""}`}>
        <input type="checkbox" className="change-include" checked={included} disabled={selection.disabled} onChange={() => selection.onToggle(file)} aria-label={t(included ? "excludeFromSave" : "includeInSave", { path: file.path })} />
        <button className="change-open" onClick={() => onOpen(file)}>
          <span className="change-status"><Icon size={14} /><span className="visually-hidden">{status}</span></span>
          <span className="change-path">{folder && <span className="change-folder">{folder}</span>}<span className="change-name">{label}</span></span>
          {partly && <span className="change-badge">{t("partlyStagedBadge")}</span>}
          {counts && <ChangeStats additions={counts.additions} deletions={counts.deletions} binary={counts.binary} />}
        </button>
        {untracked && <button className="mini-icon change-ignore" onClick={() => selection.onIgnore(file)} disabled={selection.disabled} aria-label={t("ignoreFutureChanges", { path: file.path })} title={t("ignoreFutureChangesTitle")}><EyeOff size={13} /></button>}
      </div>;
    }
    const status = file.code.includes("?") ? t("newFileIncluded") : changeStatus(file.code, t);
    return <button className={`change-row kind-${kind}`} key={`${file.path}-${index}`} style={{ paddingLeft: 10 + depth * 14 }} onClick={() => onOpen(file)} title={`${status} · ${file.from ? `${file.from} → ` : ""}${file.path}`}>
      <span className="change-status"><Icon size={14} /><span className="visually-hidden">{status}</span></span>
      <span className="change-path">{folder && <span className="change-folder">{folder}</span>}<span className="change-name">{label}</span></span>
      {counts && <ChangeStats additions={counts.additions} deletions={counts.deletions} binary={counts.binary} />}
    </button>;
  };

  const tree = () => {
    const rows: ReactNode[] = [];
    let open: string[] = [];
    sorted.forEach((file, index) => {
      const parts = file.path.split("/");
      const folders = parts.slice(0, -1);
      // Close whatever the previous path had open that this one does not share, then open the rest.
      let shared = 0;
      while (shared < open.length && open[shared] === folders[shared]) shared += 1;
      open = open.slice(0, shared);
      for (let depth = shared; depth < folders.length; depth += 1) {
        const key = folders.slice(0, depth + 1).join("/");
        const hidden = folders.slice(0, depth).some((_, level) => collapsed.has(folders.slice(0, level + 1).join("/")));
        open.push(folders[depth]);
        if (hidden) continue;
        const isOpen = !collapsed.has(key);
        rows.push(<button key={`dir:${key}`} className="change-folder-row" style={{ paddingLeft: 10 + depth * 14 }} aria-expanded={isOpen} onClick={() => setCollapsed((current) => {
          const next = new Set(current);
          if (next.has(key)) next.delete(key); else next.add(key);
          return next;
        })}><ChevronRight size={12} className={`branch-chevron ${isOpen ? "open" : ""}`} /><Folder size={13} /><span>{folders[depth]}</span></button>);
      }
      const hidden = folders.some((_, level) => collapsed.has(folders.slice(0, level + 1).join("/")));
      if (!hidden) rows.push(fileRow(file, folders.length, parts[parts.length - 1], "", index));
    });
    return rows;
  };

  const includedCount = selection ? files.filter((file) => !selection.excluded.has(file.path)).length : 0;
  return <div className="file-list">
    <div className="file-list-toolbar">
      {selection
        ? <label className="select-all"><input type="checkbox" checked={includedCount === files.length} disabled={selection.disabled}
            ref={(node) => { if (node) node.indeterminate = includedCount > 0 && includedCount < files.length; }}
            onChange={() => selection.onToggleAll(includedCount < files.length)} aria-label={t("includeAllFiles")} />
          <span>{t("selectedOfFiles", { selected: includedCount, total: files.length })}</span></label>
        : <span>{counted(t, files.length, "file", "files")}</span>}
      <div className="mode-toggle" role="group" aria-label={t("fileListMode")}>
        <button className={mode === "path" ? "active" : ""} aria-pressed={mode === "path"} onClick={() => setMode("path")} title={t("pathView")}><List size={13} /><span>{t("pathView")}</span></button>
        <button className={mode === "tree" ? "active" : ""} aria-pressed={mode === "tree"} onClick={() => setMode("tree")} title={t("treeView")}><ListTree size={13} /><span>{t("treeView")}</span></button>
      </div>
    </div>
    <div className="change-list">
      {mode === "path" ? sorted.map((file, index) => {
        const cut = file.path.lastIndexOf("/");
        return fileRow(file, 0, file.path.slice(cut + 1), cut >= 0 ? file.path.slice(0, cut + 1) : "", index);
      }) : tree()}
    </div>
  </div>;
}

/**
 * The uncommitted work: what changed, which of it goes into the next save, and the form that turns
 * the ticked files into a saved version. Unticked files are listed too, so leaving one out is a
 * visible decision rather than something that happens to it.
 */
function ChangesView({ readiness, snapshot, delivery, busy, configured, onIgnore, onDiscard }: {
  readiness: ReadinessState;
  snapshot: RepoSnapshot;
  delivery: ReturnType<typeof useCommitDelivery>;
  busy: boolean;
  configured: boolean;
  onIgnore: (file: FileChange) => void;
  onDiscard: (file: FileChange) => void;
}) {
  const { attention, excluded, generating, merge, message, selected, stale, suggestionOutdated, withheld } = delivery;
  const [preview, setPreview] = useState<"selected" | { path: string }>();
  const file = typeof preview === "object" ? snapshot.changes.find((change) => change.path === preview.path) : undefined;
  const { t } = useI18n();
  const viewRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!attention || attention.path !== snapshot.path) return;
    const selector = attention.target === "description" || attention.target === "form" ? "#commit-description"
      : attention.target === "selection" ? ".select-all input"
      : ".delivery-stale button";
    viewRef.current?.querySelector<HTMLElement>(selector)?.focus();
  }, [attention?.sequence, snapshot.path]);
  const saveShortcut = window.gitcat.platform === "darwin" ? "⌘ Enter" : "Ctrl + Enter";
  const hasChanges = snapshot.changes.length > 0;
  const canMerge = availableIntegrationTarget(snapshot);
  const pending = Boolean(snapshot.pending || snapshot.conflicts.length);
  const canSave = !pending && snapshot.currentBranch !== "HEAD";
  const leftOut = snapshot.changes.length - selected.length;
  const save = () => delivery.prepareCommit(Boolean(canMerge && merge));
  const partly = selected.filter(isPartlyStaged).length;
  // Before the first save, or whenever Git or the author is missing, the checklist says so up front;
  // otherwise one line under the form says who the save will be signed as.
  const report = readiness.report?.repoPath === snapshot.path ? readiness.report : undefined;
  const needsSetup = Boolean(report && (report.git.status !== "ok" || report.author.status !== "ok"));
  const author = report?.author.status === "ok" ? report.author : undefined;
  return <div className="changes-view" ref={viewRef}>
    <div className="detail-head"><span className="detail-kind"><PencilLine size={13} />{t("uncommittedHeading")}</span><span className="detail-branch" title={snapshot.currentBranch}><GitBranch size={12} /><span>{snapshot.currentBranch}</span></span></div>
    {!canSave && <p className="file-inclusion-note" role="status">{t(pending ? "pendingBeforeSave" : "next_return_to_branch_detail")}</p>}
    {canSave && (needsSetup || (!snapshot.head && report)) && <ReadinessChecklist readiness={readiness} items={["git", "author"]} t={t} compact title={t("readinessSaveTitle")} />}
    {hasChanges ? <>
      {!snapshot.head && <p className="file-inclusion-note first-save-note" role="note">{t("firstSaveNote")}</p>}
      <ChangeSummary files={canSave ? selected : snapshot.changes} />
      <FileList files={snapshot.changes} onOpen={({ path }) => setPreview({ path })} selection={canSave ? { excluded, disabled: busy || generating, onToggle: delivery.toggleIncluded, onToggleAll: delivery.setAllIncluded, onIgnore } : undefined} />
      {canSave && partly > 0 && <p className="file-inclusion-note partly-staged">{t("partlyStagedNote", { count: partly })}</p>}
      <section className="save-preview">
        {canSave && <button className="ghost-button small" onClick={() => setPreview(preview === "selected" ? undefined : "selected")} disabled={!selected.length} aria-expanded={preview === "selected" && selected.length > 0}>
          <FileDiff size={14} /> {t("showSelectedDiff")}
        </button>}
        {(file || (canSave && preview === "selected" && selected.length > 0)) && <div className="selection-preview">
          <div className="diff-toolbar"><strong>{file?.path ?? t("selectedDiffTitle")}</strong><button className="icon-button" onClick={() => setPreview(undefined)} aria-label={t("closeDiffs")}><X size={14} /></button></div>
          <SaveDiff repoPath={snapshot.path} files={file ? [file] : selected} individual={Boolean(file)} />
          {file && snapshot.head && !snapshot.pending && !snapshot.conflicts.length && canDiscardFileChange(file) &&
            <button className="outline-button small discard-file" disabled={busy || generating} onClick={() => onDiscard(file)}>{t("discardFileChanges")}…</button>}
        </div>}
      </section>
      {canSave && <div className="commit-form">
        <div className="commit-form-heading"><h3>{t("saveDescription")}</h3>{configured && <button className="outline-button small" onClick={() => void delivery.generateDescription()} disabled={generating || busy || !selected.length}>{generating ? <LoaderCircle className="spin" size={14} /> : <Sparkles size={14} />}{t(generating ? "generatingSaveDescription" : "generateDescription")}</button>}</div>
        <label htmlFor="commit-description" className="visually-hidden">{t("commitMessage")}</label><textarea id="commit-description" value={message} onChange={(event) => delivery.setMessage(event.target.value)} maxLength={120} rows={2}
          onKeyDown={(event) => {
            const shortcut = window.gitcat.platform === "darwin" ? event.metaKey : event.ctrlKey;
            if (shortcut && event.key === "Enter" && !event.shiftKey && !event.altKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              if (!event.repeat && !busy && !generating) save();
            }
          }} placeholder={t("commitPlaceholder")} aria-describedby={attention?.target === "description" && !message.trim() ? "save-description-required" : undefined} disabled={generating || busy} />
        {attention?.target === "description" && !message.trim() && <p id="save-description-required" className="file-inclusion-note save-description-required" role="status">{t(configured ? "saveDescriptionOrGenerate" : "saveDescriptionRequired")}</p>}
        <div className="commit-form-meta"><span>{t("localSaveHint")}</span><span>{message.length}/120</span></div>
        {author && !needsSetup && <p className="commit-author-note" title={t("readinessCommitAuthor", { identity: identityText({ name: author.name?.value, email: author.email?.value }), origin: authorOrigin(author, t) })}><UserRound size={12} />{identityText({ name: author.name?.value, email: author.email?.value })}</p>}
        {suggestionOutdated && <p role="status" className="file-inclusion-note">{t("saveSuggestionOutdated")}</p>}
        {withheld.length > 0 && <p className="file-inclusion-note withheld-note">{t("descriptionWithheld", { files: withheldText(withheld, t) })}</p>}
        {canMerge && <label className="delivery-option"><input type="checkbox" checked={merge} disabled={busy} onChange={(event) => delivery.setMerge(event.target.checked)} /><span>{t("integrateAfterSave", { target: snapshot.defaultBranch! })}</span></label>}
        {merge && canMerge && leftOut > 0 && <p className="file-inclusion-note">{t("excludedStayForIntegration", { count: leftOut, target: snapshot.defaultBranch! })}</p>}
        {stale && <div className="delivery-stale" role="alert">{t("filesChangedReview")} <button className="outline-button small" onClick={() => delivery.beginDelivery(merge, true)}>{t("reviewUpdatedFiles")}</button></div>}
        {!selected.length && <p className="file-inclusion-note selection-empty" role="status">{t("tickFilesToSave")}</p>}
        <div className="commit-form-actions">
          <button className="primary-button" onClick={save} disabled={generating || busy}><Check size={14} />{
            merge && canMerge ? t("reviewSaveAndMerge")
              : selected.length ? t("saveSelectedFiles", { files: counted(t, selected.length, "file", "files") }) : t("saveChanges")
          }<kbd>{saveShortcut}</kbd></button>
        </div>
        <details className="file-inclusion-note selection-help"><summary>{t("selectionHelp")}</summary>{t("selectedFilesNote")}</details>
      </div>}
    </> : !canSave ? null : snapshot.head ? <div className="graph-empty"><Check size={26} /><strong>{t("noUncommittedChanges")}</strong><span>{t("savedNextStep")}</span></div>
      : <div className="graph-empty first-save"><FolderPlus size={26} /><strong>{t("firstSaveTitle")}</strong><span>{t("firstSaveEmpty")}</span></div>}
  </div>;
}

/**
 * Everything about one commit without leaving the graph: its message, who wrote it and when, the
 * commits it continues, and every file it touched with how much. The full diff is one click away.
 */
function CommitInspector({ commit, snapshot, known, onFocus, onOpen }: {
  commit: Commit; snapshot: RepoSnapshot; known: Commit[]; onFocus: (commit: Commit) => void; onOpen: (file?: FileChange) => void;
}) {
  const { t, locale } = useI18n();
  const [detail, setDetail] = useState<CommitDetail>();
  const [error, setError] = useState<string>();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let live = true;
    window.gitcat.getCommitDetail(snapshot.path, commit.hash)
      .then((next) => { if (live) setDetail(next); })
      .catch((reason) => { if (live) setError(cleanError(reason, t("fallbackReadCommit"))); });
    return () => { live = false; };
  }, [snapshot.path, commit.hash]);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1400);
    return () => clearTimeout(timer);
  }, [copied]);

  const hash = detail?.hash ?? commit.hash;
  const body = detail?.body ?? commit.body;
  const chips = refChips(commit.refs, snapshot.remotes);
  const copy = () => { void navigator.clipboard?.writeText(hash).then(() => setCopied(true)).catch(() => undefined); };
  return <div className="commit-inspector">
    <div className="detail-head">
      <span className="detail-kind"><GitCommitHorizontal size={13} />commit</span>
      <code title={hash}>{hash.slice(0, 7)}</code>
      <button className="mini-icon" onClick={copy} aria-label={t("copyHash")} title={copied ? t("copied") : t("copyHash")}>{copied ? <Check size={13} /> : <Copy size={13} />}</button>
      <button className="ghost-button small" onClick={() => onOpen()} title={t("fullDiffTitle")}><Maximize2 size={13} />{t("fullDiff")}</button>
    </div>
    <div className="detail-message">
      <h3>{commit.subject || t("commitWithoutMessage")}</h3>
      {body && <p>{body}</p>}
    </div>
    <div className="detail-author">
      <Avatar name={commit.author} email={commit.email} size={34} />
      <div><strong>{commit.author || "—"}</strong><span title={formatDateFull(commit.date, locale)}>{t("authoredOn", { date: formatDate(commit.date, locale) })} · {relativeTime(commit.date, locale)}</span></div>
      {commit.parents.length > 0 && <div className="detail-parents"><span>{t(commit.parents.length > 1 ? "parentsLabel" : "parentLabel")}</span>{commit.parents.map((parent) => {
        const found = known.find((item) => item.hash === parent);
        return found
          ? <button key={parent} className="hash-link" onClick={() => onFocus(found)} title={found.subject}>{parent.slice(0, 7)}</button>
          : <code key={parent}>{parent.slice(0, 7)}</code>;
      })}</div>}
    </div>
    {chips.length > 0 && <div className="detail-refs">{chips.map((chip) => <span className={`ref-tag ${chip.kind}`} key={`${chip.kind}:${chip.ref ?? chip.label}`} title={chip.kind === "remote" ? `${chip.ref} · ${t("remoteCopyTitle")}` : chip.label}>
      {chip.kind === "head" && <Check size={11} />}{chip.kind === "tag" ? <Tag size={11} /> : chip.kind === "remote" ? <Cloud size={11} /> : <Laptop size={11} />}{chip.remoteRefs?.length ? <Cloud size={11} /> : null}{chip.ref ?? chip.label}
    </span>)}</div>}
    {commit.parents.length > 1 && <p className="detail-note"><GitMerge size={12} />{t("mergeDetails", { hash: commit.parents[0].slice(0, 7) })}</p>}
    {error && <div className="modal-error" role="alert"><AlertTriangle size={14} />{error}</div>}
    {!detail && !error && <div className="graph-loading"><LoaderCircle className="spin" size={15} /> {t("readingChange")}</div>}
    {detail && <>
      <ChangeSummary files={detail.files} stats={detail.stats} />
      {detail.files.length ? <FileList files={detail.files} stats={detail.stats} onOpen={(file) => onOpen(file)} /> : <p className="detail-note">{t("commitTouchesNothing")}</p>}
    </>}
  </div>;
}

function DeliveryReviewModal({ review, snapshot, busy, onClose, onApply }: {
  review: { turnId: number; plan: ActionPlan }; snapshot?: RepoSnapshot; busy: boolean; onClose: () => void; onApply: () => Promise<void>;
}) {
  const { t } = useI18n();
  const dialogRef = useDialog(onClose);
  const save = review.plan.steps.find((step) => step.operation === "commit");
  const target = review.plan.selection?.target;
  const confirmLabel = save?.paths && snapshot ? t(target ? "confirmSelectedSaveAndMerge" : "confirmSelectedSave", {
    files: counted(t, save.paths.length, "file", "files"), branch: snapshot.currentBranch, target: target ?? ""
  }) : review.plan.recovery?.mode === "revert" ? t("confirmRevertCommit")
    : review.plan.operation === "discard_file" ? t("discardFileChanges")
    : review.plan.operation === "edit_remote_url" ? t("saveRemoteAddress") : undefined;
  return <div className="modal-backdrop"><section className="modal delivery-review-modal" ref={dialogRef} role="dialog" aria-modal="true" aria-label={t("reviewDeliveryTitle")}>
    <div className="modal-heading"><h2>{t("reviewDeliveryTitle")}</h2><button className="icon-button" onClick={onClose} aria-label={t("cancel")}><X size={18} /></button></div>
    <PlanCard plan={review.plan} snapshot={snapshot} busy={busy} onApply={onApply} onDismiss={onClose} confirmLabel={confirmLabel} />
  </section></div>;
}

function ConversationEntry({ turn, snapshot, busy, configured, onRecoveryAction, onApply, onShowCommit, onAskAssistant, onDismiss }: {
  turn: ConversationTurn; snapshot?: RepoSnapshot; busy: boolean; configured: boolean; onRecoveryAction: (action: RecoveryAction) => void; onApply: (plan: ActionPlan) => void; onShowCommit: (commit: Commit) => void; onAskAssistant?: () => void; onDismiss: () => void;
}) {
  const { t } = useI18n();
  // A sequence reports itself step by step, marks included, so it needs no outer verdict icon or colour.
  const sequence = (turn.plan?.steps.length ?? 0) > 1;
  const technicalOutput = turn.error && !turn.output?.includes(turn.error)
    ? [turn.output, turn.error].filter(Boolean).join("\n\n") : turn.output;
  return <article className="conversation-turn"><div className="conversation-question"><span>{t("you")}</span><p>{turn.question}</p></div><div className={`conversation-response ${turn.status === "error" ? "error" : ""}`}><span className="conversation-avatar"><CatMark size={17} outline /></span><div>{turn.status === "loading" && <div className="conversation-loading" role="status"><LoaderCircle className="spin" size={14} /> {t("preparingResponse")}</div>}{turn.recovery && <RecoveryCard report={turn.recovery} assistant={turn.assistant} kept={Boolean(turn.kept)} resumed={turn.resumed} busy={busy} configured={configured} retryable={Boolean(turn.recoveryPlanId)} onAction={onRecoveryAction} onAskAssistant={onAskAssistant} />}{turn.recovery && (turn.answer || turn.plan) && <p className="recovery-assistant-heading"><Sparkles size={12} /> {t("recoveryAssistantSuggests")}</p>}{turn.answer && <p className="assistant-answer">{turn.answer}</p>}{turn.answerCommit && <button type="button" className="ghost-button small" onClick={() => onShowCommit(turn.answerCommit!)}><FileDiff size={13} /> {t("fullDiff")} · {turn.answerCommit.shortHash}</button>}{turn.answerDetails && <AssistantAnswerDetails output={turn.answerDetails} />}{turn.answer && turn.withheld && turn.withheld.length > 0 && <p className="withheld-note">{t("withheldNote", { files: withheldText(turn.withheld, t) })}</p>}{turn.plan && (turn.status === "ready" || turn.status === "executing") && <PlanCard plan={turn.plan} snapshot={snapshot} onApply={async () => onApply(turn.plan!)} onDismiss={onDismiss} busy={busy || turn.status === "executing"} />}{turn.plan && !turn.plan.allowed && turn.status === "completed" && <PlanCard plan={turn.plan} onApply={async () => undefined} onDismiss={onDismiss} busy={false} />}{turn.completion ? <CompletionCard summary={turn.completion} output={technicalOutput} /> : turn.outcome && (sequence ? <div className="conversation-report"><span>{turn.outcome}</span></div> : <div className="conversation-outcome"><Check size={13} /><span>{turn.outcome}</span></div>)}{!turn.completion && turn.error && <div className="conversation-error" role="alert"><AlertTriangle size={13} /><span>{turn.error}</span></div>}</div></div></article>;
}


/** The words for one way on, from the facts the card already shows. */
function recoveryActionLabel(action: RecoveryAction, facts: RecoveryReport["facts"], t: Translate, configured: boolean) {
  const values = {
    branch: facts.branch === "HEAD" ? t("thisBranch") : facts.branch,
    upstream: facts.upstream ?? t("theRemote"),
    remote: action.args?.setUpstream ?? facts.remote ?? t("theRemote"),
    operation: facts.pending ? pendingLabel(facts.pending.kind, t) : ""
  };
  if (action.kind === "prepare" && action.option) return t(`recoveryOption_${action.option}` as MessageKey, values);
  if (action.kind === "resolve_conflicts") return t(configured ? "recoveryAction_resolve_conflicts" : "recoveryAction_open_conflicts");
  return t(`recoveryAction_${action.kind}` as MessageKey);
}

function recoveryActionDetail(action: RecoveryAction, facts: RecoveryReport["facts"], t: Translate) {
  const key = action.kind === "prepare" ? action.option : action.kind === "keep" || action.kind === "resolve_conflicts" ? action.kind : undefined;
  if (!key) return undefined;
  return t(`recoveryDetail_${key}` as MessageKey, {
    branch: facts.branch, remote: action.args?.setUpstream ?? facts.remote ?? t("theRemote"), ahead: counted(t, facts.ahead, "commit", "commits")
  });
}

/**
 * A failure explained without the assistant: what completed, where it stopped, what never ran, what
 * is still safe and the ways on the repository supports. A real choice is asked as one focused
 * question with what each answer costs, and nothing is picked for the person.
 */
function RecoveryCard({ report, assistant, kept, resumed, busy, configured, retryable, onAction, onAskAssistant }: {
  report: RecoveryReport; assistant?: ConversationTurn["assistant"]; kept: boolean; resumed?: boolean; busy: boolean; configured: boolean; retryable: boolean; onAction: (action: RecoveryAction) => void;
  onAskAssistant?: () => void;
}) {
  const { t } = useI18n();
  const { facts, kind } = report;
  const operation = facts.pending ? pendingLabel(facts.pending.kind, t) : "";
  const values = {
    branch: facts.branch === "HEAD" ? t("thisBranch") : facts.branch,
    upstream: facts.upstream ?? t("theRemote"),
    remote: facts.remote ?? t("theRemote"),
    operation,
    ahead: counted(t, facts.ahead, "commit", "commits"),
    behind: counted(t, facts.behind, "commit", "commits"),
    files: counted(t, facts.conflicts, "conflictFile", "conflictFiles"),
    hook: facts.hook ?? "",
    lock: facts.lock ?? ""
  };
  const why = kind === "divergent" ? (facts.behind === 0 ? "recoveryWhy_divergent_unseen" : facts.ahead === 0 ? "recoveryWhy_divergent_behind" : "recoveryWhy_divergent")
    : kind === "missing_upstream" && !report.actions.some((action) => action.option === "publish") && !report.choice ? "recoveryWhy_missing_upstream_open"
    : kind === "conflict" && !facts.pending ? "recoveryWhy_conflict_no_abort"
    : kind === "hook" && !facts.hook ? "recoveryWhy_hook_unnamed"
    : kind === "lock" && !facts.lock ? "recoveryWhy_lock_unnamed"
    : `recoveryWhy_${kind}`;
  const safe = [
    report.completed.length ? t("recoverySafeCompleted") : report.stage !== "execute" ? t("recoverySafeNothingRan") : undefined,
    facts.changes ? t("recoverySafeChanges", { changes: counted(t, facts.changes, "change", "changes") }) : undefined,
    ["network", "auth", "missing_upstream", "no_remote"].includes(kind) ? t("recoverySafeRemote") : undefined,
    ["network", "auth", "remote_unavailable", "missing_upstream", "no_remote", "hook", "identity", "lock"].includes(kind) ? t("recoverySafeCommits") : undefined,
  ].filter((line): line is string => Boolean(line));
  const actions = report.actions.filter((action) => action.kind !== "retry" || retryable);
  const button = (action: RecoveryAction, index: number, primary: boolean) => <button key={`${action.kind}-${action.option ?? ""}-${index}`} className={primary ? "outline-button small" : "ghost-button small"} disabled={busy || kept} onClick={() => onAction(action)}>{recoveryActionLabel(action, facts, t, configured)}</button>;
  return <div className={`recovery-card kind-${kind}`} data-kind={kind}>
    <div className="recovery-header"><AlertTriangle size={15} /><strong>{t(`recoveryTitle_${kind}` as MessageKey, values)}</strong><span className="recovery-tag" title={t("recoveryLocalCheckTitle")}><ShieldCheck size={11} /> {t("recoveryLocalCheck")}</span></div>
    <p className="recovery-why">{t(why as MessageKey, values)}</p>
    <ol className="recovery-steps">
      {report.completed.map((summary, index) => <li key={`done-${index}`} className="done"><Check size={12} /><span>{summary}</span><em>{t("recoveryCompleted")}</em></li>)}
      {report.stage !== "stale" && <li className="failed"><X size={12} /><span>{report.failedSummary}</span><em>{t("recoveryFailedStep")}</em></li>}
      {report.notRun.map((summary, index) => <li key={`skip-${index}`} className="skipped"><CircleDot size={12} /><span>{summary}</span><em>{t("recoveryNotRunStep")}</em></li>)}
    </ol>
    {safe.length > 0 && <div className="recovery-safe"><strong>{t("recoverySafeHeading")}</strong><ul>{safe.map((line) => <li key={line}>{line}</li>)}</ul></div>}
    {report.detail && <details className="recovery-detail"><summary>{t("recoveryGitSaid")}</summary><pre>{report.detail}</pre></details>}
    {!resumed && report.choice && report.choice.length > 0 && <div className="recovery-choice" role="group" aria-label={t("recoveryChoicePrompt")}>
      <strong>{t("recoveryChoicePrompt")}</strong>
      {report.choice.map((action, index) => <button key={`${action.kind}-${action.option ?? ""}-${index}`} className="recovery-option" disabled={busy || kept} onClick={() => onAction(action)}><span>{recoveryActionLabel(action, facts, t, configured)}</span>{recoveryActionDetail(action, facts, t) && <small>{recoveryActionDetail(action, facts, t)}</small>}</button>)}
    </div>}
    {!resumed && (actions.length > 0 || onAskAssistant) && <div className="recovery-actions" aria-label={t("recoveryNextHeading")}>
      {actions.map((action, index) => button(action, index, index === 0 && !report.choice))}
      {onAskAssistant && <button className="ghost-button small recovery-ask-assistant" disabled={busy || kept || assistant === "consulting"} onClick={onAskAssistant}>
        <Sparkles size={12} /> {t("askRecoveryAssistant")}
      </button>}
    </div>}
    {resumed && <p className="recovery-note">{t("recoveryResumed")}</p>}
    {kept && <p className="recovery-note">{t("recoveryKept")}</p>}
    {assistant === "consulting" && <p className="recovery-note"><LoaderCircle className="spin" size={12} /> {t("recoveryAssistantConsulting")}</p>}
    {assistant && assistant !== "consulting" && <p className="recovery-note assistant-unavailable">{assistant === "not_shared" ? t("recoveryNotShared") : t(`recoveryAssistant_${assistant}` as MessageKey)}</p>}
  </div>;
}

/** Before a publish is confirmed: where it goes, whether this computer can reach it, and which account it uses. */
function PublishReadiness({ repoPath, remote }: { repoPath: string; remote?: string }) {
  const { t } = useI18n();
  const readiness = useReadiness(repoPath, { access: true, remote });
  return <ReadinessChecklist readiness={readiness} items={["remote"]} t={t} compact title={t("readinessPublishTitle")} />;
}

/** A path list that stays short: the first few names and how many more. */
function fileList(paths: string[], t: Translate) {
  const shown = paths.slice(0, 5).join(", ");
  return paths.length > 5 ? `${shown} ${t("planGoalMoreFiles", { count: paths.length - 5 })}` : shown;
}

/**
 * The plan in terms of the goal: which project, from where to where, which files, what changes on this
 * computer and what on a remote, where things end up, and what cannot simply be undone. The commands
 * and raw structured details stay in a disclosure for whoever wants them; nobody needs them to decide.
 */
function PlanGoal({ plan, snapshot }: { plan: ActionPlan; snapshot?: RepoSnapshot }) {
  const { t, locale } = useI18n();
  const summary = planSummary(plan, snapshot, locale);
  const list = (lines: string[]) => <ul>{lines.map((line) => <li key={line}>{line}</li>)}</ul>;
  // The selected delivery already names each step and explains the result and conflict handling.
  const delivery = Boolean(plan.selection?.target);
  return <div className="plan-goal">
    <dl className="plan-facts">
      <div><dt>{t("planGoalProject")}</dt><dd>{summary.project}</dd></div>
      {summary.from && summary.to && <div><dt>{t("planGoalBranches")}</dt><dd>{summary.from} → {summary.to}</dd></div>}
      {summary.files && summary.files.paths.length > 0 && <div><dt>{t(summary.files.selected ? "planGoalSelectedFiles" : "planGoalFiles")}</dt><dd>{fileList(summary.files.paths, t)}{summary.files.selected && summary.files.left > 0 && <small>{t("planGoalFilesLeft", { count: summary.files.left })}</small>}</dd></div>}
    </dl>
    {!delivery && summary.local.length > 0 && <section className="plan-place" data-place="local"><strong><Laptop size={11} /> {t("planOnThisComputer")}</strong>{list(summary.local)}</section>}
    {summary.remote.effects.length > 0 && <section className="plan-place" data-place="remote"><strong><Cloud size={11} /> {summary.remote.name ? t("planOnRemote", { remote: summary.remote.name }) : t("planOnRemoteUnnamed")}</strong>{list(summary.remote.effects)}</section>}
    {!delivery && summary.finalState.length > 0 && <section className="plan-place" data-place="final"><strong><Check size={11} /> {t("planFinalState")}</strong>{list(summary.finalState)}</section>}
    {summary.irreversible.length > 0 && <section className="plan-irreversible" role="note"><strong><AlertTriangle size={11} /> {t("planCannotUndo")}</strong>{list(summary.irreversible)}</section>}
    {!delivery && summary.partial.length > 0 && <section className="plan-partial" role="note"><strong>{t("planIfItStops")}</strong>{list(summary.partial)}</section>}
    {summary.stale && <p className="plan-stale" role="status"><RefreshCcw size={11} /> {t("planStaleNote")}</p>}
  </div>;
}

function PlanCard({ plan, snapshot, onApply, onDismiss, busy, confirmLabel }: { plan: ActionPlan; snapshot?: RepoSnapshot; onApply: () => Promise<void>; onDismiss: () => void; busy: boolean; confirmLabel?: string }) {
  const { t } = useI18n();
  const asking = plan.kind === "question";
  if (!plan.allowed && asking && !plan.effects?.length && !plan.withheld?.length && !plan.repositoryPlan) {
    return <p className="assistant-answer">{plan.rationale}</p>;
  }
  if (plan.allowed && !plan.requiresConfirmation) {
    return <p className="plan-running" role="status"><LoaderCircle className="spin" size={12} /> {plan.steps[0]?.summary ?? plan.summary}</p>;
  }
  const push = plan.allowed && plan.requiresConfirmation ? plan.steps.find((step) => step.operation === "push") : undefined;
  const directPush = push?.pushDestination?.urls.length && !push.pushDestination.remote;
  const target = plan.steps.length === 1 ? push?.pushDestination : undefined;
  const branch = target?.targetRef?.replace(/^refs\/heads\//, "");
  const destination = target?.remote ? [target.remote, branch].filter(Boolean).join("/") : target?.urls.length === 1 ? target.urls[0] : undefined;
  const label = confirmLabel ?? (destination ? t("publishToDestination", { destination })
    : plan.operation === "discard_file" ? t("discardFileChanges")
    : plan.steps.length === 1 && ["checkout", "create_branch", "rename_branch", "merge", "delete_branch", "pull", "stash_push"].includes(plan.operation)
      ? plan.steps[0].summary : t("confirmAction"));
  return <div className={`plan-card ${plan.allowed ? "allowed" : asking ? "asking" : "rejected"}`}><div className="plan-header"><div className="plan-icon">{plan.allowed ? <Sparkles size={15} /> : asking ? <MessageCircle size={15} /> : <AlertTriangle size={15} />}</div><div><strong>{plan.summary}</strong><span>{plan.source === "llm" ? t("interpretedByProvider") : t("directAction")}</span></div><button className="mini-icon" onClick={onDismiss} aria-label={asking ? t("dismissQuestion") : t("dismissPlan")}><X size={14} /></button></div>{!plan.selection?.target && <p>{plan.rationale}</p>}{plan.withheld && plan.withheld.length > 0 && <p className="withheld-note">{t("withheldNote", { files: withheldText(plan.withheld, t) })}</p>}
    {plan.allowed && <PlanGoal plan={plan} snapshot={snapshot} />}
    {plan.allowed && plan.steps.length > 1 && <ol className="plan-steps">{plan.steps.map((step, index) => <li key={`${step.command}-${index}`}><span className="step-summary">{step.summary}</span></li>)}</ol>}
    {(plan.completedEarlier?.length || plan.effects?.length) ? <ul className="plan-effects">
      {plan.completedEarlier?.length ? <li>{t("recoveryEarlierSteps", { steps: plan.completedEarlier.join(", ") })}</li> : null}
      {plan.effects?.map((effect) => <li key={effect}>{effect}</li>)}
    </ul> : null}
    {push && !directPush && <PublishReadiness repoPath={plan.repoPath} remote={push.pushDestination?.remote ?? push.args.setUpstream} />}
    {plan.selection?.target && <p className="plan-partial" role="note">{t("deliveryPartial")}</p>}
    {(plan.allowed || plan.repositoryPlan) && <details className="technical-details plan-technical">
      <summary><TerminalSquare size={11} /> {t("technicalDetails")}</summary>
      {plan.allowed && <><span className="technical-label">{t("technicalCommands")}</span><ol className="technical-commands">{plan.steps.map((step, index) => <li key={`${step.command}-${index}`}><code>{step.command}</code></li>)}</ol></>}
      {plan.repositoryPlan && <><span className="technical-label">{t("technicalRepositoryPlan")}</span><pre className="repository-plan-json">{JSON.stringify(plan.repositoryPlan, null, 2)}</pre></>}
    </details>}
    {plan.allowed ? <div className="plan-actions"><button className="ghost-button" onClick={onDismiss}>{t("cancel")}</button><button className="primary-button" onClick={() => void onApply()} disabled={busy}>{busy ? <LoaderCircle className="spin" size={14} /> : <Check size={14} />} {label}</button></div>
      : asking ? <p className="plan-hint">{t("answerBelow")}</p>
      : <button className="ghost-button plan-close" onClick={onDismiss}>{t("understood")}</button>}</div>;
}

function AssistantAnswerDetails({ output }: { output: string }) {
  const { t } = useI18n();
  return <details className="technical-details assistant-answer-details">
    <summary><TerminalSquare size={11} /> {t("technicalDetails")}</summary>
    <pre>{output}</pre>
  </details>;
}

/**
 * What a plan actually did, read from the repository before and after: every step with its status, what
 * changed, what is still only here or unsaved, and the one next step when it finished. A stop is never
 * dressed as success; what Git printed stays in the technical details.
 */
function CompletionCard({ summary, output }: { summary: CompletionSummary; output?: string }) {
  const { t } = useI18n();
  const finished = summary.status === "completed" || summary.status === "no_change";
  const list = (lines: string[]) => <ul>{lines.map((line) => <li key={line}>{line}</li>)}</ul>;
  const showSteps = !finished || summary.steps.length > 1;
  return <div className={`completion-card status-${summary.status}`} data-status={summary.status} role="status">
    <div className="completion-header">{finished ? <Check size={13} /> : <AlertTriangle size={13} />}<strong>{summary.headline}</strong></div>
    {showSteps && <ol className="recovery-steps">{summary.steps.map((step, index) => <li key={`${step.summary}-${index}`} className={step.status === "completed" ? "done" : step.status === "failed" ? "failed" : "skipped"}>{step.status === "completed" ? <Check size={12} /> : step.status === "failed" ? <X size={12} /> : <CircleDot size={12} />}<span>{step.summary}</span><em>{t(step.status === "completed" ? "recoveryCompleted" : step.status === "failed" ? "recoveryFailedStep" : "recoveryNotRunStep")}</em></li>)}</ol>}
    {summary.changed.length > 0 && <section className="completion-section"><strong>{t("completionChanged")}</strong>{list(summary.changed)}</section>}
    {summary.remaining.length > 0 && <section className="completion-section"><strong>{t("completionRemaining")}</strong>{list(summary.remaining)}</section>}
    {summary.next && <p className="completion-next"><strong>{t("completionNext")}:</strong> {summary.next.label}</p>}
    {output?.trim() && <details className="technical-details"><summary><TerminalSquare size={11} /> {t("technicalDetails")}</summary><span className="technical-label">{t("technicalOutput")}</span><pre>{output}</pre></details>}
  </div>;
}

type AiConnectionState = "none" | "verifying" | "connected" | "attention" | "failed";

/**
 * Settings: language, the optional AI assistant as a guided connection, and a plain explanation of
 * the three sign-ins people mix up. Connecting verifies the key and model with the provider before
 * anything is saved; a failure says why in plain words and can be retried from the same place.
 */
function SettingsModal({ config, locale, onLocaleChange, onClose, onConfigChange, onNotice, onSetAuthor, snapshot, readinessKey, onConnectRemote, onEditRemote }: {
  config: LlmConfig; locale: Locale; onLocaleChange: (locale: Locale) => void; onClose: () => void;
  onConfigChange: (config: LlmConfig) => void; onNotice: (message: string) => void; onSetAuthor?: () => void;
  snapshot?: RepoSnapshot; readinessKey?: number; onConnectRemote?: () => void;
  onEditRemote?: (name: string) => void;
}) {
  const { t } = useI18n();
  // The full readiness panel: with a project open, the remote is contacted too, read-only.
  const [checkedRemote, setCheckedRemote] = useState<string>();
  const remotes = snapshot?.remotes ?? [];
  const remoteChoice = checkedRemote && remotes.includes(checkedRemote) ? checkedRemote : undefined;
  const selectedRemote = remoteChoice ?? (snapshot && workOverview(snapshot).published.remote) ?? remotes[0];
  const setupReadiness = useReadiness(snapshot?.path, { access: Boolean(snapshot), remote: remoteChoice, key: readinessKey });
  const parentActions = useContext(ReadinessActionsContext);
  const [apiKey, setApiKey] = useState("");
  const [modelChoice, setModelChoice] = useState<"recommended" | "custom">(isSupportedModel(config.model) ? "recommended" : "custom");
  const [customModel, setCustomModel] = useState(isSupportedModel(config.model) ? "" : config.model);
  const [busy, setBusy] = useState<"connect" | "verify" | "disconnect">();
  /** The last attempt from this window that did not connect. The saved connection's own trouble lives in `config`. */
  const [attempt, setAttempt] = useState<AiConnectionProblem>();
  const [error, setError] = useState<string>();
  const dialogRef = useDialog(onClose);
  const model = modelChoice === "recommended" ? recommendedModel : customModel.trim();
  const storageLocked = config.secureStorage === false || Boolean(config.storedKeyUnreadable);
  const problem = attempt ?? config.lastProblem ?? (storageLocked && !config.configured ? { kind: "storage_unavailable" as const, detail: "", at: "" } : undefined);
  const state: AiConnectionState = busy === "connect" || busy === "verify" ? "verifying" : attempt ? "failed" : config.configured ? (config.lastProblem ? "attention" : "connected") : problem ? "failed" : "none";
  const changed = Boolean(apiKey.trim()) || (config.configured && model !== config.model);

  const settle = (result: LlmConnectResult, success?: string) => {
    onConfigChange(result.config);
    if (result.ok) { setAttempt(undefined); setApiKey(""); if (success) onNotice(success); }
    else setAttempt(result.problem);
  };
  const run = async (kind: "connect" | "verify" | "disconnect", request: () => Promise<LlmConnectResult>, success?: string) => {
    setBusy(kind); setError(undefined);
    try { settle(await request(), success); }
    catch (reason) { setError(reason instanceof Error ? reason.message : t("fallbackSaveConfig")); }
    finally { setBusy(undefined); }
  };
  const connect = () => {
    if (!model) { setError(t("indicateModel")); return; }
    // A key saved earlier but locked away is tried again before asking for a new one.
    if (!apiKey.trim() && !config.configured && config.storedKeyUnreadable) { void run("verify", () => window.gitcat.verifyLlmConfig(), t("aiConnectedNotice")); return; }
    if (!apiKey.trim() && !config.configured) { setError(t("keyRequired")); return; }
    void run("connect", () => window.gitcat.saveLlmConfig({ apiKey, model }), t("aiConnectedNotice"));
  };
  /** Try again does what failed: the same attempt, a check of the saved connection, or a fresh look at secure storage. */
  const retry = () => {
    if (attempt && attempt.kind !== "storage_unavailable" && (apiKey.trim() || changed)) { connect(); return; }
    if (config.configured || config.storedKeyUnreadable) { void run("verify", () => window.gitcat.verifyLlmConfig()); return; }
    setAttempt(undefined); setError(undefined);
    window.gitcat.getLlmConfig().then(onConfigChange).catch(() => undefined);
  };
  const disconnect = () => void run("disconnect", () => window.gitcat.saveLlmConfig({ apiKey: "", model: config.model, clearApiKey: true }), t("aiDisconnectedNotice"));
  const openPage = (page: "api_keys" | "billing") => { window.gitcat.openProviderPage(page).catch((reason) => setError(reason instanceof Error ? reason.message : String(reason))); };

  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><div className="settings-modal guided" ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="settings-title">
    <div className="modal-heading"><div><div className="eyebrow">{t("settingsEyebrow")}</div><h2 id="settings-title">{t("settings")}</h2></div><button className="icon-button soft" onClick={onClose} aria-label={t("closeSettings")}><X size={17} /></button></div>
    <div className="settings-content">
      <div className="settings-column settings-primary">
        <div className="settings-language"><label>{t("language")}<select value={locale} onChange={(event) => onLocaleChange(event.target.value as Locale)}><option value="en">{t("english")}</option><option value="es">{t("spanish")}</option></select><small>{t("languageHelp")}</small></label></div>

    <section className="settings-section ai-section" aria-labelledby="ai-section-title">
      <div className="settings-section-heading"><h3 id="ai-section-title">{t("aiSectionTitle")}</h3>
        <span className="ai-status" data-state={state} role="status">{state === "verifying" ? <LoaderCircle className="spin" size={12} /> : <span className="ai-status-dot" />}{t(`aiState_${state}` as MessageKey, { model: config.model })}</span></div>
      <p className="settings-intro">{t("aiSectionIntro")}</p>
      <details className="ai-guide">
        <summary>{t("aiGuideSummary")}</summary>
        <ol className="ai-steps">
          <li><strong>{t("aiStepNeedsTitle")}</strong><span>{t("aiStepNeeds")}</span><button type="button" className="ghost-button small" onClick={() => openPage("billing")}>{t("openBillingPage")}</button></li>
          <li><strong>{t("aiStepKeyTitle")}</strong><span>{t("aiStepKey")}</span><button type="button" className="ghost-button small" onClick={() => openPage("api_keys")}>{t("openKeyPage")}</button></li>
          <li><strong>{t("aiStepConnectTitle")}</strong><span>{t("aiStepConnect")}</span></li>
        </ol>
      </details>
      <label>{t("aiKeyLabel")}<input type="password" value={apiKey} disabled={config.secureStorage === false} onChange={(event) => { setApiKey(event.target.value); setAttempt(undefined); }} placeholder={config.configured ? t("savedApiKeyPlaceholder") : "sk-…"} autoComplete="off" spellCheck={false} /><small>{t("aiKeyHelp")}</small></label>
      <fieldset className="model-choice"><legend>{t("aiModelTitle")}</legend>
        <label className="model-option"><input type="radio" name="ai-model" checked={modelChoice === "recommended"} onChange={() => { setModelChoice("recommended"); setAttempt(undefined); }} /><span><strong>{t("modelRecommended", { model: recommendedModel })}</strong><small>{t("modelRecommendedHelp")}</small></span></label>
        <label className="model-option"><input type="radio" name="ai-model" checked={modelChoice === "custom"} onChange={() => { setModelChoice("custom"); setAttempt(undefined); }} /><span><strong>{t("modelCustom")}</strong><small>{t("modelCustomHelp")}</small></span></label>
        {modelChoice === "custom" && <input className="model-custom" aria-label={t("modelCustom")} value={customModel} onChange={(event) => { setCustomModel(event.target.value); setAttempt(undefined); }} placeholder={t("modelPlaceholder")} spellCheck={false} />}
      </fieldset>
      {problem && state !== "verifying" && <div className="ai-problem" role="alert" data-kind={problem.kind}><AlertTriangle size={14} /><div>
        <strong>{t(`aiProblemTitle_${problem.kind}` as MessageKey)}</strong>
        <span>{t(`aiProblemHelp_${problem.kind}` as MessageKey)}</span>
        {attempt && config.configured && <span>{t("aiPreviousKept", { model: config.model })}</span>}
        {config.storedKeyUnreadable && problem.kind === "storage_unavailable" && <span>{t("storedKeyUnreadable")}</span>}
        <div className="ai-problem-actions"><button type="button" className="outline-button small" onClick={retry} disabled={Boolean(busy)}><RefreshCcw size={12} /> {t("tryAgain")}</button>
          {problem.kind === "invalid_key" && <button type="button" className="ghost-button small" onClick={() => openPage("api_keys")}>{t("openKeyPage")}</button>}
          {problem.kind === "billing" && <button type="button" className="ghost-button small" onClick={() => openPage("billing")}>{t("openBillingPage")}</button>}
          {problem.kind === "unknown_model" && modelChoice === "custom" && <button type="button" className="ghost-button small" onClick={() => { setModelChoice("recommended"); setAttempt(undefined); }}>{t("useRecommendedModel")}</button>}</div>
        {problem.detail && <details className="recovery-detail"><summary>{t("technicalDetails")}</summary><pre>{problem.detail}</pre></details>}
      </div></div>}
      <div className="modal-note"><ShieldCheck size={15} /><span>{t("aiVerifyNote")}</span></div>
      {error && <div className="modal-error" role="alert"><AlertTriangle size={14} />{error}</div>}
      <div className="ai-actions">
        {config.configured && <button type="button" className="ghost-button small danger-text" onClick={disconnect} disabled={Boolean(busy)}>{t("disconnectAssistant")}</button>}
        {config.configured && !changed && <button type="button" className="outline-button" onClick={() => void run("verify", () => window.gitcat.verifyLlmConfig())} disabled={Boolean(busy)}>{busy === "verify" ? <LoaderCircle className="spin" size={14} /> : <RefreshCcw size={14} />} {t("checkAgain")}</button>}
        {(!config.configured || changed) && <button type="button" className="primary-button" onClick={connect} disabled={Boolean(busy) || config.secureStorage === false}>{busy === "connect" ? <LoaderCircle className="spin" size={15} /> : <Sparkles size={15} />} {t(config.configured ? "saveAndVerify" : "connectAndVerify")}</button>}
      </div>
    </section>
      </div>
      <div className="settings-column settings-secondary">

    <section className="settings-section readiness-section" aria-labelledby="readiness-title">
      <h3 id="readiness-title">{t("readinessTitle")}</h3>
      <p className="settings-intro">{t("readinessIntro")}</p>
      {selectedRemote && <div className="remote-settings-controls">
        {remotes.length > 1 && <label className="readiness-remote-choice">{t("remoteSettingName")}
          <select value={selectedRemote} onChange={(event) => setCheckedRemote(event.target.value)}>{remotes.map((name) => <option key={name} value={name}>{name}</option>)}</select>
        </label>}
        <button type="button" className="outline-button small edit-remote-url" disabled={!onEditRemote} onClick={() => onEditRemote?.(selectedRemote)}>
          <PencilLine size={12} /> {t("editRemoteUrlTitle", { name: selectedRemote })}…
        </button>
      </div>}
      <ReadinessActionsContext.Provider value={{ ...parentActions, onSetIdentity: onSetAuthor, onConnectRemote }}>
        <ReadinessChecklist readiness={setupReadiness} items={["git", "author", "remote"]} t={t} />
      </ReadinessActionsContext.Provider>
    </section>

    <HostingAccounts locale={locale} onChanged={()=>void setupReadiness.recheck(true)} />
    <details className="settings-section accounts-explainer">
      <summary>{t("accountsTitle")}</summary>
      <p className="settings-intro">{t("accountsIntro")}</p>
      <div className="account-row"><Sparkles size={14} /><div><strong>{t("accountAiTitle")}</strong><span>{t("accountAiCopy")}</span></div></div>
      <div className="account-row"><UserRound size={14} /><div><strong>{t("accountAuthorTitle")}</strong><span>{t("accountAuthorCopy")}</span></div></div>
      <div className="account-row"><Cloud size={14} /><div><strong>{t("accountRemoteTitle")}</strong><span>{t("accountRemoteCopy")}</span></div></div>
    </details>
      </div>
    </div>
    <div className="modal-actions"><button className="ghost-button" onClick={onClose}>{t("close")}</button></div>
  </div></div>;
}

/** The name and email Git records with each commit here. Submitting prepares a plan; nothing is written until it is confirmed. */
function IdentityModal({ dialog, onChange, onClose, onSubmit }: { dialog: IdentityDialog; onChange: (dialog: IdentityDialog) => void; onClose: () => void; onSubmit: () => void }) {
  const { t } = useI18n();
  const dialogRef = useDialog(onClose);
  const now = (scope: IdentityScope) => {
    const values = scope === "global" ? dialog.author?.global : dialog.author?.repository;
    return dialog.author ? t("identityNow", { value: values && identityText(values) ? identityText(values) : t("identityNotSet") }) : undefined;
  };
  const option = (scope: IdentityScope, title: MessageKey, help: MessageKey) =>
    <label className="model-option identity-scope" data-scope={scope}><input type="radio" name="identity-scope" checked={dialog.scope === scope} onChange={() => onChange({ ...dialog, scope })} /><span><strong>{t(title)}</strong><small>{t(help)}</small>{now(scope) && <small className="identity-now">{now(scope)}</small>}</span></label>;
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><form className="input-modal identity-modal" ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="identity-modal-title" onSubmit={(event) => { event.preventDefault(); onSubmit(); }}>
    <div className="modal-heading"><div><div className="eyebrow">{t("gitOperation")}</div><h2 id="identity-modal-title">{t("identityTitle")}</h2></div><button type="button" className="icon-button soft" onClick={onClose} aria-label={t("close")}><X size={17} /></button></div>
    <label>{t("identityName")}<input autoFocus value={dialog.user} onChange={(event) => onChange({ ...dialog, user: event.target.value })} maxLength={100} autoComplete="name" /></label>
    <label>{t("identityEmail")}<input type="email" value={dialog.email} onChange={(event) => onChange({ ...dialog, email: event.target.value })} maxLength={254} autoComplete="email" /><small>{t("identityHelp")}</small></label>
    <fieldset className="model-choice identity-scopes"><legend>{t("identityScopeLegend")}</legend>
      {option("local", "identityScopeLocal", "identityScopeLocalHelp")}
      {option("global", "identityScopeGlobal", "identityScopeGlobalHelp")}
    </fieldset>
    <div className="modal-actions"><button type="button" className="ghost-button" onClick={onClose}>{t("cancel")}</button><button className="primary-button" disabled={!dialog.user.trim() || !dialog.email.trim()}><UserRound size={14} /> {t("prepare")}</button></div>
  </form></div>;
}

/**
 * Naming a branch, with what the repository already writes offered as completions. When the name
 * starts with a prefix this repo spells differently, it says so and stops there: creation is never
 * blocked, because the convention is the user's to set, not the app's to enforce.
 */
function SyncModal({ snapshot, initial, onClose, onPrepare, onStash, onGuide, onFetch, onConnect }: {
  snapshot: RepoSnapshot; initial: { ref?: string; name?: string };
  onClose: () => void; onPrepare: (args: Record<string, string>) => void;
  onStash: () => void; onGuide: () => void; onFetch: () => void; onConnect: () => void;
}) {
  const { t } = useI18n();
  const dialogRef = useDialog(onClose);
  const refs = snapshot.remoteRefs ?? [];
  const current = snapshot.branches.find(branch => branch.isCurrent);
  const atHead = snapshot.commits.find(commit => commit.hash === snapshot.head)?.refs ?? [];
  const matches = refs.filter(ref => atHead.includes(ref));
  const [ref, setRef] = useState(initial.ref ?? current?.remoteRef ?? (matches.length === 1 ? matches[0] : refs.length === 1 ? refs[0] : ""));
  const [chosen, setChosen] = useState(initial.name ?? current?.name ?? "");
  const [preferRemote, setPreferRemote] = useState(false);
  const destinations = syncDestinations(snapshot, ref);
  const name = destinations.includes(chosen) ? chosen : destinations.length === 1 ? destinations[0] : "";
  const local = snapshot.branches.find(branch => branch.name === name && branch.remoteRef === ref);
  const ahead = local?.remoteAhead ?? 0;
  const behind = local?.remoteBehind ?? 0;
  const knownPair = ref === initial.ref && (name === initial.name || destinations.length === 1);
  const chooseConflictPolicy = knownPair && ahead > 0 && behind > 0;
  const pending = snapshot.pending || snapshot.conflicts.length > 0;
  const blocked = pending || snapshot.isDirty || !refs.length;
  return <div className="modal-backdrop"><form className="input-modal sync-modal" role="dialog" aria-modal="true" aria-labelledby="sync-title" ref={dialogRef}
    onSubmit={event => { event.preventDefault(); if (!blocked && !chooseConflictPolicy && name) onPrepare({ ref, name, side: preferRemote ? "theirs" : "" }); }}>
    <div className="modal-heading"><h2 id="sync-title">{t("syncTitleAction")}</h2>
      <button type="button" className="icon-button soft" onClick={onClose} aria-label={t("close")}><X size={17} /></button></div>
    {blocked ? <p>{t(pending ? "syncPending" : snapshot.isDirty ? "syncDirty" : "syncNoRefs")}</p> : chooseConflictPolicy ? <>
      <p>{t("recoveryWhy_divergent", { branch: name, upstream: ref, ahead: counted(t, ahead, "commit", "commits"), behind: counted(t, behind, "commit", "commits") })}</p>
      <div className="recovery-choice" role="group" aria-label={t("syncOverlap")}>
        <button type="button" className="recovery-option" onClick={() => onPrepare({ ref, name, side: "theirs" })}>
          <span>{t("recoveryOption_prefer_remote", { branch: name, upstream: ref })}</span><small>{t("recoveryDetail_prefer_remote")}</small>
        </button>
        <button type="button" className="recovery-option" onClick={() => onPrepare({ ref, name })}>
          <span>{t("recoveryOption_merge_upstream", { branch: name, upstream: ref })}</span><small>{t("recoveryDetail_merge_upstream")}</small>
        </button>
      </div>
    </> : <>
      <label>{t("syncSource")}<select value={ref} onChange={event => { setRef(event.target.value); setChosen(""); }}>
        <option disabled value="">{t("syncChoose")}</option>{refs.map(item => <option key={item}>{item}</option>)}
      </select></label>
      {ref && <label>{t("syncDestination")}<select value={name} onChange={event => setChosen(event.target.value)}>
        <option disabled value="">{t("syncChoose")}</option>{destinations.map(item => <option key={item}>{item}</option>)}
      </select></label>}
      <label>{t("syncOverlap")}<select value={preferRemote ? "remote" : "ask"} onChange={event => setPreferRemote(event.target.value === "remote")}>
        <option value="ask">{t("syncAsk")}</option><option value="remote">{t("syncPrefer")}</option>
      </select></label>
      <p>{t("syncPreserves")}</p>
    </>}
    <div className="modal-actions"><button type="button" className="ghost-button" onClick={onClose}>{t("cancel")}</button>
      {pending ? <button type="button" className="primary-button" onClick={onGuide}>{t("resolveConflictsButton")}</button>
        : snapshot.isDirty ? <button type="button" className="primary-button" onClick={onStash}>{t("stashTitle")}</button>
        : !refs.length ? <button type="button" className="primary-button" onClick={snapshot.remotes.length ? onFetch : onConnect}>{t(snapshot.remotes.length ? "fetch" : "connectRemoteTitle")}</button>
        : !chooseConflictPolicy && <button className="primary-button" disabled={!name}>{t("prepare")}</button>}
    </div>
  </form></div>;
}

function InputModal({ dialog, branches, onChange, onClose, onSubmit }: { dialog: InputDialog; branches: Branch[]; onChange: (value: string) => void; onClose: () => void; onSubmit: () => void }) {
  const { t } = useI18n();
  const dialogRef = useDialog(onClose);
  const creating = dialog.operation === "create_branch" || dialog.operation === "rename_branch";
  const remote = dialog.operation === "add_remote" || dialog.operation === "edit_remote_url";
  const options = useMemo(
    () => remote ? [] : creating ? namingCompletions(branches) : branches.filter((branch) => !branch.isCurrent).map((branch) => branch.name),
    [creating, branches, remote]
  );
  const hint = useMemo(() => creating ? variantHint(dialog.value, branches) : undefined, [creating, dialog.value, branches]);
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <form className="input-modal" ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="input-modal-title" onSubmit={(event) => { event.preventDefault(); onSubmit(); }}>
      <div className="modal-heading"><div><div className="eyebrow">{t("gitOperation")}</div><h2 id="input-modal-title">{dialog.title}</h2></div><button type="button" className="icon-button soft" onClick={onClose} aria-label={t("close")}><X size={17} /></button></div>
      <label>{dialog.label}<input autoFocus value={dialog.value} onChange={(event) => onChange(event.target.value)}
        list={options.length ? "branch-options" : undefined} maxLength={dialog.operation === "edit_remote_url" ? undefined : 200}
        spellCheck={remote ? false : undefined} autoComplete={remote ? "off" : undefined} /></label>
      {options.length > 0 && <datalist id="branch-options">{options.map((option) => <option value={option} key={option} />)}</datalist>}
      {hint && <p className="naming-hint" role="status"><Lightbulb size={12} /><span>{t("repositoryUses", { prefix: hint.canonical, count: counted(t, hint.count, "branch", "branches"), suggestion: `${hint.canonical}/…` })} <button type="button" onClick={() => onChange(`${hint.canonical}/${dialog.value.trim().slice(hint.typed.length + 1)}`)}><code>{hint.canonical}/…</code></button></span></p>}
      <div className="modal-actions"><button type="button" className="ghost-button" onClick={onClose}>{t("cancel")}</button>
        <button className="primary-button" disabled={!dialog.value.trim()}>{remote ? <Cloud size={14} /> : <GitBranch size={14} />} {t(dialog.operation === "create_branch" ? "createAndSwitch" : dialog.operation === "rename_branch" ? "rename" : "prepare")}</button>
      </div>
    </form>
  </div>;
}

function pendingLabel(kind: PendingOperationKind, t: Translate) {
  return t(kind === "rebase" ? "pendingRebase" : kind === "merge" ? "pendingMerge" : kind === "cherry_pick" ? "pendingCherryPick" : "pendingRevert");
}

/**
 * The repository is holding a half-finished job. This says which one, how far it got and what is in
 * the way, because "a rebase is happening" is not enough to decide anything — and every way out is
 * spelled out in terms of what it costs, since aborting and skipping both throw work away.
 */
function PendingBanner({ snapshot, busy, configured, onContinue, onSkip, onAbort, onGuide, onResolve }: {
  snapshot: RepoSnapshot; busy: boolean; configured: boolean;
  onContinue: () => void; onSkip: () => void; onAbort: () => void; onGuide: () => void; onResolve: () => void;
}) {
  const { t } = useI18n();
  const pending = snapshot.pending;
  const progress = pending?.step && pending.total ? t("pendingProgress", { step: pending.step, total: pending.total }) : "";
  const target = pending?.branch && pending.onto ? t("pendingTargetBoth", { branch: pending.branch, onto: pending.onto }) : pending?.onto ? t("pendingTarget", { onto: pending.onto }) : "";
  const blocked = snapshot.conflicts.length;
  return <div className="rebase-banner">
    <AlertTriangle size={16} />
    <div>
      <strong>{pending ? `${pendingLabel(pending.kind, t)}${progress}` : t("guideTitle_none")}</strong>
      <span>{blocked
        ? `${counted(t, blocked, "conflictFile", "conflictFiles")}${target}. ${t("conflictsBlock")}`
        : t("noOpenConflicts", { target })}</span>
    </div>
    <button className="outline-button small guide-open" onClick={onGuide} disabled={busy} title={t("resolveConflictsTitle")}><ListTree size={13} /> {t("resolveConflictsButton")}</button>
    {blocked > 0 && configured && <button className="outline-button small" onClick={onResolve} disabled={busy} title={t("proposeResolutionTitle")}><Sparkles size={13} /> {t("proposeResolution")}</button>}
    {pending && <button className="outline-button small" onClick={onContinue} disabled={busy || blocked > 0} title={blocked ? t("conflictsRemain") : t("continueTitle")}>{t("continue")}</button>}
    {pending && canSkipPending(pending.kind) && <button className="danger-link" onClick={onSkip} disabled={busy} title={t("skipTitle")}>{t("skipCommit")}</button>}
    {pending && <button className="danger-link" onClick={onAbort} disabled={busy} title={t("abortTitle")}>{t("abort")}</button>}
  </div>;
}

function canSkipPending(kind: PendingOperationKind) { return kind === "rebase" || kind === "cherry_pick"; }

/** Seven conflict kinds, written as message keys: "both-modified" → "conflictShape_both_modified". */
function conflictShapeKey(kind: ConflictGuideFile["kind"]) {
  return `conflictShape_${kind.replace(/-/g, "_")}` as MessageKey;
}

function sideName(side: ConflictSideIdentity, t: Translate) {
  return side.name || side.commit?.shortHash || t("sideUnknown");
}

function formatSize(bytes: number | undefined) {
  if (bytes === undefined) return "—";
  if (bytes < 1024) return `${bytes} B`;
  return bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * The guided resolver. Every conflict is explained from the repository alone — which job holds it,
 * what each version is called in real branch and commit names, and during a rebase why Git's words
 * point the other way — and each file gets only the choices its shape supports. Nothing is written
 * until the person presses the button, and the main process checks every choice against the files
 * as they are then. The assistant is one optional button here, never the way in.
 */
function ConflictResolverModal({ guide, result, snapshot, busy, configured, onApply, onReadAgain, onOpenFile, onAskAssistant, onNext, onClose }: {
  guide: ConflictGuide; result?: ConflictChoiceResult; snapshot: RepoSnapshot; busy: boolean; configured: boolean;
  onApply: (choices: ConflictChoiceRequest[]) => void; onReadAgain: () => void; onOpenFile: (file: string) => void;
  onAskAssistant: () => void; onNext: (operation: "continue_operation" | "skip_operation" | "abort_operation") => void; onClose: () => void;
}) {
  const { t } = useI18n();
  const [chosen, setChosen] = useState<Record<string, ConflictChoice>>({});
  const [compared, setCompared] = useState<string[]>([]);
  const dialogRef = useDialog(onClose);
  // A fresh read keeps a choice only where it still fits and the file did not move on under it.
  const lastGuide = useRef(guide.id);
  useEffect(() => {
    if (lastGuide.current === guide.id) return;
    lastGuide.current = guide.id;
    const unsettled = new Set(result?.outcomes.filter((outcome) => ["changed", "refused", "failed"].includes(outcome.status)).map((outcome) => outcome.path));
    setChosen((current) => result?.stale === "operation" || result?.stale === "repository" ? {} : Object.fromEntries(Object.entries(current).filter(([path, choice]) =>
      !unsettled.has(path) && guide.files.find((file) => file.path === path)?.choices.includes(choice))));
  }, [guide, result]);

  const ours = sideName(guide.sides.ours, t);
  const theirs = sideName(guide.sides.theirs, t);
  const nameOf = (side: ConflictSideId) => side === "ours" ? ours : theirs;
  const title = guide.operation === "merge" ? t("guideTitle_merge", { ours, theirs })
    : guide.operation === "rebase" ? t("guideTitle_rebase", { branch: guide.branch ?? theirs, onto: ours })
    : guide.operation === "cherry_pick" ? t("guideTitle_cherry_pick", { ours })
    : guide.operation === "revert" ? t("guideTitle_revert", { ours })
    : t("guideTitle_none");
  const requests = guide.files.flatMap((file) => chosen[file.path] ? [{ path: file.path, choice: chosen[file.path] }] : []);
  const applied = result?.outcomes.filter((outcome) => outcome.status === "applied") ?? [];
  const notReached = result?.outcomes.filter((outcome) => outcome.status === "not_applied") ?? [];
  const current = guide.sides.theirs.commit ? `${guide.sides.theirs.commit.shortHash} “${guide.sides.theirs.commit.subject}”` : t("theCurrentCommit");
  const operationNoun = guide.operation ? t(`opNoun_${guide.operation}` as MessageKey) : "";
  const unresolved = snapshot.conflicts.length;

  const effect = (file: ConflictGuideFile, choice: ConflictChoice) => {
    if (choice === "edited") return t("choiceEffect_edited");
    if (choice === "delete") {
      const holder = file.ours.present ? "ours" : file.theirs.present ? "theirs" : undefined;
      return holder ? t("choiceEffect_delete", { holder: nameOf(holder) }) : t("choiceEffect_deleteBoth");
    }
    const other: ConflictSideId = choice === "ours" ? "theirs" : "ours";
    return file[other].present ? t("choiceEffect_keep", { name: nameOf(choice), other: nameOf(other) }) : t("choiceEffect_keepOnly", { name: nameOf(choice) });
  };
  const choiceLabel = (choice: ConflictChoice) => choice === "edited" ? t("choiceEdited") : choice === "delete" ? t("choiceDelete") : t("choiceKeep", { name: nameOf(choice) });

  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="commit-modal wide conflict-guide" ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="guide-title">
      <div className="modal-heading">
        <div><div className="eyebrow">{t("guideEyebrow")}{guide.step && guide.total ? ` · ${t("guideProgress", { step: guide.step, total: guide.total })}` : ""}</div><h2 id="guide-title">{title}</h2></div>
        <button className="icon-button soft" onClick={onClose} aria-label={t("close")}><X size={17} /></button>
      </div>

      <div className="guide-sides" aria-label={t("guideSidesHeading")}>
        {(["ours", "theirs"] as const).map((id) => {
          const side = guide.sides[id];
          return <div className={`guide-side ${id}`} key={id}>
            <strong>{nameOf(id)}</strong>
            <span>{t(`sideRole_${side.role}` as MessageKey)}</span>
            {side.commit && <code>{t("sideCommit", { hash: side.commit.shortHash, subject: side.commit.subject })}</code>}
            <small>{t(id === "ours" ? "gitWordOurs" : "gitWordTheirs")}</small>
          </div>;
        })}
      </div>

      {result && <div className="modal-note attention guide-outcome" role="alert"><AlertTriangle size={15} /><div>
        {applied.length > 0 && <span>{t("guideApplied", { files: applied.map((outcome) => outcome.path).join(", ") })}</span>}
        {result.stale === "files" && <span>{t("guideStaleFiles")}</span>}
        {result.stale === "operation" && <span>{t("guideStaleOperation")}</span>}
        {result.stale === "repository" && <span>{t("guideStaleRepository")}</span>}
        {result.outcomes.filter((outcome) => outcome.status === "refused").map((outcome) => <span key={outcome.path}>{t(outcome.reason === "path" ? "guideRefusedPath" : outcome.reason === "missing" ? "guideRefusedMissing" : "guideRefusedMarkers", { path: outcome.path })}</span>)}
        {result.outcomes.filter((outcome) => outcome.status === "failed").map((outcome) => <span key={outcome.path}>{t(outcome.restored ? "guideFailedRestored" : "guideFailedNotRestored", { path: outcome.path })}{outcome.detail ? ` (${outcome.detail})` : ""}</span>)}
        {notReached.length > 0 && <span>{t("guideNotReached", { files: notReached.map((outcome) => outcome.path).join(", ") })}</span>}
      </div></div>}

      {guide.files.length > 0
        ? <div className="modal-note"><ShieldCheck size={15} /><span>{t("guideIntro")}</span></div>
        : <div className="modal-note"><Check size={15} /><span>{t("guideNoConflicts")}</span></div>}

      {guide.files.map((file) => {
        const open = compared.includes(file.path);
        return <div className={`resolution guide-file ${chosen[file.path] ? "accepted" : ""}`} key={file.path} data-path={file.path}>
          <div className="resolution-heading guide-file-heading">
            <div>
              <strong>{file.path}</strong>
              <span>{t(conflictShapeKey(file.kind), { ours, theirs })}{file.binary ? ` ${t("conflictBinary")}` : ""}</span>
              {file.renames.map((rename) => <span key={`${rename.side}:${rename.from}:${rename.to}`}>{t("conflictRenamed", { side: nameOf(rename.side), from: rename.from, to: rename.to })}</span>)}
              {file.working.present && !file.binary && <span className={file.working.markers ? "guide-markers" : "guide-clean"}>{t(file.working.markers ? "stillHasMarkers" : "noMarkersLeft")}</span>}
              {!file.working.present && <span>{t(file.working.blocked ? "guideBlockedPath" : "notOnDisk")}</span>}
            </div>
            <div className="guide-file-tools">
              {(file.ours.present || file.theirs.present) && <button className="ghost-button small" onClick={() => setCompared((items) => open ? items.filter((item) => item !== file.path) : [...items, file.path])}>{t(open ? "hideVersions" : "compareVersions")}</button>}
              {file.working.present && !file.binary && <button className="outline-button small" onClick={() => onOpenFile(file.path)} disabled={busy}><Pencil size={12} /> {t("openInEditor")}</button>}
            </div>
          </div>
          {open && <div className="guide-versions">
            {(["ours", "theirs"] as const).map((id) => <div key={id}>
              <span className="eyebrow">{nameOf(id)}</span>
              {!file[id].present ? <div className="diff-empty">{t("versionAbsent", { name: nameOf(id) })}</div>
                : file[id].preview === undefined ? <div className="diff-empty">{t("versionBinary", { size: formatSize(file[id].size) })}</div>
                : <pre>{file[id].preview}</pre>}
              {file[id].previewTruncated && <small>{t("previewTruncated")}</small>}
            </div>)}
          </div>}
          <div className="guide-choices" role="radiogroup" aria-label={file.path}>
            {file.choices.map((choice) => <label key={choice} className={chosen[file.path] === choice ? "selected" : ""}>
              <input type="radio" name={`choice-${guide.id}-${file.path}`} value={choice} checked={chosen[file.path] === choice} disabled={busy}
                onChange={() => setChosen((items) => ({ ...items, [file.path]: choice }))} />
              <span>{choiceLabel(choice)}</span>
            </label>)}
          </div>
          {chosen[file.path] && <p className="guide-effect">{effect(file, chosen[file.path])}</p>}
        </div>;
      })}

      <div className="guide-assistant">
        {configured
          ? <><span>{t("guideAssistantOptional")}</span>{unresolved > 0 && <button className="outline-button small" onClick={onAskAssistant} disabled={busy}><Sparkles size={13} /> {t("guideAskAssistant")}</button>}</>
          : <span>{t("guideNoAssistant")}</span>}
      </div>

      {guide.operation && <div className="guide-next">
        <span className="eyebrow">{t("nextStepsHeading")}</span>
        <p>{guide.operation === "merge" ? t("nextContinue_merge") : t("nextContinue_sequence", { commit: current })}{" "}
          {guide.operation !== "merge" && (guide.remaining ? t("nextLater", { count: counted(t, guide.remaining, "commit", "commits") }) : t("nextLast"))}</p>
        {canSkipPending(guide.operation) && <p>{t("nextSkip", { commit: current })}</p>}
        <p>{t("nextAbort", { operation: operationNoun })}</p>
        <small>{t("nextConfirm")}{unresolved > 0 ? ` ${t("nextBlocked")}` : ""}</small>
        <div className="guide-next-actions">
          <button className="outline-button small" onClick={() => onNext("continue_operation")} disabled={busy || unresolved > 0} title={unresolved ? t("conflictsRemain") : t("continueTitle")}>{t("continue")}</button>
          {canSkipPending(guide.operation) && <button className="danger-link" onClick={() => onNext("skip_operation")} disabled={busy} title={t("skipTitle")}>{t("skipCommit")}</button>}
          <button className="danger-link" onClick={() => onNext("abort_operation")} disabled={busy} title={t("abortTitle")}>{t("abort")}</button>
        </div>
      </div>}

      <div className="modal-actions">
        <button className="ghost-button" onClick={onReadAgain} disabled={busy} title={t("guideReadAgainTitle")}><RefreshCcw size={13} /> {t("guideReadAgain")}</button>
        <button className="primary-button guide-apply" onClick={() => onApply(requests)} disabled={busy || !requests.length} title={requests.length ? undefined : t("guideNothingChosen")}>
          {busy ? <LoaderCircle className="spin" size={14} /> : <Check size={14} />} {t("guideApply", { count: counted(t, requests.length, "file", "files") })}
        </button>
      </div>
    </div>
  </div>;
}

/**
 * The proposal, file by file, as a diff against what is on disk right now. This is the review the
 * whole feature rests on: accepting is a deliberate act per file, and the model's own doubt is shown
 * rather than buried, because a confident-looking wrong merge is the failure mode that matters.
 */
function ConflictProposalModal({ proposal, result, busy, onApply, onReviewAgain, onClose }: {
  proposal: ConflictProposal; result?: ConflictApplyResult; busy: boolean;
  onApply: (accepted: string[]) => void; onReviewAgain: () => void; onClose: () => void;
}) {
  const { t } = useI18n();
  // Nothing starts ticked: the model's confidence is shown, but only a person's review accepts a file.
  const [accepted, setAccepted] = useState<string[]>([]);
  const dialogRef = useDialog(onClose);
  const outcomeOf = (path: string) => result?.outcomes.find((outcome) => outcome.path === path);
  // A file that moved on since the review can never be written from this proposal; neither can any
  // file once the operation or the repository is not the one it was drafted for.
  const blocked = (path: string) => result?.stale === "operation" || result?.stale === "repository" || outcomeOf(path)?.status === "changed";
  const toggle = (path: string) => setAccepted((current) => current.includes(path) ? current.filter((item) => item !== path) : [...current, path]);
  const chosen = proposal.resolutions.filter((resolution) => accepted.includes(resolution.path) && !blocked(resolution.path));
  const applied = result?.outcomes.filter((outcome) => outcome.status === "applied") ?? [];
  const failed = result?.outcomes.find((outcome) => outcome.status === "failed");

  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="commit-modal wide" ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="proposal-title">
      <div className="modal-heading">
        <div><div className="eyebrow">{t("proposedResolution")}</div><h2 id="proposal-title">{t("reviewBeforeAccepting")}</h2></div>
        <button className="icon-button soft" onClick={onClose} aria-label={t("dismissProposal")}><X size={17} /></button>
      </div>
      {result
        ? <div className="modal-note attention" role="alert"><AlertTriangle size={15} /><div>
          {result.stale === "files" && <span>{t("proposalStaleFiles")}</span>}
          {result.stale === "operation" && <span>{t("proposalStaleOperation")}</span>}
          {result.stale === "repository" && <span>{t("proposalOtherRepository")}</span>}
          {!result.stale && applied.length > 0 && <span>{t("proposalPartlyApplied", { files: applied.map((outcome) => outcome.path).join(", ") })}</span>}
          {!result.stale && !applied.length && <span>{t("proposalNotApplied")}</span>}
          {failed && <span>{t(failed.restored ? "resolutionFailedRestored" : "resolutionFailedNotRestored", { path: failed.path })}{failed.detail ? ` (${failed.detail})` : ""}</span>}
          {result.outcomes.some((outcome) => outcome.status === "changed") && !failed && result.stale === undefined && <span>{t("proposalChangedDuringApply")}</span>}
          <button className="outline-button small" onClick={onReviewAgain} disabled={busy}><Sparkles size={13} /> {t("reviewConflictsAgain")}</button>
        </div></div>
        : <div className="modal-note"><ShieldCheck size={15} /><span>{t("nothingWritten")} {t("proposalReviewEach")}</span></div>}
      {proposal.resolutions.map((resolution) => <div className={`resolution ${accepted.includes(resolution.path) && !blocked(resolution.path) ? "accepted" : ""}`} key={resolution.path}>
        <label className="resolution-heading">
          <input type="checkbox" checked={accepted.includes(resolution.path) && !blocked(resolution.path)} disabled={blocked(resolution.path)} onChange={() => toggle(resolution.path)} />
          <div>
            <strong>{resolution.path}</strong>
            <span>{resolution.rationale}</span>
          </div>
          {outcomeOf(resolution.path)?.status === "changed" && <span className="resolution-doubt">{t("changedSinceReview")}</span>}
          {outcomeOf(resolution.path)?.status === "failed" && <span className="resolution-doubt">{t("resolutionNotApplied")}</span>}
          {resolution.confidence === "low" && <span className="resolution-doubt" title={t("reviewCarefully")}>{t("reviewCarefully")}</span>}
        </label>
        <DiffView diff={lineDiff(proposal.current[resolution.path] ?? "", resolution.content)} truncated={false} />
      </div>)}
      {proposal.skipped.length > 0 && <div className="resolution-skipped">
        <span className="eyebrow">{t("unresolved")}</span>
        {proposal.skipped.map((entry) => <div key={entry.path}><strong>{entry.path}</strong><span>{entry.reason}</span></div>)}
      </div>}
      <div className="modal-actions">
        <button className="ghost-button" onClick={onClose}>{t("discardAll")}</button>
        <button className="primary-button" onClick={() => onApply(chosen.map((resolution) => resolution.path))} disabled={busy || !chosen.length}>
          <Check size={14} /> {t("acceptFiles", { count: counted(t, chosen.length, "file", "files") })}
        </button>
      </div>
    </div>
  </div>;
}

/**
 * A plain line-by-line difference, enough to see what the proposal changes. It is not Myers: for a
 * conflicted file against its resolution, showing the conflict block going and what replaced it is
 * what the reviewer needs, and a smarter algorithm would not tell them anything more.
 */
function lineDiff(before: string, after: string) {
  const from = before.split("\n");
  const to = after.split("\n");
  const shared = new Set(to);
  const kept = new Set(from);
  const lines: string[] = [`--- en conflicto`, `+++ propuesto`];
  let index = 0;
  for (const line of from) {
    if (shared.has(line)) {
      while (index < to.length && !kept.has(to[index])) lines.push(`+${to[index++]}`);
      if (index < to.length && to[index] === line) index += 1;
      lines.push(` ${line}`);
    } else lines.push(`-${line}`);
  }
  while (index < to.length) lines.push(`+${to[index++]}`);
  return lines.join("\n");
}

/** A unified diff, coloured by what each line does. No parsing beyond the first character. */
function DiffView({ diff, truncated }: { diff: string; truncated: boolean }) {
  const { t } = useI18n();
  const lines = useMemo(() => diff.split("\n"), [diff]);
  if (!diff.trim()) return <div className="diff-empty">{t("binaryDiff")}</div>;
  return <div className="diff-view"><pre>{lines.map((line, index) => {
    const kind = line.startsWith("+++") || line.startsWith("---") || line.startsWith("diff ") || line.startsWith("index ")
      ? "meta"
      : line.startsWith("@@") ? "hunk" : line.startsWith("+") ? "add" : line.startsWith("-") ? "remove" : "context";
    return <span className={`diff-line ${kind}`} key={index}>{line || " "}</span>;
  })}</pre>{truncated && <div className="diff-note">{t("diffTruncated")}</div>}</div>;
}

function PendingDiffView({ detail }: { detail: CommitDetail }) {
  const { t } = useI18n();
  return <div className="diff-pending" aria-busy="true">
    <DiffView diff={detail.diff} truncated={detail.truncated} />
    <div className="diff-pending-overlay" role="status"><LoaderCircle className="spin" size={15} /> {t("readingFile")}</div>
  </div>;
}

/**
 * What a commit actually changed. Until now this dialog listed a hash, an author and a date — every
 * fact about the commit except the only one anyone opens it for.
 */
function CommitModal({ commit, initialFile, repoPath, onClose }: { commit: Commit; initialFile?: FileChange; repoPath: string; onClose: () => void }) {
  const { t, locale } = useI18n();
  const [detail, setDetail] = useState<CommitDetail>();
  const [error, setError] = useState<string>();
  const [selectedFile, setSelectedFile] = useState<FileChange>();
  const [fileDetail, setFileDetail] = useState<{ path: string; detail: CommitDetail }>();
  const [fileError, setFileError] = useState<{ path: string; message: string }>();
  const dialogRef = useDialog(onClose);
  useEffect(() => {
    let live = true;
    setDetail(undefined);
    setError(undefined);
    setSelectedFile(initialFile);
    setFileDetail(undefined);
    setFileError(undefined);
    window.gitcat.getCommitDetail(repoPath, commit.hash)
      .then((next) => { if (live) setDetail(next); })
      .catch((reason) => { if (live) setError(cleanError(reason, t("fallbackReadCommit"))); });
    return () => { live = false; };
  }, [repoPath, commit.hash]);
  useEffect(() => {
    if (!selectedFile) return;
    let live = true;
    window.gitcat.getCommitFileDiff(repoPath, commit.hash, selectedFile.path)
      .then((next) => { if (live) setFileDetail({ path: selectedFile.path, detail: next }); })
      .catch((reason) => { if (live) setFileError({ path: selectedFile.path, message: cleanError(reason, t("fallbackReadFile")) }); });
    return () => { live = false; };
  }, [repoPath, commit.hash, selectedFile?.path]);

  const selectedDetail = selectedFile && fileDetail?.path === selectedFile.path ? fileDetail.detail : undefined;
  const selectedError = selectedFile && fileError?.path === selectedFile.path ? fileError.message : undefined;

  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="commit-modal wide" ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="commit-modal-title">
      <div className="modal-heading">
        <div><div className="eyebrow">COMMIT {commit.shortHash}</div><h2 id="commit-modal-title">{commit.subject || t("commitWithoutMessage")}</h2></div>
        <button className="icon-button soft" onClick={onClose} aria-label={t("commitDetails")}><X size={17} /></button>
      </div>
      <dl>
        <div><dt>{t("author")}</dt><dd>{commit.author}<span>{commit.email}</span></dd></div>
        <div><dt>{t("date")}</dt><dd>{formatDateFull(commit.date, locale)}<span>{relativeTime(commit.date, locale)}</span></dd></div>
        <div><dt>{t("hash")}</dt><dd><code>{commit.hash}</code></dd></div>
        {commit.parents.length > 1 && <div><dt>{t("mergeDetailsLabel")}</dt><dd>{t("mergeDetails", { hash: commit.parents[0].slice(0, 7) })}</dd></div>}
      </dl>
      {error && <div className="modal-error" role="alert"><AlertTriangle size={14} />{error}</div>}
      {!detail && !error && <div className="graph-loading"><LoaderCircle className="spin" size={15} /> {t("readingChange")}</div>}
      {detail && <>
        <div className="detail-files"><span className="eyebrow">{counted(t, detail.files.length, "file", "files").toUpperCase()}</span>
          {detail.files.map((file) => <button className={`change-row ${selectedFile?.path === file.path ? "selected" : ""}`} key={file.path} onClick={() => setSelectedFile(file)} aria-pressed={selectedFile?.path === file.path} title={t("showFile", { path: file.path })}>
            <span className={`change-code code-${file.code[0]?.toLowerCase()}`}>{file.code}</span>
            <span className="change-status">{changeStatus(file.code, t)}</span>
            <span className="change-path" title={file.path}>{file.path}</span>
            <Info size={13} className="change-more" />
          </button>)}
        </div>
        {selectedFile && <div className="diff-toolbar"><span>{t("showingOnly")} <code>{selectedFile.path}</code></span><button className="ghost-button small" onClick={() => setSelectedFile(undefined)}>{t("showAllFiles")}</button></div>}
        {selectedError && <div className="modal-error" role="alert"><AlertTriangle size={14} />{selectedError}</div>}
        {selectedFile ? selectedDetail ? <DiffView diff={selectedDetail.diff} truncated={selectedDetail.truncated} /> : selectedError ? <DiffView diff={detail.diff} truncated={detail.truncated} /> : <PendingDiffView detail={detail} /> : <DiffView diff={detail.diff} truncated={detail.truncated} />}
      </>}
    </div>
  </div>;
}

/** The same reading for a file that has not been committed yet. */
function FileDiffModal({ file, repoPath, onClose }: { file: FileChange; repoPath: string; onClose: () => void }) {
  const { t } = useI18n();
  const [detail, setDetail] = useState<CommitDetail>();
  const [error, setError] = useState<string>();
  const dialogRef = useDialog(onClose);
  useEffect(() => {
    let live = true;
    window.gitcat.getWorkingFileDiff(repoPath, file.path)
      .then((next) => { if (live) setDetail(next); })
      .catch((reason) => { if (live) setError(cleanError(reason, t("fallbackReadFile"))); });
    return () => { live = false; };
  }, [repoPath, file.path]);

  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="commit-modal wide" ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="file-modal-title">
      <div className="modal-heading">
        <div><div className="eyebrow">{t("uncommittedChange", { status: changeStatus(file.code, t) })}</div><h2 id="file-modal-title">{file.path}</h2></div>
        <button className="icon-button soft" onClick={onClose} aria-label={t("closeDiffs")}><X size={17} /></button>
      </div>
      {error && <div className="modal-error" role="alert"><AlertTriangle size={14} />{error}</div>}
      {!detail && !error && <div className="graph-loading"><LoaderCircle className="spin" size={15} /> {t("readingFile")}</div>}
      {detail && <DiffView diff={detail.diff} truncated={detail.truncated} />}
    </div>
  </div>;
}

/** Inspect a file or exactly the files the form will save, without leaving the editor. */
function SaveDiff({ files, repoPath, individual }: { files: FileChange[]; repoPath: string; individual: boolean }) {
  const { t, locale } = useI18n();
  const paths = files.map((file) => file.path);
  const key = JSON.stringify([repoPath, individual, locale, files.map(({ path, version }) => [path, version])]);
  const [loaded, setLoaded] = useState<{ key: string; detail: CommitDetail } | { key: string; error: string }>();
  useEffect(() => {
    let live = true;
    const read = individual
      ? window.gitcat.getWorkingFileDiff(repoPath, paths[0])
      : window.gitcat.getSelectionDiff(repoPath, paths, locale);
    void read.then((detail) => { if (live) setLoaded({ key, detail }); })
      .catch((reason) => { if (live) setLoaded({ key, error: cleanError(reason, t("fallbackReadFile")) }); });
    return () => { live = false; };
  }, [key]);
  if (loaded?.key !== key) return <div className="graph-loading" role="status"><LoaderCircle className="spin" size={15} /> {t("readingFile")}</div>;
  if ("error" in loaded) return <div className="modal-error" role="alert"><AlertTriangle size={14} />{loaded.error}</div>;
  return !individual && !loaded.detail.diff.trim() ? <p className="detail-note">{t("selectedDiffEmpty")}</p>
    : <DiffView diff={loaded.detail.diff} truncated={loaded.detail.truncated} />;
}

/**
 * The disclosure: what leaves this computer for the configured provider, which files this request reads and
 * what happens to each, the repository's exclusions, and what the local secret check can and cannot do.
 * Every change here is saved on this computer straight away, and the list is read again so it stays true.
 */
function SharingDialog({ initial, paths, repoName, onAccept, onClose, onShowFile }: {
  initial: AiSharingPreview; paths?: string[]; repoName: string;
  onAccept: () => Promise<void>; onClose: () => void; onShowFile: (path: string) => void;
}) {
  const { t, locale } = useI18n();
  const [preview, setPreview] = useState(initial);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const dialogRef = useDialog(onClose);
  const act = async (change: () => Promise<unknown>) => {
    setBusy(true); setError(undefined);
    try {
      await change();
      setPreview(await window.gitcat.getAiSharing(preview.repoPath, preview.purpose, paths, locale));
      return true;
    } catch (reason) {
      setError(cleanError(reason, t("fallbackSharing")));
      return false;
    } finally { setBusy(false); }
  };
  const setExclusions = (next: string[]) => act(() => window.gitcat.setAiSharingExclusions(preview.repoPath, next, locale));
  const review = (file: string, share: boolean) => act(() => window.gitcat.setAiSharingReview(preview.repoPath, file, share, locale));
  const addExclusion = async () => {
    const pattern = draft.trim();
    if (pattern && await setExclusions([...preview.exclusions, pattern])) setDraft("");
  };
  const accept = async () => {
    setBusy(true); setError(undefined);
    try { await onAccept(); } catch (reason) { setError(cleanError(reason, t("fallbackSharing"))); setBusy(false); }
  };
  const historyOnly = preview.scope === "metadata";
  return <div className="modal-backdrop">
    <div className="commit-modal sharing-modal" ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="sharing-title">
      <div className="modal-heading">
        <h2 id="sharing-title">{t(historyOnly ? "sharingHistoryTitle" : preview.acknowledged ? "sharingReviewTitle" : "sharingTitle", { name: repoName })}</h2>
        <button className="icon-button soft" onClick={onClose} aria-label={t("close")}><X size={17} /></button>
      </div>
      {historyOnly ? <p className="sharing-copy">{t("sharingHistoryCopy", { model: preview.model, destination: preview.destination })}</p> : <>
      <p className="sharing-copy">{t("sharingWhatLeaves", { model: preview.model, destination: preview.destination })}</p>
      <p className="sharing-copy">{t(`sharingPurpose_${preview.purpose}` as MessageKey)}</p>
      <section className="sharing-section" aria-label={t("sharingFilesHeading")}>
        <span className="eyebrow">{t("sharingFilesHeading")}</span>
        {preview.files.length ? <ul className="sharing-files">{preview.files.map((file) => <li key={file.path} className={`sharing-file ${file.status}`}>
          <div>
            <strong>{file.path}</strong>
            <span>{t(`sharingStatus_${file.status}` as MessageKey)}{file.findings.length ? ` · ${file.findings.slice(0, 4).map((finding) => findingDetail(finding, t)).join("; ")}` : ""}</span>
            {file.status === "likely_secret" && <small>{t("sharingSecretHint")}</small>}
          </div>
          <div className="sharing-file-actions">
            {(file.status === "likely_secret" || file.status === "reviewed") && <button className="ghost-button small" onClick={() => onShowFile(file.path)}><FileDiff size={12} />{t("sharingShowFile")}</button>}
            {file.status === "likely_secret" && <button className="outline-button small" disabled={busy} onClick={() => void review(file.path, true)}>{t("sharingShareVersion")}</button>}
            {file.status === "reviewed" && <button className="outline-button small" disabled={busy} onClick={() => void review(file.path, false)}>{t("sharingStopSharing")}</button>}
            {file.status === "sent" && <button className="ghost-button small" disabled={busy} onClick={() => void setExclusions([...preview.exclusions, `/${file.path}`])}><EyeOff size={12} />{t("sharingDontShare")}</button>}
          </div>
        </li>)}</ul> : <p className="detail-note">{t("sharingNoFiles")}</p>}
      </section>
      <section className="sharing-section" aria-label={t("exclusionsHeading")}>
        <span className="eyebrow">{t("exclusionsHeading")}</span>
        {preview.exclusions.length ? <ul className="sharing-exclusions">{preview.exclusions.map((pattern) => <li key={pattern}>
          <code>{pattern}</code>
          <button className="mini-icon" onClick={() => void setExclusions(preview.exclusions.filter((item) => item !== pattern))} disabled={busy} aria-label={t("removeExclusion", { pattern })}><X size={12} /></button>
        </li>)}</ul> : <p className="detail-note">{t("noExclusions")}</p>}
        <form className="exclusion-form" onSubmit={(event) => { event.preventDefault(); void addExclusion(); }}>
          <input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder={t("exclusionPlaceholder")} aria-label={t("exclusionsHeading")} maxLength={300} />
          <button className="outline-button small" disabled={busy || !draft.trim()}><Plus size={12} />{t("addExclusion")}</button>
        </form>
        <small>{t("exclusionsHelp")}</small>
      </section>
      <details className="technical-details"><summary>{t("sharingEyebrow")}</summary>
        <p>{t("secretDetectorLimits")} {t("sharingStorage")}</p>
      </details>
      {preview.acknowledgedAt && <p className="file-inclusion-note">{t("sharingAgreedOn", { date: formatDateFull(preview.acknowledgedAt, locale) })}</p>}
      </>}
      {error && <div className="modal-error" role="alert"><AlertTriangle size={14} />{error}</div>}
      <div className="modal-actions">
        {preview.acknowledged
          ? <button className="primary-button" onClick={onClose}><Check size={14} />{t("sharingDone")}</button>
          : <><button className="ghost-button" onClick={onClose}>{t("sharingNotNow")}</button><button className="primary-button sharing-accept" onClick={() => void accept()} disabled={busy}><Check size={14} />{t(historyOnly ? "sharingAllowHistory" : "sharingAccept")}</button></>}
      </div>
    </div>
  </div>;
}

/**
 * A menu at the pointer. It closes on a click elsewhere, on Escape, on scroll or on resize, and the
 * arrow keys move between its entries, so it behaves like the menus of the rest of the system.
 */
function ContextMenu({ x, y, items, label, onClose }: { x: number; y: number; items: MenuEntry[]; label: string; onClose: () => void }) {
  const menu = useRef<HTMLDivElement>(null);
  const opener = useRef(document.activeElement as HTMLElement | null);
  useLayoutEffect(() => () => { if (opener.current?.isConnected) opener.current.focus(); }, []);
  const [position, setPosition] = useState({ left: x, top: y });
  useLayoutEffect(() => {
    const box = menu.current?.getBoundingClientRect();
    if (!box) return;
    setPosition({ left: Math.max(8, Math.min(x, window.innerWidth - box.width - 8)), top: Math.max(8, Math.min(y, window.innerHeight - box.height - 8)) });
    menu.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, [x, y]);
  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node) && !(event.target as Element).closest?.('[data-action="tools"][aria-expanded="true"]')) onClose();
    };
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", key);
    window.addEventListener("resize", onClose);
    window.addEventListener("wheel", onClose, { passive: true });
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", key);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("wheel", onClose);
    };
  }, [onClose]);
  const walk = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const buttons = [...(menu.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    buttons[(index + (event.key === "ArrowDown" ? 1 : buttons.length - 1)) % buttons.length]?.focus();
  };
  return <div ref={menu} className="context-menu" role="menu" aria-label={label} style={position} onKeyDown={walk} onContextMenu={(event) => event.preventDefault()}>
    {items.map((item) => "separator" in item ? <div key={item.key} className="menu-separator" role="separator" />
      : "heading" in item ? <div key={item.key} className="menu-heading" title={item.heading}>{item.heading}</div>
      : <button key={item.key} role="menuitem" data-action={item.key} title={item.hint} className={item.danger ? "danger" : ""} disabled={item.disabled} onClick={() => { onClose(); item.onSelect(); }}>
        <item.icon size={14} /><span>{item.label}</span>
      </button>)}
  </div>;
}
