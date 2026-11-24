import { TextAttributes } from "@opentui/core"
import { createSignal, createEffect, onMount, Show } from "solid-js"
import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { useTheme } from "../context/theme"
import { useLocation } from "../context/location"

const execFileAsync = promisify(execFile)

export function TelemetryHeaderBar() {
  const theme = useTheme()
  const location = useLocation()

  const [upstreamTarget, setUpstreamTarget] = createSignal("local-only")
  const [hostName, setHostName] = createSignal("Git")
  const [branchName, setBranchName] = createSignal("HEAD")
  const [issueId, setIssueId] = createSignal<string | undefined>()
  const [authStatus, setAuthStatus] = createSignal("checking...")

  const dir = () => location.ref?.directory ?? process.cwd()

  const refreshTelemetry = async () => {
    const cwd = dir()
    try {
      // 1. Branch and issue ID
      const { stdout: branchOut } = await execFileAsync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd }).catch(
        () => ({ stdout: "HEAD" }),
      )
      const branch = branchOut.trim()
      setBranchName(branch)

      const issueMatch = branch.match(/(?:issue|mr|pr|fix|feat)[\/\-_#]?(\d+)/i) || branch.match(/#?(\d+)/)
      setIssueId(issueMatch ? `#${issueMatch[1]}` : undefined)

      // 2. Upstream remote target
      let remoteUrl = ""
      const { stdout: upstreamOut } = await execFileAsync("git", ["remote", "get-url", "upstream"], { cwd }).catch(
        () => ({ stdout: "" }),
      )
      if (upstreamOut.trim()) {
        remoteUrl = upstreamOut.trim()
      } else {
        const { stdout: originOut } = await execFileAsync("git", ["remote", "get-url", "origin"], { cwd }).catch(
          () => ({ stdout: "" }),
        )
        remoteUrl = originOut.trim()
      }

      if (remoteUrl) {
        // Parse host and owner/repo
        const clean = remoteUrl.replace(/\.git$/, "")
        if (clean.includes("github.com")) {
          setHostName("GitHub")
          const match = clean.match(/github\.com[:\/]([^\/]+\/[^\/]+)/)
          setUpstreamTarget(match ? match[1] : clean)
        } else if (clean.includes("gitlab.com")) {
          setHostName("GitLab")
          const match = clean.match(/gitlab\.com[:\/]([^\/]+\/[^\/]+)/)
          setUpstreamTarget(match ? match[1] : clean)
        } else {
          // Self-hosted
          const match = clean.match(/[:\/]([^\/:]+)\/([^\/]+\/[^\/]+)/)
          if (match) {
            setHostName(match[1])
            setUpstreamTarget(match[2])
          } else {
            setHostName("Git")
            setUpstreamTarget(clean)
          }
        }
      } else {
        setUpstreamTarget("local-only")
        setHostName("Local")
      }

      // 3. Forge Auth status
      if (process.env.OSS_TRIAGE_GITHUB_TOKEN || process.env.GITHUB_TOKEN) {
        setAuthStatus("PAT")
      } else if (process.env.OSS_TRIAGE_GITLAB_TOKEN || process.env.GITLAB_TOKEN) {
        setAuthStatus("GitLab PAT")
      } else {
        // Test gh auth
        const { stdout: ghToken } = await execFileAsync("gh", ["auth", "token"]).catch(() => ({ stdout: "" }))
        if (ghToken.trim()) {
          setAuthStatus("gh auth")
        } else {
          setAuthStatus("public")
        }
      }
    } catch {
      setUpstreamTarget("local-only")
      setHostName("Local")
      setAuthStatus("public")
    }
  }

  onMount(() => {
    void refreshTelemetry()
  })

  createEffect(() => {
    // Re-check when location directory changes
    if (dir()) {
      void refreshTelemetry()
    }
  })

  return (
    <box
      height={1}
      width="100%"
      flexDirection="row"
      justifyContent="space-between"
      backgroundColor={theme.background.base}
      border={["bottom"]}
      borderColor={theme.border.base}
      paddingLeft={1}
      paddingRight={1}
      flexShrink={0}
    >
      <box flexDirection="row" gap={1}>
        <text fg="#38bdf8" attributes={TextAttributes.BOLD}>
          [OSS TRIAGE]
        </text>
        <text fg="#10b981" attributes={TextAttributes.BOLD}>
          READ-ONLY
        </text>
        <text fg={theme.text.muted}>│</text>
        <text fg={theme.text.muted}>target:</text>
        <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
          {upstreamTarget()}
        </text>
        <text fg={theme.text.muted}>[{hostName()}]</text>
      </box>
      <box flexDirection="row" gap={1}>
        <text fg={theme.text.muted}>branch:</text>
        <text fg={theme.text.base}>{branchName()}</text>
        <Show when={issueId()}>
          <text fg="#38bdf8" attributes={TextAttributes.BOLD}>
            {issueId()}
          </text>
        </Show>
        <text fg={theme.text.muted}>│</text>
        <text fg={theme.text.muted}>auth:</text>
        <text fg={authStatus() === "public" ? theme.text.muted : "#10b981"} attributes={TextAttributes.BOLD}>
          {authStatus()}
        </text>
      </box>
    </box>
  )
}
