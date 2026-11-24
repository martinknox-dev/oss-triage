export * as LocalGit from "./local-git.js"

import { execFile } from "node:child_process"
import { promisify } from "node:util"
import fs from "node:fs"
import path from "node:path"

const execFileAsync = promisify(execFile)

export interface ParsedRemote {
  readonly url: string
  readonly name: "upstream" | "origin" | string
  readonly host: string
  readonly owner: string
  readonly repo: string
  readonly forgeType: "github" | "gitlab"
}

export function parseRemoteUrl(url: string, name = "origin"): ParsedRemote | undefined {
  const trimmed = url.trim()
  if (!trimmed) return undefined

  let host = ""
  let fullPath = ""

  // SSH style: git@host:owner/repo.git or ssh://git@host/owner/repo.git
  if (trimmed.startsWith("git@") || trimmed.startsWith("ssh://")) {
    const withoutSsh = trimmed.replace(/^ssh:\/\//, "")
    const atIndex = withoutSsh.indexOf("@")
    const afterAt = atIndex !== -1 ? withoutSsh.slice(atIndex + 1) : withoutSsh
    const colonIndex = afterAt.indexOf(":")
    const slashIndex = afterAt.indexOf("/")
    if (colonIndex !== -1) {
      host = afterAt.slice(0, colonIndex)
      fullPath = afterAt.slice(colonIndex + 1)
    } else if (slashIndex !== -1) {
      host = afterAt.slice(0, slashIndex)
      fullPath = afterAt.slice(slashIndex + 1)
    }
  } else if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    try {
      const parsed = new URL(trimmed)
      host = parsed.hostname
      fullPath = parsed.pathname.replace(/^\/+/, "")
    } catch {
      return undefined
    }
  }

  if (!host || !fullPath) return undefined

  fullPath = fullPath.replace(/\.git\/?$/, "").replace(/\/+$/, "")
  const segments = fullPath.split("/").filter(Boolean)
  if (segments.length < 2) return undefined

  const owner = segments.slice(0, -1).join("/")
  const repo = segments[segments.length - 1]

  const lowerHost = host.toLowerCase()
  const forgeType: "github" | "gitlab" =
    lowerHost.includes("gitlab") || lowerHost === "code.videolan.org" ? "gitlab" : "github"

  return {
    url: trimmed,
    name,
    host,
    owner,
    repo,
    forgeType,
  }
}

