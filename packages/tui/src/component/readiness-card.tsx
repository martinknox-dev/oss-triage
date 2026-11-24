import { TextAttributes } from "@opentui/core"
import { createSignal, onMount, For } from "solid-js"
import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { existsSync } from "node:fs"
import path from "node:path"
import { useTheme } from "../context/theme"
import { useLocation } from "../context/location"

const execFileAsync = promisify(execFile)

export type ReadinessCardProps = {
  onSelectAction?: (text: string) => void
}

export function PreFlightReadinessCard(props: ReadinessCardProps) {
  const theme = useTheme()
  const location = useLocation()

  const [remoteName, setRemoteName] = createSignal("Detecting...")
  const [branchName, setBranchName] = createSignal("Detecting...")
  const [modifiedFilesCount, setModifiedFilesCount] = createSignal(0)
  const [rulesFiles, setRulesFiles] = createSignal<string[]>([])
  const [hoverIndex, setHoverIndex] = createSignal<number | null>(null)

  const dir = () => location.ref?.directory ?? process.cwd()

  onMount(async () => {
    const cwd = dir()
    try {
      // 1. Remote
      const { stdout: upstreamOut } = await execFileAsync("git", ["remote", "get-url", "upstream"], { cwd }).catch(
        () => ({ stdout: "" }),
      )
      const { stdout: originOut } = await execFileAsync("git", ["remote", "get-url", "origin"], { cwd }).catch(
        () => ({ stdout: "" }),
      )
      const remote = upstreamOut.trim() || originOut.trim()
      if (remote) {
        const clean = remote.replace(/\.git$/, "")
        const match = clean.match(/[:\/]([^\/]+\/[^\/]+)$/)
        setRemoteName(match ? match[1] : clean)
      } else {
        setRemoteName("local-only")
      }

      // 2. Branch
      const { stdout: branchOut } = await execFileAsync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd }).catch(
        () => ({ stdout: "HEAD" }),
      )
      setBranchName(branchOut.trim() || "HEAD")

      // 3. Uncommitted files count
      const { stdout: statusOut } = await execFileAsync("git", ["status", "--short"], { cwd }).catch(() => ({
        stdout: "",
      }))
      const lines = statusOut.trim().split("\n").filter((l) => l.trim().length > 0)
      setModifiedFilesCount(lines.length)

      // 4. Detected rule files
      const candidates = [
        "CONTRIBUTING.md",
        ".github/CONTRIBUTING.md",
        "README.md",
        "package.json",
        "pyproject.toml",
        "Cargo.toml",
        ".eslintrc.json",
        ".eslintrc.js",
        "ruff.toml",
        ".clang-format",
      ]
      const found: string[] = []
      for (const cand of candidates) {
        if (existsSync(path.join(cwd, cand))) {
          found.push(path.basename(cand))
        }
      }
      setRulesFiles(found.slice(0, 4))
    } catch {
      setRemoteName("local-only")
      setBranchName("HEAD")
      setModifiedFilesCount(0)
      setRulesFiles([])
    }
  })

  const actions = [
    {
      num: "1",
      title: "Run Full Pre-Flight Triage",
      desc: "Audit current branch & diff for duplicates, collisions, claims & conventions.",
      cmd: "/triage",
    },
    {
      num: "2",
      title: "Audit Specific Issue or PR",
      desc: "Check issue assignees, comment claims, and open PR collisions before coding.",
      cmd: "/check ",
    },
    {
      num: "3",
      title: "Ask Repository & Rules Question",
      desc: "Query CONTRIBUTING.md requirements, commit format, or architecture guidelines.",
      cmd: "What are the contribution and commit conventions for this repository?",
    },
  ]

  return (
    <box
      width="100%"
      maxWidth={80}
      flexDirection="column"
      alignSelf="center"
      margin="auto"
      backgroundColor="#111827"
      border={["top", "bottom", "left", "right"]}
      borderColor="#1f2937"
      paddingLeft={2}
      paddingRight={2}
      paddingTop={1}
      paddingBottom={1}
      gap={1}
    >
      {/* Header */}
      <box flexDirection="row" justifyContent="space-between" width="100%">
        <box flexDirection="row" gap={1}>
          <text fg="#38bdf8" attributes={TextAttributes.BOLD}>
            [OSS TRIAGE]
          </text>
          <text fg="#f1f5f9" attributes={TextAttributes.BOLD}>
            PRE-FLIGHT READINESS
          </text>
        </box>
        <text fg="#10b981" attributes={TextAttributes.BOLD}>
          READY FOR AUDIT
        </text>
      </box>

      {/* Snapshot metadata */}
      <box
        flexDirection="column"
        backgroundColor="#0b0f17"
        border={["top", "bottom", "left", "right"]}
        borderColor="#1f2937"
        paddingLeft={1}
        paddingRight={1}
        paddingTop={0}
        paddingBottom={0}
      >
        <box flexDirection="row" justifyContent="space-between" width="100%">
          <box flexDirection="row" gap={1}>
            <text fg={theme.text.muted}>Remote:</text>
            <text fg="#38bdf8" attributes={TextAttributes.BOLD}>
              {remoteName()}
            </text>
          </box>
          <box flexDirection="row" gap={1}>
            <text fg={theme.text.muted}>Branch:</text>
            <text fg="#f1f5f9" attributes={TextAttributes.BOLD}>
              {branchName()}
            </text>
          </box>
        </box>
        <box flexDirection="row" justifyContent="space-between" width="100%">
          <box flexDirection="row" gap={1}>
            <text fg={theme.text.muted}>Uncommitted:</text>
            <text
              fg={modifiedFilesCount() > 0 ? "#f59e0b" : "#10b981"}
              attributes={TextAttributes.BOLD}
            >
              {modifiedFilesCount()} modified files
            </text>
          </box>
          <box flexDirection="row" gap={1}>
            <text fg={theme.text.muted}>Rules:</text>
            <text fg="#f1f5f9">
              {rulesFiles().length > 0 ? rulesFiles().join(", ") : "None detected"}
            </text>
          </box>
        </box>
      </box>

      {/* Action hints */}
      <box flexDirection="column" gap={1} marginTop={1}>
        <text fg="#38bdf8" attributes={TextAttributes.BOLD}>
          QUICK AUDIT ACTIONS:
        </text>
        <For each={actions}>
          {(action, i) => {
            const isHovered = () => hoverIndex() === i()
            return (
              <box
                flexDirection="column"
                backgroundColor={isHovered() ? "#162032" : "#111827"}
                border={["left"]}
                borderColor={isHovered() ? "#38bdf8" : "#1f2937"}
                paddingLeft={1}
                paddingRight={1}
                paddingTop={0}
                paddingBottom={0}
                onMouseOver={() => setHoverIndex(i())}
                onMouseOut={() => setHoverIndex(null)}
                onMouseUp={() => props.onSelectAction?.(action.cmd)}
              >
                <box flexDirection="row" gap={1}>
                  <text fg="#38bdf8" attributes={TextAttributes.BOLD}>
                    [{action.num}]
                  </text>
                  <text fg="#f1f5f9" attributes={TextAttributes.BOLD}>
                    {action.title}
                  </text>
                  <text fg={theme.text.muted}>{"-> "} {action.cmd.trim()}</text>
                </box>
                <text fg={theme.text.muted}>{action.desc}</text>
              </box>
            )
          }}
        </For>
      </box>
    </box>
  )
}
