import { describe, expect, test } from "bun:test"
import { parseRemoteUrl, extractIssueId, collectLocalRepo, formatSnapshot } from "../src/tool/local-git"

describe("Deterministic Local Git Collector", () => {
  describe("parseRemoteUrl", () => {
    test("correctly parses GitHub HTTPS and SSH remotes", () => {
      const https = parseRemoteUrl("https://github.com/facebook/react.git", "upstream")
      expect(https).toEqual({
        url: "https://github.com/facebook/react.git",
        name: "upstream",
        host: "github.com",
        owner: "facebook",
        repo: "react",
        forgeType: "github",
      })

      const ssh = parseRemoteUrl("git@github.com:facebook/react.git", "origin")
      expect(ssh).toEqual({
        url: "git@github.com:facebook/react.git",
        name: "origin",
        host: "github.com",
        owner: "facebook",
        repo: "react",
        forgeType: "github",
      })
    })

    test("correctly parses GitLab and self-hosted GitLab remotes (code.videolan.org)", () => {
      const gitlabHttps = parseRemoteUrl("https://gitlab.com/gitlab-org/gitlab.git", "origin")
      expect(gitlabHttps?.forgeType).toBe("gitlab")
      expect(gitlabHttps?.owner).toBe("gitlab-org")
      expect(gitlabHttps?.repo).toBe("gitlab")

      const vlcHttps = parseRemoteUrl("https://code.videolan.org/videolan/vlc.git", "upstream")
      expect(vlcHttps).toEqual({
        url: "https://code.videolan.org/videolan/vlc.git",
        name: "upstream",
        host: "code.videolan.org",
        owner: "videolan",
        repo: "vlc",
        forgeType: "gitlab",
      })

      const vlcSsh = parseRemoteUrl("git@code.videolan.org:videolan/vlc.git", "origin")
      expect(vlcSsh).toEqual({
        url: "git@code.videolan.org:videolan/vlc.git",
        name: "origin",
        host: "code.videolan.org",
        owner: "videolan",
        repo: "vlc",
        forgeType: "gitlab",
      })
    })

    test("handles malformed or empty URLs gracefully", () => {
      expect(parseRemoteUrl("")).toBeUndefined()
      expect(parseRemoteUrl("not-a-url")).toBeUndefined()
    })
  })

  describe("extractIssueId", () => {
    test("extracts numeric issue ID from common branch naming conventions", () => {
      expect(extractIssueId("fix/issue-142")).toBe(142)
      expect(extractIssueId("feat/142-auth")).toBe(142)
      expect(extractIssueId("issue_142")).toBe(142)
      expect(extractIssueId("fix/#142")).toBe(142)
      expect(extractIssueId("bug/27337")).toBe(27337)
      expect(extractIssueId("mr/99")).toBe(99)
      expect(extractIssueId("pr/777")).toBe(777)
    })

    test("returns undefined when branch contains no numeric issue indicator", () => {
      expect(extractIssueId("main")).toBeUndefined()
      expect(extractIssueId("refactor/clean-architecture")).toBeUndefined()
    })
  })

  describe("collectLocalRepo live collection", () => {
    test("gathers snapshot and detects repository configs", async () => {
      const snapshot = await collectLocalRepo()
      expect(snapshot.branch).toBeTruthy()
      expect(snapshot.conventions.detectedConfigs).toContain("package.json")
      expect(snapshot.conventions.detectedConfigs).toContain("tsconfig.json")

      const formatted = formatSnapshot(snapshot)
      expect(formatted).toContain("## Local Repository Pre-Flight Snapshot")
      expect(formatted).toContain("Current Branch")
      expect(formatted).toContain("Project Conventions & Detected Tooling")
    })
  })
})