export function extractIssueId(branch: string): number | undefined {
  if (!branch) return undefined

  // 1. Patterns with prefix: fix/issue-142, bug/27337, mr/42, pr/99, feat/issue_142, #142
  const prefixMatch = branch.match(/(?:issue|bug|mr|pr)[-_/](\d+)/i)
  if (prefixMatch) return parseInt(prefixMatch[1], 10)

  const hashMatch = branch.match(/#(\d+)/)
  if (hashMatch) return parseInt(hashMatch[1], 10)

  // 2. Pattern: feat/142-auth, 142-fix, fix/142
  const segmentMatch = branch.match(/(?:^|[/-])(\d+)(?:[/-]|$)/)
  if (segmentMatch) return parseInt(segmentMatch[1], 10)

  return undefined
}

export interface LocalRepoSnapshot {
  readonly remote?: ParsedRemote
  readonly branch: string
  readonly issueId?: number
  readonly status: string
  readonly changedFiles: readonly string[]
  readonly diff: string
  readonly recentCommits: string
  readonly conventions: {
    readonly contributing?: string
    readonly readmeSnippet?: string
    readonly detectedConfigs: readonly string[]
  }
}

async function runGit(args: string[], cwd?: string): Promise<string> {
  try {
    const { stdout } = await execFileAsync("git", args, {
      cwd: cwd || process.cwd(),
      maxBuffer: 10 * 1024 * 1024,
      encoding: "utf8",
    })
    return stdout.trim()
  } catch {
    return ""
  }
}

export async function collectLocalRepo(cwd?: string): Promise<LocalRepoSnapshot> {
  const dir = cwd || process.cwd()

  // 1. Upstream first, then origin
  let remoteUrl = await runGit(["remote", "get-url", "upstream"], dir)
  let remoteName = "upstream"
  if (!remoteUrl) {
    remoteUrl = await runGit(["remote", "get-url", "origin"], dir)
    remoteName = "origin"
  }
  const remote = remoteUrl ? parseRemoteUrl(remoteUrl, remoteName) : undefined

  // 2. Branch & issue ID
  const branch = (await runGit(["rev-parse", "--abbrev-ref", "HEAD"], dir)) || "HEAD"
  const issueId = extractIssueId(branch)

  // 3. Status, changed files, diff, log
  const status = await runGit(["status", "--short"], dir)
  const stagedFiles = (await runGit(["diff", "--name-only", "--cached"], dir)).split("\n").filter(Boolean)
  const unstagedFiles = (await runGit(["diff", "--name-only"], dir)).split("\n").filter(Boolean)
  const changedFiles = Array.from(new Set([...stagedFiles, ...unstagedFiles]))

  // Truncated git diff with full name-only header first (max 4000 chars)
  let diffRaw = await runGit(["diff", "HEAD"], dir)
  if (!diffRaw) {
    diffRaw = await runGit(["diff"], dir)
  }
  let diff = ""
  if (changedFiles.length > 0) {
    diff = `Files modified:\n${changedFiles.map((f) => `- ${f}`).join("\n")}\n\n${diffRaw}`
  } else {
    diff = diffRaw || "(No local diff)"
  }
  if (diff.length > 4000) {
    diff = diff.slice(0, 4000) + "\n... [diff truncated to 4,000 characters]"
  }

  // git log -n 5 --oneline -- <changed_files>
  let recentCommits = ""
  if (changedFiles.length > 0) {
    recentCommits = await runGit(["log", "-n", "5", "--oneline", "--", ...changedFiles.slice(0, 10)], dir)
  }
  if (!recentCommits) {
    recentCommits = await runGit(["log", "-n", "5", "--oneline"], dir)
  }

  // 4. Repo conventions & configs
  const candidateConfigs = [
    "package.json",
    "pyproject.toml",
    "Cargo.toml",
    "CMakeLists.txt",
    "meson.build",
    ".clang-format",
    ".eslintrc.json",
    ".eslintrc.js",
    ".eslintrc.yml",
    "eslint.config.js",
    "eslint.config.mjs",
    "ruff.toml",
    ".ruff.toml",
    "tsconfig.json",
    "Makefile",
  ]
  const detectedConfigs: string[] = []
  for (const cfg of candidateConfigs) {
    if (fs.existsSync(path.join(dir, cfg))) {
      detectedConfigs.push(cfg)
    }
  }

  let contributing: string | undefined
  const contribCandidates = [
    path.join(dir, "CONTRIBUTING.md"),
    path.join(dir, ".github", "CONTRIBUTING.md"),
    path.join(dir, "contributing.md"),
  ]
  for (const cPath of contribCandidates) {
    if (fs.existsSync(cPath)) {
      try {
        const content = fs.readFileSync(cPath, "utf8").trim()
        contributing = content.length > 3000 ? content.slice(0, 3000) + "\n... [truncated]" : content
        break
      } catch {}
    }
  }

  let readmeSnippet: string | undefined
  const readmePath = path.join(dir, "README.md")
  if (fs.existsSync(readmePath)) {
    try {
      const content = fs.readFileSync(readmePath, "utf8").trim()
      readmeSnippet = content.length > 1500 ? content.slice(0, 1500) + "\n... [truncated]" : content
    } catch {}
  }

  return {
    remote,
    branch,
    issueId,
    status,
    changedFiles,
    diff,
    recentCommits,
    conventions: {
      contributing,
      readmeSnippet,
      detectedConfigs,
    },
  }
}

export function formatSnapshot(snapshot: LocalRepoSnapshot): string {
  const parts: string[] = ["## Local Repository Pre-Flight Snapshot"]

  if (snapshot.remote) {
    parts.push(
      `- **Target Forge**: ${snapshot.remote.forgeType.toUpperCase()} (${snapshot.remote.owner}/${snapshot.remote.repo} on ${snapshot.remote.host}) via ${snapshot.remote.name} remote`,
    )
  } else {
    parts.push("- **Target Forge**: (No remote configured)")
  }

  parts.push(
    `- **Current Branch**: \`${snapshot.branch}\`${snapshot.issueId ? ` (Extracted Issue/MR: #${snapshot.issueId})` : ""}`,
  )
  parts.push(
    `- **Local Status**: ${snapshot.changedFiles.length > 0 ? `${snapshot.changedFiles.length} file(s) modified` : "Clean working tree"}`,
  )

  if (snapshot.changedFiles.length > 0) {
    parts.push("\n### Modified Files:\n" + snapshot.changedFiles.map((f) => `- \`${f}\``).join("\n"))
  }

  if (snapshot.status) {
    parts.push("\n### Git Status Summary:\n```\n" + snapshot.status + "\n```")
  }

  if (snapshot.diff) {
    parts.push("\n### Git Diff (Truncated):\n```diff\n" + snapshot.diff + "\n```")
  }

  if (snapshot.recentCommits) {
    parts.push("\n### Recent Commit Conventions on Modified Files:\n```\n" + snapshot.recentCommits + "\n```")
  }

  parts.push(
    `\n### Project Conventions & Detected Tooling:\n- Detected Configurations: ${snapshot.conventions.detectedConfigs.join(", ") || "None"}`,
  )

  if (snapshot.conventions.contributing) {
    parts.push("\n#### CONTRIBUTING.md Guidelines:\n" + snapshot.conventions.contributing)
  }

  return parts.join("\n")
}
