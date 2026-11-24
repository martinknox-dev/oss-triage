import { useTheme } from "../context/theme"
import { DialogHeader, DialogLayout, useDialog } from "./dialog"
import { Keymap } from "../context/keymap"

export function DialogHelp() {
  const dialog = useDialog()
  const theme = useTheme().surface("dialog")

  Keymap.createLayer(() => ({
    mode: "modal",
    commands: [
      { bind: "return", title: "Close help", group: "Dialog", run: () => dialog.clear() },
      { bind: "escape", title: "Close help", group: "Dialog", run: () => dialog.clear() },
    ],
  }))

  return (
    <DialogLayout
      header={<DialogHeader title="Help" closeLabel="esc/enter" />}
      footer={{ actions: { primary: [{ title: "ok", key: "enter", onTrigger: () => dialog.clear() }] } }}
      legacyFooter={
        <box flexDirection="row" justifyContent="flex-end">
          <box
            paddingLeft={3}
            paddingRight={3}
            backgroundColor={theme.background.action.primary.focused}
            onMouseUp={() => dialog.clear()}
          >
            <text fg={theme.text.action.primary.focused}>ok</text>
          </box>
        </box>
      }
    >
      <box flexDirection="column" gap={1}>
        <text fg={theme.text.base}>
          <b>OSS Triage</b> ── Autonomous Contribution & Triage Agent
        </text>
        <text fg={theme.text.muted}>
          Evaluates open-source repositories to prevent duplicate issues, uncover abandoned claims, and avoid PR file collisions.
        </text>
        <box height={1} />
        <text fg={theme.text.base}>
          <b>Core Workflows:</b>
        </text>
        <text fg={theme.text.muted}>
          [1] Prior-Art Radar: Cross-reference issue archives to confirm novelty before filing.
        </text>
        <text fg={theme.text.muted}>
          [2] Claim Inspector: Parse discussions to separate genuinely free issues from WIP dibs.
        </text>
        <text fg={theme.text.muted}>
          [3] PR Collision Audit: Check local branch diffs against recent open PRs to prevent conflicts.
        </text>
        <box height={1} />
        <text fg={theme.text.base}>
          <b>Key Commands:</b>
        </text>
        <text fg={theme.text.muted}>
          /check ── Trigger triage audit
        </text>
        <text fg={theme.text.muted}>
          /models ── Switch LLM provider model
        </text>
        <text fg={theme.text.muted}>
          /connect ── Configure API credentials
        </text>
        <text fg={theme.text.muted}>
          /diff ── View current local git changes
        </text>
        <text fg={theme.text.muted}>
          /sessions ── Switch or resume past triage sessions
        </text>
      </box>
    </DialogLayout>
  )
}
