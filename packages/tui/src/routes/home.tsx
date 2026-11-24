import { Prompt, type PromptRef } from "../component/prompt"
import { createEffect, createMemo, createSignal, onMount, Show, untrack } from "solid-js"
import { useArgs } from "../context/args"
import { useRouteData } from "../context/route"
import { usePromptRef } from "../context/prompt"
import { useLocal } from "../context/local"
import { useEditorContext } from "../context/editor"
import { useData } from "../context/data"
import { useLocation } from "../context/location"
import { FormPrompt } from "./session/form"
import { Slot } from "../plugin/render"
import { useTerminalDimensions } from "@opentui/solid"
import { useTheme } from "../context/theme"
import { PreFlightReadinessCard } from "../component/readiness-card"

let once = false
const placeholder = {
  normal: [
    "Check duplicate: 'sqlite lock error on windows'...",
    "Find available tasks: 'unassigned issues with good first issue label'...",
    "Audit branch for overlapping changes against open pull requests...",
    "Evaluate issue draft: 'Support custom GitLab PAT auth headers'...",
  ],
  shell: ["git status", "git diff --stat", "git log -n 5"],
}

export function Home() {
  const route = useRouteData("home")
  const promptRef = usePromptRef()
  const [ref, setRef] = createSignal<PromptRef | undefined>()
  const args = useArgs()
  const local = useLocal()
  const editor = useEditorContext()
  const data = useData()
  const location = useLocation()
  const dimensions = useTerminalDimensions()
  const theme = useTheme()

  const currentLocation = () => route.location ?? data.location.default()
  const forms = createMemo(() => data.session.form.list("global", currentLocation()) ?? [])
  let sent = false


  // Track only the route location and (when absent) the default location; location.set
  // reads other signals internally and tracking them would re-assert the route location
  // after the user overrides it with /cd.
  createEffect(() => {
    const target = currentLocation()
    untrack(() => location.set(target))
  })

  onMount(() => {
    editor.clearSelection()
  })

  const bind = (r: PromptRef | undefined) => {
    setRef(r)
    promptRef.set(r)
    if (once || !r || route.prompt || !args.prompt) return
    r.set({ text: args.prompt, files: [], agents: [], pasted: [] })
    once = true
  }

  createEffect(() => {
    const composer = ref()
    const prompt = route.prompt
    if (!composer || prompt?.text === undefined) return
    untrack(() => composer.set(prompt))
  })

  // Wait for everything submit needs before auto-submitting --prompt; it runs once.
  createEffect(() => {
    const r = ref()
    if (sent) return
    if (!r) return
    if (!local.model.ready || !local.model.catalogReady) return
    if (!local.agent.current() || !local.model.current()) return
    if (!args.prompt) return
    if (r.current.text !== args.prompt) return
    sent = true
    r.submit()
  })

  return (
    <>
      <box
        flexGrow={1}
        alignItems="center"
        justifyContent="center"
        paddingLeft={dimensions().width < 44 ? 1 : 2}
        paddingRight={dimensions().width < 44 ? 1 : 2}
        paddingTop={dimensions().height < 24 ? 0 : 1}
        paddingBottom={dimensions().height < 24 ? 0 : 1}
      >
        <PreFlightReadinessCard
          onSelectAction={(actionCmd) => {
            const composer = ref()
            if (!composer) return
            composer.set({ text: actionCmd, files: [], agents: [], pasted: [] })
            composer.focus()
          }}
        />

        {/* Prompt Input Deck */}
        <box width="100%" maxWidth={82} zIndex={1000} flexShrink={0} position="relative" marginTop={dimensions().height < 20 ? 1 : 0}>
          <Prompt ref={bind} placeholders={placeholder} disabled={forms().length > 0} />
        </box>

        {/* Hotkey Command Reference Bar */}
        <Show when={dimensions().height >= 18}>
          <box
            width="100%"
            maxWidth={82}
            flexDirection="row"
            justifyContent="space-between"
            paddingTop={1}
            paddingLeft={1}
            paddingRight={1}
            flexShrink={0}
          >
            <text fg={theme.text.muted}>
              <span style={{ fg: theme.text.base }}>Enter</span> Submit
            </text>
            <text fg={theme.text.muted}>
              <span style={{ fg: theme.text.base }}>/check</span> Run triage
            </text>
            <text fg={theme.text.muted}>
              <span style={{ fg: theme.text.base }}>/connect</span> Providers
            </text>
            <text fg={theme.text.muted}>
              <span style={{ fg: theme.text.base }}>/models</span> Models
            </text>
            <text fg={theme.text.muted}>
              <span style={{ fg: theme.text.base }}>/diff</span> Diff viewer
            </text>
          </box>
        </Show>
      </box>
      <box width="100%" flexShrink={0}>
        <Slot path="home.footer" />
      </box>
      <Show when={forms()[0]?.id} keyed>
        {(_) => {
          const form = forms()[0]
          return form ? (
            <box position="absolute" zIndex={2000} left={0} right={0} bottom={1} paddingLeft={2} paddingRight={2}>
              <box width="100%">
                <FormPrompt form={form} />
              </box>
            </box>
          ) : null
        }}
      </Show>
    </>
  )
}



