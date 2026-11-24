export * as ForgeCollector from "./forge-collector.js"

import { execFile } from "node:child_process"
import { promisify } from "node:util"
import type { ParsedRemote } from "./local-git.js"

const execFileAsync = promisify(execFile)

export interface ForgeToken {
  readonly token?: string
  readonly source: "env" | "cli" | "anonymous"
}

export async function resolveGitHubToken(): Promise<ForgeToken> {
  const envToken = process.env.OSS_TRIAGE_GITHUB_TOKEN || process.env.GITHUB_TOKEN
  if (envToken) {
    return { token: envToken.trim(), source: "env" }
  }

  try {
    const { stdout } = await execFileAsync("gh", ["auth", "token"], { encoding: "utf8" })
    const token = stdout.trim()
    if (token) return { token, source: "cli" }
  } catch {}

  return { source: "anonymous" }
}

export async function resolveGitLabToken(host = "gitlab.com"): Promise<ForgeToken> {
  const envToken = process.env.OSS_TRIAGE_GITLAB_TOKEN || process.env.GITLAB_TOKEN
  if (envToken) {
    return { token: envToken.trim(), source: "env" }
  }

  try {
    const { stdout } = await execFileAsync("glab", ["config", "get", "token", "--host", host], { encoding: "utf8" })
    const token = stdout.trim()
    if (token) return { token, source: "cli" }
  } catch {}

  return { source: "anonymous" }
}

export interface ForgeIssue {
  readonly id: number | string
  readonly number: number
  readonly title: string
  readonly state: string
  readonly labels: readonly string[]
  readonly assignees: readonly string[]
  readonly author: string
  readonly createdAt: string
  readonly updatedAt: string
  readonly url: string
  readonly body?: string
}

export interface ForgeComment {
  readonly id: number | string
  readonly author: string
  readonly body: string
  readonly createdAt: string
  readonly updatedAt: string
}

export interface ForgePullRequest {
  readonly id: number | string
  readonly number: number
  readonly title: string
  readonly state: string
  readonly author: string
  readonly url: string
  readonly sourceBranch: string
  readonly targetBranch: string
  readonly updatedAt: string
}

export interface FileCollision {
  readonly prNumber: number
  readonly title: string
  readonly author: string
  readonly url: string
  readonly overlappingFiles: readonly string[]
}

export interface ForgeTriageReport {
  readonly forge: "github" | "gitlab"
  readonly host: string
  readonly owner: string
  readonly repo: string
  readonly targetIssue?: ForgeIssue
  readonly targetComments: readonly ForgeComment[]
  readonly recentIssues: readonly ForgeIssue[]
  readonly recentPRs: readonly ForgePullRequest[]
  readonly collisions: readonly FileCollision[]
}

async function fetchWithTimeout(url: string, headers: Record<string, string>, timeoutMs = 6000): Promise<any> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, { headers, signal: controller.signal })
    if (!res.ok) return undefined
    return await res.json()
  } catch {
    return undefined
  } finally {
    clearTimeout(timer)
  }
}

