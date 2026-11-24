import { createMemo, createSignal, Match, Show, Switch } from "solid-js"
import { RGBA, TextAttributes, type MouseEvent } from "@opentui/core"
import { useRenderer, type JSX } from "@opentui/solid"
import type {
  SessionMessageAssistant,
  SessionMessageAssistantReasoning,
  SessionMessageAssistantText,
} from "@opencode/client"
import { Spinner } from "../../component/spinner"
import { createSyntaxStyleMemo, useTheme, useThemes } from "../../context/theme"
import { reasoningSummary } from "../../context/thinking"
import { usePlugin } from "../../plugin/context"
import { SplitBorder } from "../../ui/border"
import { Locale } from "../../util/locale"
import { use } from "./render-context"
import { generateThinkingSyntax } from "./thinking-syntax"
import { canonicalToolName } from "../../util/tool-display"
import { useSessionLinks } from "../../ui/session-link"

export const INLINE_TOOL_ICON_WIDTH = 2

const toolDisplays = new Set([
  "shell",
  "glob",
  "read",
  "grep",
  "git_inspect",
  "forge_inspect",
  "webfetch",
  "websearch",
  "write",
  "edit",
  "subagent",
  "execute",
  "patch",
  "todowrite",
  "question",
  "skill",
])

export function toolDisplay(tool: string) {
  const normalized = canonicalToolName(tool)
  return toolDisplays.has(normalized) ? normalized : "generic"
}

export function ReasoningPart(props: {
  last: boolean
  part: SessionMessageAssistantReasoning
  message: SessionMessageAssistant
}) {
  const theme = useTheme()
  const ctx = use()
  const [expanded, setExpanded] = createSignal(false)

  const content = createMemo(() => reasoningContent(props.part))
  const isDone = createMemo(
    () => props.part.time?.completed !== undefined || props.message.time.completed !== undefined,
  )
  const isDebug = createMemo(() => ctx.thinkingMode() === "show" || (ctx.config as any).debug?.reasoning === true)
  const duration = createMemo(() => {
    const end = props.part.time?.completed ?? props.message.time.completed
    const start = props.part.time?.created ?? props.message.time.created
    return end === undefined ? 0 : Math.max(0, end - start)
  })
  const summary = createMemo(() => reasoningSummary(content()))
  const toggle = () => setExpanded((prev) => !prev)

  return (
    <Show when={content()}>
      <Switch>
        <Match when={!isDone()}>
          <box paddingLeft={3} flexDirection="row" gap={1}>
            <Spinner color={theme.text.feedback.info.base}>
              Scanning upstream issues, file collisions, and comment claims...
            </Spinner>
          </box>
        </Match>
        <Match when={isDebug()}>
          <box paddingLeft={3} flexDirection="column" flexShrink={0}>
            <box
              border={expanded() ? ["left"] : undefined}
              customBorderChars={SplitBorder.customBorderChars}
              borderColor={theme.decrease(theme.background.base)}
              paddingLeft={expanded() ? 1 : 0}
            >
              <box onMouseUp={toggle}>
                <ReasoningHeader
                  toggleable={true}
                  open={expanded()}
                  done={isDone()}
                  title={!expanded() ? summary().title : null}
                  duration={isDone() ? Locale.duration(duration()) : undefined}
                />
              </box>
            </box>
            <Show when={expanded()}>
              <box marginTop={1}>
                <box
                  border={["left"]}
                  customBorderChars={SplitBorder.customBorderChars}
                  borderColor={theme.decrease(theme.background.base)}
                  paddingLeft={3}
                >
                  <ReasoningBody content={content()} streaming={!isDone()} sourceStreaming={true} />
                </box>
              </box>
            </Show>
          </box>
        </Match>
      </Switch>
    </Show>
  )
}

/**
 * Reasoning in the reasoning colors. Rendered mode draws it with OpenTUI's native Markdown, as answers are drawn, so
 * none of it goes to the highlighter; source mode keeps the highlighted Markdown source.
 */
