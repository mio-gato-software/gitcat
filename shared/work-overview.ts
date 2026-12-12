import type { Branch, Locale, PendingOperationKind, RepoSnapshot } from "./types.js";

/**
 * Where a person's work stands, in the four places it can be: edited on this computer, saved here as
 * commits, integrated into the branch everything lands in, and published to a remote. Every answer is
 * read off the snapshot Git produced; nothing is inferred from branch names or labels, and a remote
 * that has not been checked is said to be unknown rather than assumed to match.
 */

/** A remote check older than this is shown as old news: the numbers may have moved since. */
export const remoteFreshnessMs = 30 * 60_000;

export type NextActionId =
  | "finish_pending" | "return_to_branch" | "save_changes" | "first_save" | "add_first_files"
  | "combine_diverged" | "get_latest" | "connect_remote" | "publish_branch" | "publish_saved"
  | "integrate" | "open_target" | "prepare_target" | "publish_target" | "check_remote" | "all_set";

export type PublishState = "not_applicable" | "no_remote" | "no_upstream" | "in_sync" | "ahead" | "behind" | "diverged";

export type IntegrationState = "not_applicable" | "no_target" | "on_target" | "integrated" | "not_integrated";

export type WorkOverview = {
  /** The branch checked out, or undefined when Git is on a commit rather than a branch. */
  branch?: string;
  detached: boolean;
  pending?: PendingOperationKind;
  conflicts: number;
  /** Uncommitted files, staged or not. None of them are in any commit yet. */
  edited: { count: number; untracked: number };
  /** Whether this branch has any commit at all. An unborn branch has a name and nothing else. */
  saved: { hasCommits: boolean };
  integration: {
    state: IntegrationState;
    target?: string;
    /** Commits of this branch the target lacks, when Git counted them. */
    notIntegrated?: number;
    /**
     * When the work is in the target: how many of the target's commits are not published yet. A
     * merge done on this computer is not on the remote until the target itself is pushed.
     */
    targetUnpublished?: number;
    /** The target has a place it publishes to, so `targetUnpublished` means something. */
    targetTracked?: boolean;
  };
  published: {
    state: PublishState;
    /** Where a publish would go: the upstream's remote, or the one a first publish would use. */
    remote?: string;
    upstream?: string;
    ahead: number;
    behind: number;
  };
  /** When the remote was last read. Ahead and behind are only as current as this. */
  freshness: { state: "no_remote" | "unknown" | "checked" | "stale"; checkedAt?: string };
  next: {
    action: NextActionId;
    /** The Git command this corresponds to, offered as secondary help and never required. */
    git: string;
    remote?: string;
    upstream?: string;
    target?: string;
  };
};

export type WorkOverviewContext = {
  /** When this project's remote was last fetched in this session, if it was. */
  fetchedAt?: string;
  now?: number;
};

function remoteOf(upstream: string, remotes: string[]) {
  // The longest match wins, so a remote named "team/eu" is not mistaken for "team".
  return [...remotes].sort((a, b) => b.length - a.length).find((remote) => upstream.startsWith(`${remote}/`));
}

/** The remote a first publish would use: the only one, or origin among several. Otherwise a choice. */
function publishRemote(remotes: string[]) {
  if (remotes.length === 1) return remotes[0];
  return remotes.includes("origin") ? "origin" : undefined;
}

function publishState(branch: Branch | undefined, snapshot: RepoSnapshot, detached: boolean): WorkOverview["published"] {
  if (detached || !snapshot.head) {
    return snapshot.remotes.length
      ? { state: "not_applicable", remote: publishRemote(snapshot.remotes), ahead: 0, behind: 0 }
      : { state: "no_remote", ahead: 0, behind: 0 };
  }
  if (!snapshot.remotes.length) return { state: "no_remote", ahead: 0, behind: 0 };
  if (!branch?.upstream) return { state: "no_upstream", remote: publishRemote(snapshot.remotes), ahead: 0, behind: 0 };
  const { ahead, behind, upstream } = branch;
  const state: PublishState = ahead && behind ? "diverged" : ahead ? "ahead" : behind ? "behind" : "in_sync";
  return { state, remote: remoteOf(upstream, snapshot.remotes), upstream, ahead, behind };
}

