import { describe, expect, test } from "bun:test"
import { evaluateTriage, formatForgeReport, type ForgeTriageReport } from "../src/tool/forge-collector"

describe("Triage Verdict Scenarios Contract", () => {
  const referenceNow = new Date("2026-11-24T12:00:00Z")

  test("Scenario A (GO): Clean issue, zero assignees, zero claims, zero collisions", () => {
    const report: ForgeTriageReport = {
      forge: "github",
      host: "github.com",
      owner: "facebook",
      repo: "react",
      targetIssue: {
        id: 12345,
        number: 404,
        title: "Improve error boundary types",
        state: "open",
        labels: ["good first issue"],
        assignees: [],
        author: "contributorA",
        createdAt: "2026-11-20T10:00:00Z",
        updatedAt: "2026-11-20T10:00:00Z",
        url: "https://github.com/facebook/react/issues/404",
        body: "TypeScript definitions could be more precise.",
      },
      targetComments: [
        {
          id: 1,
          author: "user1",
          body: "I can reproduce this with TypeScript 5.8.",
          createdAt: "2026-11-21T10:00:00Z",
          updatedAt: "2026-11-21T10:00:00Z",
        },
      ],
      recentIssues: [],
      recentPRs: [],
      collisions: [],
    }

    const decision = evaluateTriage(report, referenceNow)
    expect(decision.verdict).toBe("GO")
    expect(decision.claimStatus).toBe("UNCLAIMED")
    expect(decision.collisionStatus).toBe("NONE")

    const formatted = formatForgeReport(report, referenceNow)
    expect(formatted).toContain("## 🚦 Pre-Flight Triage Verdict: [GO]")
  })

  test("Scenario B1 (STOP): Active claim within 14 days", () => {
    const report: ForgeTriageReport = {
      forge: "github",
      host: "github.com",
      owner: "facebook",
      repo: "react",
      targetIssue: {
        id: 12345,
        number: 405,
        title: "Add hooks debugging support",
        state: "open",
        labels: ["help wanted"],
        assignees: [],
        author: "contributorB",
        createdAt: "2026-11-10T10:00:00Z",
        updatedAt: "2026-11-20T10:00:00Z",
        url: "https://github.com/facebook/react/issues/405",
      },
      targetComments: [
        {
          id: 2,
          author: "activeDev",
          body: "I'm working on this! Opening a draft PR shortly.",
          createdAt: "2026-11-22T10:00:00Z", // 2 days ago
          updatedAt: "2026-11-22T10:00:00Z",
        },
      ],
      recentIssues: [],
      recentPRs: [],
      collisions: [],
    }

    const decision = evaluateTriage(report, referenceNow)
    expect(decision.verdict).toBe("STOP")
    expect(decision.claimStatus).toBe("ACTIVE CLAIM")
    expect(decision.reasons.some((r) => r.includes("Active claim by @activeDev"))).toBe(true)

    const formatted = formatForgeReport(report, referenceNow)
    expect(formatted).toContain("## 🚦 Pre-Flight Triage Verdict: [STOP]")
  })

  test("Scenario B2 (STOP): Direct file collision with open PR", () => {
    const report: ForgeTriageReport = {
      forge: "github",
      host: "github.com",
      owner: "facebook",
      repo: "react",
      targetComments: [],
      recentIssues: [],
      recentPRs: [],
      collisions: [
        {
          prNumber: 999,
          title: "Refactor core reconcile",
          author: "maintainerX",
          url: "https://github.com/facebook/react/pull/999",
          overlappingFiles: ["packages/react-reconciler/src/ReactFiber.js"],
        },
      ],
    }

    const decision = evaluateTriage(report, referenceNow)
    expect(decision.verdict).toBe("STOP")
    expect(decision.collisionStatus).toBe("COLLISION")
    expect(decision.reasons.some((r) => r.includes("File-path collision detected with open PR/MR #999"))).toBe(true)

    const formatted = formatForgeReport(report, referenceNow)
    expect(formatted).toContain("## 🚦 Pre-Flight Triage Verdict: [STOP]")
    expect(formatted).toContain("File-Path Collisions Detected")
  })

  test("Scenario C (CAUTION): Stale claim older than 21 days with no linked PR", () => {
    const report: ForgeTriageReport = {
      forge: "gitlab",
      host: "code.videolan.org",
      owner: "videolan",
      repo: "vlc",
      targetIssue: {
        id: 777,
        number: 777,
        title: "Wayland surface positioning glitch",
        state: "opened",
        labels: ["video"],
        assignees: [],
        author: "videofan",
        createdAt: "2026-09-01T10:00:00Z",
        updatedAt: "2026-10-01T10:00:00Z",
        url: "https://code.videolan.org/videolan/vlc/-/issues/777",
      },
      targetComments: [
        {
          id: 3,
          author: "abandonedDev",
          body: "Dibs on this, taking a look over the weekend.",
          createdAt: "2026-10-15T10:00:00Z", // ~40 days ago
          updatedAt: "2026-10-15T10:00:00Z",
        },
      ],
      recentIssues: [],
      recentPRs: [],
      collisions: [],
    }

    const decision = evaluateTriage(report, referenceNow)
    expect(decision.verdict).toBe("CAUTION")
    expect(decision.claimStatus).toBe("STALE CLAIM")
    expect(decision.reasons.some((r) => r.includes("Stale claim by @abandonedDev"))).toBe(true)

    const formatted = formatForgeReport(report, referenceNow)
    expect(formatted).toContain("## 🚦 Pre-Flight Triage Verdict: [CAUTION]")
  })
})
