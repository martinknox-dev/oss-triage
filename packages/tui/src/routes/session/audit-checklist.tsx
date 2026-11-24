import { TextAttributes } from "@opentui/core"
import { createMemo, For } from "solid-js"
import { useTheme } from "../../context/theme"
import type { SessionMessageInfo } from "@opencode/client"

export type AuditChecklistProps = {
  messages: () => SessionMessageInfo[]
  onCommand?: (command: string) => void
}

export function useAuditStages(messages: () => SessionMessageInfo[]) {
  return createMemo(() => {
    let localGitDone = false
    let modifiedFilesCount = 0
    let forgeDone = false
    let collisionsCount = 0
    let matchingPrsCount = 0
    let hasContributing = false
    let verdict: "GO" | "CAUTION" | "STOP" | undefined

    for (const msg of messages()) {
      if (msg.type === "assistant") {
        for (const part of msg.content) {
          if (part.type === "tool") {
            const toolName = part.name
            const state = part.state as any
            if (toolName === "git_inspect" && state.status === "completed") {
              localGitDone = true
              const files = state.metadata?.changed_files ?? state.metadata?.files
              if (Array.isArray(files)) {
                modifiedFilesCount = files.length
              }
              if (state.metadata?.contributing_doc || state.metadata?.has_contributing) {
                hasContributing = true
              }
            }
            if (toolName === "forge_inspect" && state.status === "completed") {
              forgeDone = true
              const collisions = state.metadata?.collisions ?? state.metadata?.file_collisions
              if (Array.isArray(collisions)) {
                collisionsCount = collisions.length
              }
              const matches = state.metadata?.matching_prs ?? state.metadata?.prs
              if (Array.isArray(matches)) {
                matchingPrsCount = matches.length
              }
            }
          }
          if (part.type === "text") {
            const text = part.text
            if (text.includes("VERDICT: GO")) verdict = "GO"
            else if (text.includes("VERDICT: CAUTION")) verdict = "CAUTION"
            else if (text.includes("VERDICT: STOP")) verdict = "STOP"
          }
        }
      }
    }

    return {
      stage1: {
        title: "Local Repo & Diff",
        status: localGitDone ? "✓" : "●",
        color: localGitDone ? "#10b981" : "#94a3b8",
        detail: localGitDone ? `${modifiedFilesCount} files modified` : "Ready to inspect",
      },
      stage2: {
        title: "Duplicate & Collision Scan",
        status: forgeDone ? (collisionsCount > 0 ? "✖" : "✓") : "●",
        color: forgeDone ? (collisionsCount > 0 ? "#ef4444" : "#10b981") : "#94a3b8",
        detail: forgeDone
          ? `${collisionsCount} collisions, ${matchingPrsCount} open PRs`
          : "Scanning upstream...",
      },
      stage3: {
        title: "Claim & Dibs Check",
        status: verdict === "STOP" ? "✖" : verdict === "CAUTION" ? "⚠" : verdict === "GO" ? "✓" : "●",
        color:
          verdict === "STOP"
            ? "#ef4444"
            : verdict === "CAUTION"
              ? "#f59e0b"
              : verdict === "GO"
                ? "#10b981"
                : "#94a3b8",
        detail: verdict
          ? `Verdict: ${verdict}`
          : "Checking issue assignees & comments",
      },
      stage4: {
        title: "Architecture & Rules",
        status: hasContributing || localGitDone ? "✓" : "●",
        color: hasContributing || localGitDone ? "#10b981" : "#94a3b8",
        detail: hasContributing ? "CONTRIBUTING.md validated" : "Auditing conventions",
      },
    }
  })
}