function integrationState(branch: Branch | undefined, snapshot: RepoSnapshot, detached: boolean): WorkOverview["integration"] {
  const target = snapshot.defaultBranch;
  if (detached || !snapshot.head) return { state: "not_applicable", target };
  if (!target) return { state: "no_target" };
  if (snapshot.currentBranch === target) return { state: "on_target", target };
  const counted = snapshot.integration?.target === target ? snapshot.integration.notIntegrated : undefined;
  // Git's own ancestry answer decides; a count of zero from rev-list says the same thing.
  if (branch?.mergedInto.includes(target) || counted === 0) {
    const targetBranch = snapshot.branches.find((item) => item.name === target && item.presence !== "remote");
    return {
      state: "integrated", target,
      targetTracked: Boolean(targetBranch?.upstream),
      targetUnpublished: targetBranch?.upstream ? targetBranch.ahead : undefined
    };
  }
  return { state: "not_integrated", target, ...(counted !== undefined ? { notIntegrated: counted } : {}) };
}

function freshness(snapshot: RepoSnapshot, context: WorkOverviewContext): WorkOverview["freshness"] {
  if (!snapshot.remotes.length) return { state: "no_remote" };
  if (!context.fetchedAt) return { state: "unknown" };
  const at = Date.parse(context.fetchedAt);
  if (Number.isNaN(at)) return { state: "unknown" };
  const now = context.now ?? Date.now();
  return { state: now - at > remoteFreshnessMs ? "stale" : "checked", checkedAt: context.fetchedAt };
}

const pendingCommand: Record<PendingOperationKind, string> = {
  merge: "git merge --continue",
  rebase: "git rebase --continue",
  cherry_pick: "git cherry-pick --continue",
  revert: "git revert --continue"
};

export function workOverview(snapshot: RepoSnapshot, context: WorkOverviewContext = {}): WorkOverview {
  const detached = snapshot.currentBranch === "HEAD";
  const branch = detached ? undefined : snapshot.branches.find((item) => item.isCurrent);
  const edited = { count: snapshot.changes.length, untracked: snapshot.changes.filter((change) => change.code.includes("?")).length };
  const saved = { hasCommits: Boolean(snapshot.head) };
  const published = publishState(branch, snapshot, detached);
  const integration = integrationState(branch, snapshot, detached);
  const fresh = freshness(snapshot, context);
  const overview = {
    branch: detached ? undefined : snapshot.currentBranch,
    detached,
    pending: snapshot.pending?.kind,
    conflicts: snapshot.conflicts.length,
    edited,
    saved,
    integration,
    published,
    freshness: fresh
  };
  return { ...overview, next: nextAction(overview, snapshot) };
}

/** Integration checks out the destination in this folder. A remote-only or occupied branch cannot be used. */
export function availableIntegrationTarget(snapshot: RepoSnapshot) {
  if (snapshot.pending || snapshot.conflicts.length || snapshot.currentBranch === "HEAD") return undefined;
  const target = snapshot.defaultBranch;
  if (!target || target === snapshot.currentBranch) return undefined;
  const branch = snapshot.branches.find(item => item.name === target);
  return branch && branch.presence !== "remote" && !branch.checkedOutIn ? target : undefined;
}

/**
 * One next step, the first that applies in order of what could otherwise cost work: a half-finished
 * operation, then a checkout that is not on a branch, then unsaved edits, then the remote. Each one
 * maps to a flow that already exists and still goes through its own review before Git runs.
 */
function nextAction(overview: Omit<WorkOverview, "next">, snapshot: RepoSnapshot): WorkOverview["next"] {
  const { published, integration, edited, saved } = overview;
  const name = overview.branch ?? "";
  if (overview.pending) return { action: "finish_pending", git: pendingCommand[overview.pending] };
  if (overview.conflicts) return { action: "finish_pending", git: "git status" };
  if (overview.detached) return { action: "return_to_branch", git: "git switch -c <branch>" };
  if (edited.count) return saved.hasCommits
    ? { action: "save_changes", git: "git add + git commit" }
    : { action: "first_save", git: "git add + git commit" };
  if (!saved.hasCommits) return { action: "add_first_files", git: "git add" };
  if (published.state === "diverged") return { action: "combine_diverged", git: `git merge ${published.upstream} · git rebase ${published.upstream}`, upstream: published.upstream };
  if (published.state === "behind") return { action: "get_latest", git: "git pull --ff-only", upstream: published.upstream };
  if (published.state === "no_upstream") return { action: "publish_branch", git: `git push --set-upstream ${published.remote ?? "<remote>"} ${name}`, remote: published.remote };
  if (published.state === "ahead") return { action: "publish_saved", git: "git push", remote: published.remote, upstream: published.upstream };
  const destination = snapshot.branches.find(item => item.name === integration.target);
  if (destination && (integration.state === "not_integrated" || integration.targetUnpublished)) {
    if (destination.checkedOutIn) return { action: "open_target", target: destination.name, git: "git worktree list" };
    if (destination.presence === "remote" && destination.remoteRef) {
      return { action: "prepare_target", target: destination.name, git: "git branch -r" };
    }
  }
  if (integration.state === "not_integrated" && integration.target && availableIntegrationTarget(snapshot) === integration.target) {
    return { action: "integrate", git: `git switch ${integration.target} && git merge ${name}`, target: integration.target };
  }
  // Integrating needs no remote, so a repository kept only on this computer still gets that step first.
  if (published.state === "no_remote") return { action: "connect_remote", git: "git remote add origin <url>" };
  if (integration.state === "integrated" && integration.targetUnpublished && availableIntegrationTarget(snapshot)) {
    return { action: "publish_target", git: `git switch ${integration.target} && git push`, target: integration.target };
  }
  if (overview.freshness.state === "unknown" || overview.freshness.state === "stale") return { action: "check_remote", git: "git fetch" };
  return { action: "all_set", git: "git status" };
}