export function ReasoningBody(props: { content: string; streaming: boolean; sourceStreaming: boolean }) {
  const ctx = use()
  const theme = useTheme()
  const { currentSyntax: syntax } = useThemes()
  const renderer = useRenderer()
  const thinkingSyntax = createSyntaxStyleMemo(() =>
    generateThinkingSyntax(syntax(), theme.text.muted, renderer.nativeScene),
  )
  return (
    <Show
      when={ctx.markdownMode() === "rendered"}
      fallback={
        <code
          filetype="markdown"
          drawUnstyledText={false}
          streaming={props.sourceStreaming}
          syntaxStyle={thinkingSyntax()}
          content={props.content}
          conceal={false}
          fg={theme.text.muted}
        />
      }
    >
      <markdown
        streaming={props.streaming}
        syntaxStyle={thinkingSyntax()}
        content={props.content}
        tableOptions={{ style: "grid", cellPaddingX: 1 }}
        conceal={true}
        fg={theme.text.muted}
      />
    </Show>
  )
}

export function reasoningContent(part: SessionMessageAssistantReasoning) {
  // OpenRouter encrypts some reasoning blocks; drop the placeholder.
  return part.text.replace("[REDACTED]", "").trim()
}

function ReasoningHeader(props: {
  toggleable: boolean
  open: boolean
  done: boolean
  title: string | null
  duration?: string
}) {
  const theme = useTheme()
  const fg = () =>
    props.open
      ? RGBA.fromValues(
          theme.text.feedback.warning.base.r,
          theme.text.feedback.warning.base.g,
          theme.text.feedback.warning.base.b,
          0.6,
        )
      : theme.text.feedback.warning.base

  return (
    <Switch>
      <Match when={!props.done}>
        <box flexDirection="row">
          <Spinner color={fg()}>{props.title ? "Thinking: " + props.title : "Thinking"}</Spinner>
        </box>
      </Match>
      <Match when={true}>
        <text fg={fg()} wrapMode="none">
          <Show when={props.toggleable}>
            <span>{props.open ? "- " : "+ "}</span>
          </Show>
          <span>Thought</span>
          <Show when={props.title || props.duration}>
            <span>: </span>
          </Show>
          <Show when={props.title}>
            <span>{props.title}</span>
          </Show>
          <Show when={props.duration}>
            <span>
              {props.title ? " · " : ""}
              {props.duration}
            </span>
          </Show>
        </text>
      </Match>
    </Switch>
  )
}

export function TextPart(props: {
  last: boolean
  part: SessionMessageAssistantText
  message: SessionMessageAssistant
}) {
  const ctx = use()
  const theme = useTheme()
  const { currentSyntax: syntax } = useThemes()
  const plugins = usePlugin()

  const verdict = createMemo(() => {
    const text = props.part.text
    if (text.includes("VERDICT: GO")) {
      return {
        badge: "[PASS] VERDICT: GO",
        borderColor: "#10b981",
        bgColor: "#0f2d1e",
        textColor: "#34d399",
        summary: "PRE-FLIGHT PASSED | ZERO CLAIMS OR FILE COLLISIONS DETECTED",
      }
    }
    if (text.includes("VERDICT: CAUTION")) {
      return {
        badge: "[CAUTION] VERDICT: CAUTION",
        borderColor: "#f59e0b",
        bgColor: "#2d240f",
        textColor: "#fbbf24",
        summary: "PROCEED WITH CARE | REVIEW STALE CLAIMS OR NON-CRITICAL CONVENTIONS",
      }
    }
    if (text.includes("VERDICT: STOP")) {
      return {
        badge: "[STOP] VERDICT: STOP",
        borderColor: "#ef4444",
        bgColor: "#2d0f14",
        textColor: "#f87171",
        summary: "PRE-FLIGHT BLOCKED | ACTIVE CLAIM OR DIRECT FILE COLLISION DETECTED",
      }
    }
    return undefined
  })

  return (
    <Show when={props.part.text.trim()}>
      <box paddingLeft={1} paddingRight={1} flexShrink={0} flexDirection="column" gap={1}>
        <Show when={verdict()}>
          {(v) => (
            <box
              width="100%"
              backgroundColor={v().bgColor}
              border={["top", "bottom", "left", "right"]}
              borderColor={v().borderColor}
              paddingLeft={2}
              paddingRight={2}
              paddingTop={0}
              paddingBottom={0}
              flexDirection="column"
            >
              <box flexDirection="row" justifyContent="space-between" width="100%">
                <text fg={v().textColor} attributes={TextAttributes.BOLD}>
                  {v().badge}
                </text>
                <text fg="#94a3b8" attributes={TextAttributes.BOLD}>
                  PRE-FLIGHT AUDIT VERDICT
                </text>
              </box>
              <text fg="#f1f5f9" attributes={TextAttributes.BOLD}>
                {v().summary}
              </text>
            </box>
          )}
        </Show>
        <box paddingLeft={2}>
          <markdown
            ref={useSessionLinks()}
            syntaxStyle={syntax()}
            renderBlock={plugins.markdown()}
            content={props.part.text.trim()}
            streaming={props.message.time.completed === undefined}
            tableOptions={{ style: "grid", cellPaddingX: 1 }}
            conceal={ctx.markdownMode() === "rendered"}
            fg={theme.markdown.text}
            bg={theme.background.base}
          />
        </box>
      </box>
    </Show>
  )
}