export function AuditChecklistSidebar(props: AuditChecklistProps) {
  const theme = useTheme()
  const stages = useAuditStages(props.messages)

  const quickCommands = [
    { label: "/triage", desc: "Full pre-flight triage scan" },
    { label: "/check #", desc: "Audit target issue or PR" },
    { label: "/diff", desc: "Inspect uncommitted changes" },
    { label: "/clear", desc: "Reset audit workspace" },
  ]

  return (
    <box
      width={32}
      flexShrink={0}
      flexDirection="column"
      backgroundColor="#111827"
      border={["left"]}
      borderColor="#1f2937"
      paddingLeft={1}
      paddingRight={1}
      paddingTop={1}
      paddingBottom={1}
      gap={1}
    >
      {/* Title */}
      <box flexDirection="row" justifyContent="space-between" width="100%">
        <text fg="#38bdf8" attributes={TextAttributes.BOLD}>
          PRE-FLIGHT AUDIT
        </text>
        <text fg={theme.text.muted}>CHECKLIST</text>
      </box>
      <box height={1} border={["bottom"]} borderColor="#1f2937" />

      {/* 4 Stages */}
      <box flexDirection="column" gap={1}>
        {/* Stage 1 */}
        <box flexDirection="column">
          <box flexDirection="row" gap={1}>
            <text fg={stages().stage1.color} attributes={TextAttributes.BOLD}>
              [{stages().stage1.status}]
            </text>
            <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
              1. Local Repo & Diff
            </text>
          </box>
          <box paddingLeft={4}>
            <text fg={theme.text.muted}>{stages().stage1.detail}</text>
          </box>
        </box>

        {/* Stage 2 */}
        <box flexDirection="column">
          <box flexDirection="row" gap={1}>
            <text fg={stages().stage2.color} attributes={TextAttributes.BOLD}>
              [{stages().stage2.status}]
            </text>
            <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
              2. Dupe & Collision
            </text>
          </box>
          <box paddingLeft={4}>
            <text fg={theme.text.muted}>{stages().stage2.detail}</text>
          </box>
        </box>

        {/* Stage 3 */}
        <box flexDirection="column">
          <box flexDirection="row" gap={1}>
            <text fg={stages().stage3.color} attributes={TextAttributes.BOLD}>
              [{stages().stage3.status}]
            </text>
            <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
              3. Claim & "Dibs"
            </text>
          </box>
          <box paddingLeft={4}>
            <text fg={theme.text.muted}>{stages().stage3.detail}</text>
          </box>
        </box>

        {/* Stage 4 */}
        <box flexDirection="column">
          <box flexDirection="row" gap={1}>
            <text fg={stages().stage4.color} attributes={TextAttributes.BOLD}>
              [{stages().stage4.status}]
            </text>
            <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
              4. Rules & Lint
            </text>
          </box>
          <box paddingLeft={4}>
            <text fg={theme.text.muted}>{stages().stage4.detail}</text>
          </box>
        </box>
      </box>

      {/* Divider */}
      <box height={1} border={["bottom"]} borderColor="#1f2937" marginTop={1} />

      {/* Quick Commands */}
      <box flexDirection="column" gap={0} marginTop={1}>
        <text fg="#38bdf8" attributes={TextAttributes.BOLD}>
          QUICK COMMANDS
        </text>
        <For each={quickCommands}>
          {(cmd) => (
            <box
              flexDirection="column"
              marginTop={1}
              onMouseUp={() => props.onCommand?.(cmd.label.split(" ")[0])}
            >
              <text fg="#38bdf8" attributes={TextAttributes.BOLD}>
                {cmd.label}
              </text>
              <text fg={theme.text.muted}>{cmd.desc}</text>
            </box>
          )}
        </For>
      </box>
    </box>
  )
}

export function AuditChecklistStrip(props: { messages: () => SessionMessageInfo[] }) {
  const theme = useTheme()
  const stages = useAuditStages(props.messages)

  return (
    <box
      height={1}
      width="100%"
      flexDirection="row"
      gap={2}
      backgroundColor="#111827"
      border={["bottom"]}
      borderColor="#1f2937"
      paddingLeft={1}
      paddingRight={1}
      flexShrink={0}
    >
      <box flexDirection="row" gap={1}>
        <text fg={stages().stage1.color}>[{stages().stage1.status}]</text>
        <text fg={theme.text.base}>1. Local Repo</text>
      </box>
      <box flexDirection="row" gap={1}>
        <text fg={stages().stage2.color}>[{stages().stage2.status}]</text>
        <text fg={theme.text.base}>2. Collision</text>
      </box>
      <box flexDirection="row" gap={1}>
        <text fg={stages().stage3.color}>[{stages().stage3.status}]</text>
        <text fg={theme.text.base}>3. Claims</text>
      </box>
      <box flexDirection="row" gap={1}>
        <text fg={stages().stage4.color}>[{stages().stage4.status}]</text>
        <text fg={theme.text.base}>4. Rules</text>
      </box>
    </box>
  )
}