/** Use the same priorities as the toolbar, even when the assistant is offline. */
export function describeNextStep(snapshot: RepoSnapshot, locale: Locale, context: WorkOverviewContext = {}): string {
  const { next, branch, conflicts } = workOverview(snapshot, context);
  const say = (es: string, en: string) => locale === "es" ? es : en;
  switch (next.action) {
    case "finish_pending": return conflicts
      ? say("Hay archivos en conflicto. Abre la guía de conflictos y elige qué cambios conservar.", "Files conflict. Open the conflict guide and choose which changes to keep.")
      : say("Quedó una operación pendiente. Revisa los cambios antes de continuarla o cancelarla.", "An operation is unfinished. Review the changes before continuing or cancelling it.");
    case "return_to_branch": return say("Estás viendo un commit suelto. Crea una rama aquí para conservar tu trabajo.", "You’re viewing a detached commit. Create a branch here to keep your work.");
    case "save_changes":
    case "first_save": return say(`Tienes cambios sin guardar en ${branch}. Marca los archivos que quieras guardar y escribe una descripción. Guardar no publica nada.`,
      `You have unsaved changes on ${branch}. Select the files you want to save and write a description. Saving won’t publish anything.`);
    case "add_first_files": return say("Añade archivos a la carpeta del proyecto para guardar tu primera versión.", "Add files to the project folder to save your first version.");
    case "combine_diverged": return say(`Tu rama y ${next.upstream} tienen cambios distintos. Revisa cómo combinarlos antes de publicar.`, `Your branch and ${next.upstream} have different changes. Review how to combine them before publishing.`);
    case "get_latest": return say(`Hay cambios por traer de ${next.upstream}. Actualiza ${branch} para recibirlos.`, `There are changes from ${next.upstream}. Update ${branch} to receive them.`);
    case "publish_branch": return say(`Si quieres compartir ${branch}, elige dónde publicarla. Aún no tiene un destino asociado.`, `To share ${branch}, choose where to publish it. It has no tracking branch yet.`);
    case "publish_saved": return say(`Tienes versiones guardadas en ${branch} que no aparecen en la última consulta de ${next.upstream}. Puedes revisar qué publicar.`, `You have saves on ${branch} missing from the last check of ${next.upstream}. You can review what to publish.`);
    case "open_target": return say(`${next.target} está abierta en otra carpeta. Ábrela para continuar allí.`, `${next.target} is open in another folder. Open it to continue there.`);
    case "prepare_target": return say(`${next.target} solo está en el remoto. Revisa cómo traerla a este equipo antes de integrar.`, `${next.target} exists only on the remote. Review how to bring it to this computer before integrating.`);
    case "integrate": return say(`Si terminaste en ${branch}, revisa qué cambios integrar en ${next.target}.`, `If you’re done on ${branch}, review which changes to integrate into ${next.target}.`);
    case "connect_remote": return say("Todo está guardado en este equipo. Si quieres compartirlo, conecta un repositorio remoto.", "Everything is saved on this computer. Connect a remote repository if you want to share it.");
    case "publish_target": return say(`Cambia a ${next.target} para revisar lo que queda por publicar.`, `Switch to ${next.target} to review what remains to publish.`);
    case "check_remote": return say("Todo está guardado aquí. Comprueba el remoto para ver si hay novedades.", "Everything is saved here. Check the remote for updates.");
    case "all_set": return say("Todo está al día según la última consulta.", "Everything was up to date at the last check.");
  }
}
