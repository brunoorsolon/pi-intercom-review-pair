import { randomInt } from "node:crypto";

export interface LiveSession {
  id: string;
  name?: string;
  runtimeFallbackAlias?: boolean;
  cwd: string;
  model: string;
  status?: string;
}

export interface PairTarget {
  id: string;
  name: string;
}

export interface PresenceMessage {
  version: 2;
  type: "presence";
  nonce: string;
}

export interface DiscoverMessage {
  version: 2;
  type: "discover";
  requestId: string;
}

export interface AssignmentMessage {
  version: 2;
  type: "assign";
  assignmentId: string;
  coordinatorId: string;
  project: string;
  issue: string;
  developerId: string;
  reviewerId: string;
  pullRequest?: string;
}

// A declared pull request marks an in-progress review: both roles read the
// existing comments and open findings instead of starting the issue over.
export interface ReviewContext {
  pullRequest?: string;
}

export interface AcknowledgementMessage {
  version: 2;
  type: "ack";
  assignmentId: string;
  ok: boolean;
  name?: string;
  detail?: string;
}

export type PairMessage = PresenceMessage | DiscoverMessage | AssignmentMessage | AcknowledgementMessage;

export function normalizeIssueNumber(input: string): string {
  const match = input.trim().match(/^#?([0-9]+)$/);
  if (!match) throw new Error("Issue number must contain only digits, optionally prefixed with #.");
  const issue = BigInt(match[1]!);
  if (issue < 1n) throw new Error("Issue number must be greater than zero.");
  return issue.toString();
}

export const FALLBACK_PROJECT_NAMES = [
  "amber", "apple", "atlas", "badger", "bamboo", "beacon", "birch", "blue", "brook", "cedar",
  "cherry", "cloud", "coral", "crane", "dawn", "delta", "ember", "falcon", "fern", "field",
  "finch", "forest", "fox", "frost", "garden", "grove", "harbor", "hazel", "hill", "iris",
  "island", "jade", "lake", "maple", "meadow", "moon", "oak", "ocean", "olive", "otter",
  "pine", "river", "robin", "sage", "sky", "stone", "sun", "swift", "willow", "wind",
] as const;

export function randomProjectName(): string {
  return FALLBACK_PROJECT_NAMES[randomInt(FALLBACK_PROJECT_NAMES.length)]!;
}

export function projectNameFromRemote(remote: string): string | undefined {
  try {
    const value = remote.trim();
    const path = value.includes("://") ? new URL(value).pathname : value;
    const name = decodeURIComponent(path.replace(/[\\/]+$/, "").split(/[\\/:]/).pop() ?? "").replace(/\.git$/, "");
    return name && name !== "." && name !== ".." && !/[\s\\/:?#\u0000-\u001f\u007f]/.test(name) ? name : undefined;
  } catch {
    return undefined;
  }
}

export function targetNames(project: string, issue: string): { developer: string; reviewer: string } {
  const name = project.trim();
  if (!name) throw new Error("Project name is required.");
  return { developer: `${name}-${issue}`, reviewer: `${name}-${issue}-review` };
}

export function assignmentId(
  project: string,
  issue: string,
  developerId: string,
  reviewerId: string,
  pullRequest?: string,
): string {
  return JSON.stringify([2, project, issue, developerId, reviewerId, pullRequest ?? null]);
}

export function candidateSessions(
  sessions: LiveSession[],
  capableSessionIds: ReadonlySet<string>,
  currentSessionId: string,
): LiveSession[] {
  return sessions
    .filter((session) => session.id !== currentSessionId && capableSessionIds.has(session.id))
    .sort((left, right) => (left.name ?? left.id).localeCompare(right.name ?? right.id));
}

export function findNameConflict(sessions: LiveSession[], name: string, allowedSessionId: string): LiveSession | undefined {
  const expected = name.toLowerCase();
  return sessions.find((session) => session.id !== allowedSessionId && session.name?.toLowerCase() === expected);
}

// The picker spends these rows on its title, spacers, footer, and scroll counter.
const PICKER_CHROME_ROWS = 6;

export function candidateLabel(session: LiveSession): string {
  return session.name || `Unnamed ${session.id.slice(0, 8)}`;
}

export function candidateDescription(session: LiveSession): string {
  const segments = session.cwd.split("/").filter(Boolean);
  const cwd = segments.length > 2 ? `…/${segments.slice(-2).join("/")}` : session.cwd;
  return [cwd, session.model, session.status, `id ${session.id.slice(0, 8)}`].filter(Boolean).join(" · ");
}

export function visibleCandidateRows(terminalRows: number, candidates: number): number {
  return Math.max(1, Math.min(candidates, terminalRows - PICKER_CHROME_ROWS));
}

export function formatCandidate(session: LiveSession): string {
  const name = session.name || "Unnamed session";
  const status = session.status ? ` · ${session.status}` : "";
  return `${name} — ${session.cwd} · ${session.model}${status} [${session.id}]`;
}

export type PairRole = "developer" | "reviewer";

// Integration hook: routing layers can match these non-typable markers to drive
// repository-specific process, for example loading a work-issue or review skill.
export function processMarker(role: PairRole): string {
  return `⟦pi-intercom-review-pair:${role}⟧`;
}

function continuationBrief(role: PairRole, pullRequest: string): string {
  const where = `pull request ${pullRequest}`;
  return role === "developer"
    ? `This is a continuation of an existing pair review on ${where}. Do not restart the issue from scratch: read the current branch, the existing review comments, and every open finding first, then answer each previous finding in your next candidate.`
    : `This is a continuation of an existing pair review on ${where}. Do not re-review the issue from scratch: read the existing review comments first, then judge the new candidate against the open findings and the delta.`;
}

export function developerPrompt(
  issue: string,
  reviewer: PairTarget,
  context: ReviewContext = {},
): string {
  return [
    `You are the developer for issue #${issue}.`,
    `Your reviewer is ${reviewer.name} (exact intercom session ID ${reviewer.id}).`,
    "Follow the repository workflow, including any skill selected by the role marker, before the generic pairing instructions below. That workflow governs review timing and prerequisites; omitting --pr does not waive them.",
    ...(context.pullRequest ? [continuationBrief("developer", context.pullRequest)] : []),
    "Work only on the issue scope. Trace affected callers, implement the root fix, and run the relevant checks.",
    "Request independent review only after the candidate is committed and checked and the repository's review prerequisites are satisfied. If the workflow requires a draft/WIP pull request and published evidence first, open it and publish that evidence before notifying the paired reviewer; private author preflight is not this independent review. When the work has a pull request, post the candidate details there first (full SHA, base SHA, checks with commands and results, workspace artifact paths and digests, and your response to each previous finding), then send only the SHA and that comment's URL: " +
      `intercom({ action: "send", to: ${JSON.stringify(reviewer.id)}, message: "Review candidate <full SHA>: <comment URL>" }).`,
    "Only when the repository workflow permits review without a pull request, the send carries the details itself: " +
      `intercom({ action: "send", to: ${JSON.stringify(reviewer.id)}, message: "Review candidate <full SHA>. Base: <base SHA>. Checks: <commands/results>. Workspace artifacts: <paths/digests>." }).`,
    "With a pull request, intercom carries only pointers and the pull request is the published record: when the reviewer's message links a comment with findings, read the findings there.",
    processMarker("developer"),
    "If the sessions use separate worktrees, provide a pushed revision, forge diff, or shared workspace path that lets the reviewer inspect the exact candidate rather than their local branch.",
    "Send the review request from this session, never from a subagent, using fire-and-forget `send` (not blocking `ask`), then end your turn. Do not expect an intercom message on a passing review: the reviewer handles post-PASS workflow steps (including landing, when defined) and reports passing or human-only outcomes directly to the human.",
    "If the reviewer sends findings or requests developer action, verify each finding, fix valid findings, rerun affected checks, and send the next candidate for review.",
  ].join("\n\n");
}

export function reviewerPrompt(
  issue: string,
  developer: PairTarget,
  context: ReviewContext = {},
): string {
  return [
    `You are the independent reviewer for issue #${issue}.`,
    `The developer is ${developer.name} (exact intercom session ID ${developer.id}).`,
    "Follow the repository workflow, including any skill selected by the role marker, before the generic pairing instructions below. That workflow governs prerequisites, review execution, and post-PASS steps such as approval, completion, and landing. Before starting independent review, verify its prerequisites. If a required draft/WIP pull request or published evidence is missing, tell the developer what is needed and wait; omitting --pr does not waive those prerequisites.",
    ...(context.pullRequest ? [continuationBrief("reviewer", context.pullRequest)] : []),
    "Wait for the developer's review request, then inspect the exact candidate revision or shared workspace artifact it identifies. Do not assume your local worktree contains the candidate.",
    "Review the full diff and affected callers for correctness, regressions, security, missing validation, and unrequested scope. Do not edit the implementation; follow the repository workflow for any target synchronization or pull-request landing.",
    "Write findings ordered by severity with exact file and line evidence. When the candidate has a pull request, post them on the pull request the review request links through this repository's standard review process (when the request omits one, locate it the usual way). When developer action is required (findings, missing prerequisites, or questions for the developer), send only the verdict and that comment's URL, for example `REJECT: <comment URL>` (or the findings themselves only when the repository workflow permits review without a pull request), with " +
      `intercom({ action: "send", to: ${JSON.stringify(developer.id)}, message: "..." }).`,
    processMarker("reviewer"),
    "After repairs, review the new candidate again. When nothing remains or only a human decision is needed, complete any repository-workflow post-PASS steps (such as landing) and report the outcome directly to the human in this session without messaging or waking the developer. Only if the developer unexpectedly left an open `ask` pending, close it with a single short `intercom({ action: \"reply\", message: \"...\" })` noting no developer action is needed.",
  ].join("\n\n");
}

function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function text(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export function parsePairMessage(value: unknown): PairMessage | undefined {
  const record = object(value);
  if (!record || record.version !== 2) return undefined;
  const type = record.type;

  if (type === "presence") {
    const nonce = text(record, "nonce");
    return nonce ? { version: 2, type, nonce } : undefined;
  }

  if (type === "discover") {
    const requestId = text(record, "requestId");
    return requestId ? { version: 2, type, requestId } : undefined;
  }

  if (type === "assign") {
    const assignmentIdValue = text(record, "assignmentId");
    const coordinatorId = text(record, "coordinatorId");
    const project = text(record, "project");
    const issue = text(record, "issue");
    const developerId = text(record, "developerId");
    const reviewerId = text(record, "reviewerId");
    const pullRequest = text(record, "pullRequest");
    if (!assignmentIdValue || !coordinatorId || !project || !issue || !developerId || !reviewerId) return undefined;
    try {
      if (normalizeIssueNumber(issue) !== issue) return undefined;
    } catch {
      return undefined;
    }
    return {
      version: 2,
      type,
      assignmentId: assignmentIdValue,
      coordinatorId,
      project,
      issue,
      developerId,
      reviewerId,
      ...(pullRequest ? { pullRequest } : {}),
    };
  }

  if (type === "ack") {
    const assignmentIdValue = text(record, "assignmentId");
    if (!assignmentIdValue || typeof record.ok !== "boolean") return undefined;
    const name = text(record, "name");
    const detail = text(record, "detail");
    return {
      version: 2,
      type,
      assignmentId: assignmentIdValue,
      ok: record.ok,
      ...(name ? { name } : {}),
      ...(detail ? { detail } : {}),
    };
  }

  return undefined;
}