export function InlineToolRow(props: {
  icon: string
  iconColor?: RGBA
  color?: RGBA
  errorColor?: RGBA
  failed?: boolean
  denied?: boolean
  error?: string
  errorExpanded?: boolean
  complete: unknown
  pending: string
  failure?: string
  spinner?: boolean
  status?: JSX.Element
  children: JSX.Element
  onMouseOver?: () => void
  onMouseOut?: () => void
  onMouseUp?: (event: MouseEvent) => void
}) {
  return (
    <box paddingLeft={3} onMouseOver={props.onMouseOver} onMouseOut={props.onMouseOut} onMouseUp={props.onMouseUp}>
      <Switch>
        <Match when={props.spinner}>
          <Show when={props.status} fallback={<Spinner color={props.color} children={props.children} />}>
            {(status) => (
              <box flexDirection="row" gap={1}>
                <Spinner color={props.color} />
                <InlineToolLabel color={props.color} status={status()}>
                  {props.children}
                </InlineToolLabel>
              </box>
            )}
          </Show>
        </Match>
        <Match when={true}>
          <Show fallback={<Spinner color={props.color}>{props.pending}</Spinner>} when={props.complete || props.failed}>
            <box flexDirection="row">
              <text
                width={INLINE_TOOL_ICON_WIDTH}
                fg={props.failed ? props.errorColor : (props.iconColor ?? props.color)}
                attributes={props.denied ? TextAttributes.STRIKETHROUGH : undefined}
              >
                {props.icon}
              </text>
              <Show
                when={props.status}
                fallback={
                  <text
                    flexGrow={1}
                    fg={props.failed ? props.errorColor : props.color}
                    attributes={props.denied ? TextAttributes.STRIKETHROUGH : undefined}
                  >
                    {props.failed && !props.complete ? (props.failure ?? props.children) : props.children}
                  </text>
                }
              >
                {(status) => (
                  <InlineToolLabel
                    color={props.failed ? props.errorColor : props.color}
                    denied={props.denied}
                    status={status()}
                  >
                    {props.failed && !props.complete ? (props.failure ?? props.children) : props.children}
                  </InlineToolLabel>
                )}
              </Show>
            </box>
          </Show>
        </Match>
      </Switch>
      <Show when={props.failed && props.errorExpanded}>
        <box paddingLeft={INLINE_TOOL_ICON_WIDTH}>
          <text fg={props.errorColor}>{props.error}</text>
        </box>
      </Show>
    </box>
  )
}

function InlineToolLabel(props: { color?: RGBA; denied?: boolean; status: JSX.Element; children: JSX.Element }) {
  return (
    <box flexDirection="row" flexWrap="wrap" columnGap={1} flexGrow={1}>
      <text
        maxWidth="100%"
        flexShrink={0}
        fg={props.color}
        attributes={props.denied ? TextAttributes.STRIKETHROUGH : undefined}
      >
        {props.children}
      </text>
      {props.status}
    </box>
  )
}