export async function inspectGitHub(
  owner: string,
  repo: string,
  targetId?: number,
  localChangedFiles: readonly string[] = [],
): Promise<ForgeTriageReport> {
  const { token } = await resolveGitHubToken()
  const headers: Record<string, string> = {
    Accept: "application/vnd.github.v3+json",
    "User-Agent": "oss-triage",
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`
  }

  const baseUrl = `https://api.github.com/repos/${owner}/${repo}`

  // Parallel fetches
  const targetPromise = targetId
    ? fetchWithTimeout(`${baseUrl}/issues/${targetId}`, headers)
    : Promise.resolve(undefined)
  const commentsPromise = targetId
    ? fetchWithTimeout(`${baseUrl}/issues/${targetId}/comments?per_page=15`, headers)
    : Promise.resolve(undefined)
  const recentIssuesPromise = fetchWithTimeout(`${baseUrl}/issues?state=open&per_page=20&sort=updated`, headers)
  const recentPRsPromise = fetchWithTimeout(`${baseUrl}/pulls?state=open&per_page=15&sort=updated`, headers)

  const [rawTarget, rawComments, rawIssues, rawPRs] = await Promise.all([
    targetPromise,
    commentsPromise,
    recentIssuesPromise,
    recentPRsPromise,
  ])

  let targetIssue: ForgeIssue | undefined
  if (rawTarget && typeof rawTarget === "object" && rawTarget.number) {
    targetIssue = {
      id: rawTarget.id,
      number: rawTarget.number,
      title: rawTarget.title ?? "",
      state: rawTarget.state ?? "open",
      labels: Array.isArray(rawTarget.labels) ? rawTarget.labels.map((l: any) => l.name ?? String(l)) : [],
      assignees: Array.isArray(rawTarget.assignees) ? rawTarget.assignees.map((a: any) => a.login ?? "") : [],
      author: rawTarget.user?.login ?? "anonymous",
      createdAt: rawTarget.created_at ?? "",
      updatedAt: rawTarget.updated_at ?? "",
      url: rawTarget.html_url ?? "",
      body: typeof rawTarget.body === "string" ? rawTarget.body.slice(0, 1500) : "",
    }
  }

  const targetComments: ForgeComment[] = []
  if (Array.isArray(rawComments)) {
    for (const c of rawComments.slice(0, 15)) {
      targetComments.push({
        id: c.id,
        author: c.user?.login ?? "anonymous",
        body: typeof c.body === "string" ? c.body.slice(0, 600) : "",
        createdAt: c.created_at ?? "",
        updatedAt: c.updated_at ?? "",
      })
    }
  }

  const recentIssues: ForgeIssue[] = []
  if (Array.isArray(rawIssues)) {
    // Note: GitHub issues API includes PRs unless filtered; exclude items with pull_request
    for (const it of rawIssues.filter((i: any) => !i.pull_request).slice(0, 20)) {
      recentIssues.push({
        id: it.id,
        number: it.number,
        title: it.title ?? "",
        state: it.state ?? "open",
        labels: Array.isArray(it.labels) ? it.labels.map((l: any) => l.name ?? "") : [],
        assignees: Array.isArray(it.assignees) ? it.assignees.map((a: any) => a.login ?? "") : [],
        author: it.user?.login ?? "anonymous",
        createdAt: it.created_at ?? "",
        updatedAt: it.updated_at ?? "",
        url: it.html_url ?? "",
      })
    }
  }

  const recentPRs: ForgePullRequest[] = []
  if (Array.isArray(rawPRs)) {
    for (const pr of rawPRs.slice(0, 15)) {
      recentPRs.push({
        id: pr.id,
        number: pr.number,
        title: pr.title ?? "",
        state: pr.state ?? "open",
        author: pr.user?.login ?? "anonymous",
        url: pr.html_url ?? "",
        sourceBranch: pr.head?.ref ?? "",
        targetBranch: pr.base?.ref ?? "",
        updatedAt: pr.updated_at ?? "",
      })
    }
  }

  // File collision detection on top 10 open PRs
  const collisions: FileCollision[] = []
  if (localChangedFiles.length > 0 && recentPRs.length > 0) {
    const topPRs = recentPRs.slice(0, 10)
    const fileFetchPromises = topPRs.map((pr) =>
      fetchWithTimeout(`${baseUrl}/pulls/${pr.number}/files?per_page=100`, headers).then((files) => ({
        pr,
        files: Array.isArray(files) ? files.map((f: any) => f.filename as string) : [],
      })),
    )
    const prFilesResults = await Promise.all(fileFetchPromises)
    for (const { pr, files } of prFilesResults) {
      const overlapping = localChangedFiles.filter((f) => files.includes(f))
      if (overlapping.length > 0) {
        collisions.push({
          prNumber: pr.number,
          title: pr.title,
          author: pr.author,
          url: pr.url,
          overlappingFiles: overlapping,
        })
      }
    }
  }

  return {
    forge: "github",
    host: "github.com",
    owner,
    repo,
    targetIssue,
    targetComments,
    recentIssues,
    recentPRs,
    collisions,
  }
}

export async function inspectGitLab(
  host: string,
  owner: string,
  repo: string,
  targetIid?: number,
  localChangedFiles: readonly string[] = [],
): Promise<ForgeTriageReport> {
  const { token } = await resolveGitLabToken(host)
  const headers: Record<string, string> = {
    "User-Agent": "oss-triage",
  }
  if (token) {
    headers["PRIVATE-TOKEN"] = token
  }

  const projectPath = encodeURIComponent(`${owner}/${repo}`)
  const baseUrl = `https://${host}/api/v4/projects/${projectPath}`

  const targetPromise = targetIid
    ? fetchWithTimeout(`${baseUrl}/issues/${targetIid}`, headers)
    : Promise.resolve(undefined)
  const notesPromise = targetIid
    ? fetchWithTimeout(`${baseUrl}/issues/${targetIid}/notes?per_page=15`, headers)
    : Promise.resolve(undefined)
  const recentIssuesPromise = fetchWithTimeout(`${baseUrl}/issues?state=opened&per_page=20&order_by=updated_at`, headers)
  const recentMRsPromise = fetchWithTimeout(
    `${baseUrl}/merge_requests?state=opened&per_page=15&order_by=updated_at`,
    headers,
  )

  const [rawTarget, rawNotes, rawIssues, rawMRs] = await Promise.all([
    targetPromise,
    notesPromise,
    recentIssuesPromise,
    recentMRsPromise,
  ])

  let targetIssue: ForgeIssue | undefined
  if (rawTarget && typeof rawTarget === "object" && rawTarget.iid) {
    targetIssue = {
      id: rawTarget.id,
      number: rawTarget.iid,
      title: rawTarget.title ?? "",
      state: rawTarget.state ?? "opened",
      labels: Array.isArray(rawTarget.labels) ? rawTarget.labels : [],
      assignees: Array.isArray(rawTarget.assignees) ? rawTarget.assignees.map((a: any) => a.username ?? "") : [],
      author: rawTarget.author?.username ?? "anonymous",
      createdAt: rawTarget.created_at ?? "",
      updatedAt: rawTarget.updated_at ?? "",
      url: rawTarget.web_url ?? "",
      body: typeof rawTarget.description === "string" ? rawTarget.description.slice(0, 1500) : "",
    }
  }

  const targetComments: ForgeComment[] = []
  if (Array.isArray(rawNotes)) {
    for (const n of rawNotes.slice(0, 15)) {
      targetComments.push({
        id: n.id,
        author: n.author?.username ?? "anonymous",
        body: typeof n.body === "string" ? n.body.slice(0, 600) : "",
        createdAt: n.created_at ?? "",
        updatedAt: n.updated_at ?? "",
      })
    }
  }

  const recentIssues: ForgeIssue[] = []
  if (Array.isArray(rawIssues)) {
    for (const it of rawIssues.slice(0, 20)) {
      recentIssues.push({
        id: it.id,
        number: it.iid,
        title: it.title ?? "",
        state: it.state ?? "opened",
        labels: Array.isArray(it.labels) ? it.labels : [],
        assignees: Array.isArray(it.assignees) ? it.assignees.map((a: any) => a.username ?? "") : [],
        author: it.author?.username ?? "anonymous",
        createdAt: it.created_at ?? "",
        updatedAt: it.updated_at ?? "",
        url: it.web_url ?? "",
      })
    }
  }

  const recentPRs: ForgePullRequest[] = []
  if (Array.isArray(rawMRs)) {
    for (const mr of rawMRs.slice(0, 15)) {
      recentPRs.push({
        id: mr.id,
        number: mr.iid,
        title: mr.title ?? "",
        state: mr.state ?? "opened",
        author: mr.author?.username ?? "anonymous",
        url: mr.web_url ?? "",
        sourceBranch: mr.source_branch ?? "",
        targetBranch: mr.target_branch ?? "",
        updatedAt: mr.updated_at ?? "",
      })
    }
  }

  // File collision detection on top 10 open MRs
  const collisions: FileCollision[] = []
  if (localChangedFiles.length > 0 && recentPRs.length > 0) {
    const topMRs = recentPRs.slice(0, 10)
    const changesPromises = topMRs.map((mr) =>
      fetchWithTimeout(`${baseUrl}/merge_requests/${mr.number}/changes`, headers).then((res) => {
        const changes = Array.isArray(res?.changes)
          ? res.changes.flatMap((c: any) => [c.new_path, c.old_path].filter(Boolean))
          : []
        return { mr, files: Array.from(new Set(changes)) as string[] }
      }),
    )
    const mrFilesResults = await Promise.all(changesPromises)
    for (const { mr, files } of mrFilesResults) {
      const overlapping = localChangedFiles.filter((f) => files.includes(f))
      if (overlapping.length > 0) {
        collisions.push({
          prNumber: mr.number,
          title: mr.title,
          author: mr.author,
          url: mr.url,
          overlappingFiles: overlapping,
        })
      }
    }
  }

  return {
    forge: "gitlab",
    host,
    owner,
    repo,
    targetIssue,
    targetComments,
    recentIssues,
    recentPRs,
    collisions,
  }
}

export async function inspectForge(
  remote?: ParsedRemote,
  targetId?: number,
  localChangedFiles: readonly string[] = [],
): Promise<ForgeTriageReport> {
  if (!remote) {
    return {
      forge: "github",
      host: "github.com",
      owner: "unknown",
      repo: "unknown",
      targetComments: [],
      recentIssues: [],
      recentPRs: [],
      collisions: [],
    }
  }

  if (remote.forgeType === "gitlab") {
    return inspectGitLab(remote.host, remote.owner, remote.repo, targetId, localChangedFiles)
  }
  return inspectGitHub(remote.owner, remote.repo, targetId, localChangedFiles)
}

export type TriageVerdict = "GO" | "CAUTION" | "STOP"

export interface TriageDecision {
  readonly verdict: TriageVerdict
  readonly reasons: readonly string[]
  readonly claimStatus: "ACTIVE CLAIM" | "STALE CLAIM" | "UNCLAIMED"
  readonly duplicateStatus: "NOVEL" | "DUPLICATE"
  readonly collisionStatus: "NONE" | "COLLISION"
}

export function evaluateTriage(report: ForgeTriageReport, now: Date = new Date()): TriageDecision {
  const reasons: string[] = []
  let verdict: TriageVerdict = "GO"
  let claimStatus: "ACTIVE CLAIM" | "STALE CLAIM" | "UNCLAIMED" = "UNCLAIMED"
  let collisionStatus: "NONE" | "COLLISION" = "NONE"
  const duplicateStatus: "NOVEL" | "DUPLICATE" = "NOVEL"

  // 1. File collision check (hard STOP)
  if (report.collisions.length > 0) {
    verdict = "STOP"
    collisionStatus = "COLLISION"
    reasons.push(
      `File-path collision detected with open PR/MR #${report.collisions[0].prNumber} touching: ${report.collisions[0].overlappingFiles.join(", ")}`,
    )
  }

  // 2. Target issue state check
  if (report.targetIssue) {
    const state = report.targetIssue.state.toLowerCase()
    if (state === "closed" || state === "merged" || state === "resolved") {
      verdict = "STOP"
      reasons.push(`Target issue #${report.targetIssue.number} is already ${state.toUpperCase()}`)
    }

    // Formal assignees
    if (report.targetIssue.assignees.length > 0) {
      verdict = "STOP"
      claimStatus = "ACTIVE CLAIM"
      reasons.push(
        `Target issue #${report.targetIssue.number} is assigned to @${report.targetIssue.assignees.join(", ")}`,
      )
    }
  }

  // 3. Informal claim / dibs recency check
  if (report.targetComments.length > 0) {
    const claimKeywords = [
      "working on this",
      "take this",
      "taking a look",
      "dibs",
      "pick this up",
      "draft pr",
      "assigned to me",
    ]
    for (const comment of report.targetComments) {
      const lower = comment.body.toLowerCase()
      const isClaim = claimKeywords.some((kw) => lower.includes(kw))
      if (isClaim) {
        const commentDate = new Date(comment.createdAt)
        const ageDays = (now.getTime() - commentDate.getTime()) / (1000 * 60 * 60 * 24)
        if (ageDays < 14) {
          verdict = "STOP"
          claimStatus = "ACTIVE CLAIM"
          reasons.push(
            `Active claim by @${comment.author} on ${comment.createdAt.slice(0, 10)} (${Math.round(ageDays)} days ago): "${comment.body.slice(0, 80)}"`,
          )
          break
        } else if (ageDays >= 21) {
          if (verdict !== "STOP") {
            verdict = "CAUTION"
          }
          claimStatus = "STALE CLAIM"
          reasons.push(
            `Stale claim by @${comment.author} on ${comment.createdAt.slice(0, 10)} (${Math.round(ageDays)} days ago) with no linked PR`,
          )
        }
      }
    }
  }

  if (reasons.length === 0) {
    reasons.push("Target issue is unassigned, unclaimed, and has zero file collisions with open PRs/MRs.")
  }

  return {
    verdict,
    reasons,
    claimStatus,
    duplicateStatus,
    collisionStatus,
  }
}

export function formatForgeReport(report: ForgeTriageReport, now?: Date): string {
  const decision = evaluateTriage(report, now)
  const parts: string[] = [
    `## 🚦 Pre-Flight Triage Verdict: [${decision.verdict}]`,
    `- **Verdict Rationale**: ${decision.reasons.join("; ")}`,
    `- **Claim Status**: [${decision.claimStatus}]`,
    `- **Collision Status**: [${decision.collisionStatus}]`,
    `\n## Remote Forge Pre-Flight Triage (${report.forge.toUpperCase()}: ${report.owner}/${report.repo} on ${report.host})`,
  ]

  if (report.targetIssue) {
    parts.push(
      `\n### Target Issue/MR: #${report.targetIssue.number} - "${report.targetIssue.title}"`,
      `- State: **${report.targetIssue.state.toUpperCase()}**`,
      `- Assignees: ${report.targetIssue.assignees.length > 0 ? report.targetIssue.assignees.map((a) => `@${a}`).join(", ") : "None (Unassigned)"}`,
      `- Labels: ${report.targetIssue.labels.length > 0 ? report.targetIssue.labels.join(", ") : "None"}`,
      `- Author: @${report.targetIssue.author}`,
      `- URL: ${report.targetIssue.url}`,
    )
    if (report.targetIssue.body) {
      parts.push(`- Description: ${report.targetIssue.body.slice(0, 500)}`)
    }

    if (report.targetComments.length > 0) {
      parts.push(`\n#### Recent Comments (${report.targetComments.length}):`)
      for (const comment of report.targetComments.slice(0, 10)) {
        parts.push(
          `- **@${comment.author}** (${comment.createdAt.slice(0, 10)}): ${comment.body.replace(/\n+/g, " ").slice(0, 200)}`,
        )
      }
    }
  }

  // File Collisions
  if (report.collisions.length > 0) {
    parts.push(
      `\n### ⚠️ File-Path Collisions Detected (${report.collisions.length} overlapping PR/MRs):`,
      `The local modified files conflict directly with files in existing open PRs/MRs:`,
    )
    for (const c of report.collisions) {
      parts.push(
        `- **#${c.prNumber}**: "${c.title}" by @${c.author} (${c.url})`,
        `  * Colliding files: ${c.overlappingFiles.map((f) => `\`${f}\``).join(", ")}`,
      )
    }
  } else {
    parts.push(`\n### File-Path Collisions: Zero collisions detected with top open PRs/MRs.`)
  }

  // Recent open PRs/MRs
  if (report.recentPRs.length > 0) {
    parts.push(`\n### Recent Open PRs/MRs (Max 15):`)
    for (const pr of report.recentPRs.slice(0, 15)) {
      parts.push(`- #${pr.number}: "${pr.title}" by @${pr.author} [${pr.url}]`)
    }
  }

  // Recent open issues
  if (report.recentIssues.length > 0) {
    parts.push(`\n### Recent Open Issues (Max 15):`)
    for (const issue of report.recentIssues.slice(0, 15)) {
      parts.push(
        `- #${issue.number}: "${issue.title}" (${issue.assignees.length > 0 ? `Assigned to @${issue.assignees.join(", ")}` : "Unassigned"}) [${issue.url}]`,
      )
    }
  }

  let formatted = parts.join("\n")
  if (formatted.length > 4000) {
    formatted = formatted.slice(0, 4000) + "\n... [forge report truncated to 4,000 characters]"
  }
  return formatted
}
