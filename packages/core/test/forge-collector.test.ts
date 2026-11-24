import { describe, expect, test } from "bun:test"
import {
  resolveGitHubToken,
  resolveGitLabToken,
  formatForgeReport,
  type ForgeTriageReport,
  type FileCollision,
} from "../src/tool/forge-collector"

describe("Remote Forge Collector & Collision Engine", () => {
  describe("Token resolution", () => {
    test("reads tokens from environment variables if set", async () => {
      const origGithub = process.env.OSS_TRIAGE_GITHUB_TOKEN
      process.env.OSS_TRIAGE_GITHUB_TOKEN = "test-gh-token"
      const res = await resolveGitHubToken()
      expect(res.token).toBe("test-gh-token")
      expect(res.source).toBe("env")
      if (origGithub !== undefined) {
        process.env.OSS_TRIAGE_GITHUB_TOKEN = origGithub
      } else {
        delete process.env.OSS_TRIAGE_GITHUB_TOKEN
      }
    })

    test("reads GitLab token from environment variables if set", async () => {
      const origGitlab = process.env.OSS_TRIAGE_GITLAB_TOKEN
      process.env.OSS_TRIAGE_GITLAB_TOKEN = "test-gl-token"
      const res = await resolveGitLabToken("code.videolan.org")
      expect(res.token).toBe("test-gl-token")
      expect(res.source).toBe("env")
      if (origGitlab !== undefined) {
        process.env.OSS_TRIAGE_GITLAB_TOKEN = origGitlab
      } else {
        delete process.env.OSS_TRIAGE_GITLAB_TOKEN
      }
    })
  })

  describe("formatForgeReport", () => {
    test("formats target issue with assignees, labels, and dibs comments", () => {
      const report: ForgeTriageReport = {
        forge: "github",
        host: "github.com",
        owner: "test-owner",
        repo: "test-repo",
        targetIssue: {
          id: 101,
          number: 142,
          title: "Fix auth crash on startup",
          state: "open",
          labels: ["bug", "help wanted"],
          assignees: ["octocat"],
          author: "contributor1",
          createdAt: "2026-11-20T10:00:00Z",
          updatedAt: "2026-11-21T10:00:00Z",
          url: "https://github.com/test-owner/test-repo/issues/142",
          body: "The application crashes when auth token is missing.",
        },
        targetComments: [
          {
            id: 1,
            author: "dev2",
            body: "I'm working on this! Opening a draft PR shortly.",
            createdAt: "2026-11-22T08:00:00Z",
            updatedAt: "2026-11-22T08:00:00Z",
          },
        ],
        recentIssues: [],
        recentPRs: [],
        collisions: [],
      }

      const formatted = formatForgeReport(report)
      expect(formatted).toContain("Fix auth crash on startup")
      expect(formatted).toContain("#142")
      expect(formatted).toContain("@octocat")
      expect(formatted).toContain("dev2")
      expect(formatted).toContain("I'm working on this!")
      expect(formatted).toContain("Zero collisions detected")
    })

    test("formats file collision warnings prominently", () => {
      const collision: FileCollision = {
        prNumber: 99,
        title: "Overhaul authentication logic",
        author: "alice",
        url: "https://github.com/test-owner/test-repo/pull/99",
        overlappingFiles: ["src/auth.ts", "src/token.ts"],
      }

      const report: ForgeTriageReport = {
        forge: "github",
        host: "github.com",
        owner: "test-owner",
        repo: "test-repo",
        targetComments: [],
        recentIssues: [],
        recentPRs: [],
        collisions: [collision],
      }

      const formatted = formatForgeReport(report)
      expect(formatted).toContain("File-Path Collisions Detected (1 overlapping PR/MRs)")
      expect(formatted).toContain("#99")
      expect(formatted).toContain("src/auth.ts")
      expect(formatted).toContain("alice")
    })
  })
})
