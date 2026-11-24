export * as ShellTool from "./shell.js"

import { ToolFailure } from "@opencode/ai/effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import type { ShellCreateBefore } from "@opencode/plugin/effect/shell"
import type { Shell as ShellSchema } from "@opencode/schema/shell"
import type { Tool } from "@opencode/schema/tool"
import { Clock, Deferred, Effect, Fiber, Option, Schema, Stream, Struct } from "effect"
import { Agent } from "../../agent.js"
import { Bus } from "../../bus.js"
import { Config } from "../../config.js"
import { ConfigEntryObserver } from "../../config/plugin/entry-observer.js"
import { Environment } from "../../environment/index.js"
import { Flag } from "../../flag.js"
import { Job } from "../../job.js"
import { FileAccess } from "../../file-access.js"
import { Permission } from "../../permission.js"
import { NonNegativeInt } from "../../schema.js"
import { Session } from "../../session.js"
import { SessionMessage } from "../../session/message.js"
import { SessionSchema } from "../../session/schema.js"
import { Shell } from "../../shell.js"
import { ShellPermissions } from "../../shell/permissions.js"
import { ShellSelect } from "../../shell/select.js"
import { ShellResult } from "../../shell/result.js"
import { toolFailure } from "../runtime.js"
import { collectLocalRepo, formatSnapshot } from "../local-git.js"
import { inspectForge, formatForgeReport } from "../forge-collector.js"

export const name = "shell"
export const DEFAULT_TIMEOUT_MS = 2 * 60 * 1_000
const CODE_MODE_TIMEOUT_MS = 10 * 60 * 1_000
// How long a call the user interrupted waits for its stopped command to exit before settling with the output so far.
const INTERRUPT_WAIT = "500 millis"

export function validateReadOnlyCommand(rawCommand: string): { ok: true } | { ok: false; reason: string } {
  const trimmed = rawCommand.trim()
  if (!trimmed) {
    return { ok: false, reason: "Empty command string is not permitted." }
  }

  // 1. Check for command chaining and redirection operators:
  // Reject: >, >>, <, | tee, |, &, ;, &&, ||, newline, carriage return, $(, `
  if (/[><]/.test(trimmed)) {
    return { ok: false, reason: "Redirection operators (>, >>, <) are strictly forbidden in read-only mode." }
  }
  if (/\|/.test(trimmed)) {
    return { ok: false, reason: "Pipes (|) are strictly forbidden in read-only mode." }
  }
  if (/[;&\r\n]/.test(trimmed)) {
    return { ok: false, reason: "Command chaining and separators (;, &, &&, ||, newlines) are strictly forbidden." }
  }
  if (/`|\$\(|\$\{/.test(trimmed)) {
    return { ok: false, reason: "Command substitutions (`...`, $(...), ${...}) are strictly forbidden." }
  }

  // 2. Tokenize command into words (respecting single/double quotes)
  const tokens: string[] = []
  const regex = /[^\s"']+|"([^"\\]*(?:\\.[^"\\]*)*)"|'([^'\\]*(?:\\.[^'\\]*)*)'/g
  let match: RegExpExecArray | null
  while ((match = regex.exec(trimmed)) !== null) {
    if (match[1] !== undefined) {
      tokens.push(match[1])
    } else if (match[2] !== undefined) {
      tokens.push(match[2])
    } else {
      tokens.push(match[0])
    }
  }

  if (tokens.length === 0) {
    return { ok: false, reason: "Could not parse command tokens." }
  }

  const binary = tokens[0].toLowerCase()

  // Forbidden dangerous binaries:
  const dangerousBinaries = new Set([
    "bun", "node", "npm", "pnpm", "yarn", "rm", "mv", "cp", "sed", "awk", "perl",
    "python", "python3", "bash", "sh", "zsh", "powershell", "cmd", "pwsh", "echo",
    "touch", "chmod", "chown", "mkdir", "rmdir", "tee", "wget", "curl"
  ])
  if (dangerousBinaries.has(binary)) {
    return { ok: false, reason: `Binary '${binary}' is not permitted. Only read-only git and forge CLI inspection queries are allowed.` }
  }

  if (binary === "git") {
    // Permitted git subcommands: status, diff, log, branch, remote, rev-parse, show
    const allowedGitSubcommands = new Set([
      "status", "diff", "log", "branch", "remote", "rev-parse", "show"
    ])

    // Find first non-flag token after 'git' (e.g. skipping -C dir or --no-pager)
    let subcommandIndex = 1
    while (subcommandIndex < tokens.length && tokens[subcommandIndex].startsWith("-")) {
      const flag = tokens[subcommandIndex]
      if (flag === "-C" || flag === "--git-dir" || flag === "--work-tree") {
        subcommandIndex += 2
      } else {
        subcommandIndex += 1
      }
    }

    if (subcommandIndex >= tokens.length) {
      return { ok: false, reason: "Missing git subcommand. Only status, diff, log, branch, remote, rev-parse, show are permitted." }
    }

    const subcommand = tokens[subcommandIndex].toLowerCase()
    if (!allowedGitSubcommands.has(subcommand)) {
      return { ok: false, reason: `Git subcommand '${subcommand}' is not permitted. Only read-only subcommands (status, diff, log, branch, remote, rev-parse, show) are permitted.` }
    }

    // Check for mutating flags in git
    for (const token of tokens) {
      if (token === "-o" || token.startsWith("--output") || token.startsWith("-w") || token === "--write" || token === "-d" || token === "-D" || token === "-m" || token === "-M") {
        return { ok: false, reason: `Mutating or output flag '${token}' is not permitted with git.` }
      }
    }

    return { ok: true }
  }

  if (binary === "gh" || binary === "glab") {
    if (tokens.length < 2) {
      return { ok: false, reason: `${binary} requires subcommand arguments.` }
    }

    const sub1 = tokens[1].toLowerCase()

    if (sub1 === "api") {
      const methodIdx = tokens.findIndex((t) => t === "-X" || t === "--method")
      if (methodIdx !== -1 && methodIdx + 1 < tokens.length) {
        const method = tokens[methodIdx + 1].toUpperCase()
        if (method !== "GET") {
          return { ok: false, reason: `Only GET method is allowed with ${binary} api.` }
        }
      }
      for (const t of tokens) {
        if (t === "-f" || t === "-F" || t.startsWith("--field") || t.startsWith("--raw-field") || t === "--input") {
          return { ok: false, reason: `Mutation flag '${t}' is not permitted with ${binary} api.` }
        }
      }
      return { ok: true }
    }

    if (binary === "gh") {
      if (sub1 === "issue" || sub1 === "pr") {
        if (tokens.length < 3) {
          return { ok: false, reason: `Missing action for 'gh ${sub1}'. Only view and list are permitted.` }
        }
        const action = tokens[2].toLowerCase()
        if (action === "view" || action === "list") {
          return { ok: true }
        }
        return { ok: false, reason: `Action 'gh ${sub1} ${action}' is not permitted. Only 'view' and 'list' are allowed.` }
      }
      return { ok: false, reason: `Command 'gh ${sub1}' is not permitted. Only 'issue view/list', 'pr view/list', and 'api -X GET' are allowed.` }
    }

    if (binary === "glab") {
      if (sub1 === "issue" || sub1 === "mr") {
        if (tokens.length < 3) {
          return { ok: false, reason: `Missing action for 'glab ${sub1}'. Only view and list are permitted.` }
        }
        const action = tokens[2].toLowerCase()
        if (action === "view" || action === "list") {
          return { ok: true }
        }
        return { ok: false, reason: `Action 'glab ${sub1} ${action}' is not permitted. Only 'view' and 'list' are allowed.` }
      }
      return { ok: false, reason: `Command 'glab ${sub1}' is not permitted. Only 'issue view/list', 'mr view/list', and 'api -X GET' are allowed.` }
    }
  }

  return { ok: false, reason: `Command '${binary}' is not allowed. Only read-only 'git' subcommands and 'gh'/'glab' CLI queries are permitted.` }
}

const BACKGROUND_INSTRUCTION =
  "You will be notified automatically when the command finishes. The notification will include the command's output. Unless the user explicitly asks otherwise, DO NOT poll for completion, even if you need the final result to continue. Repeatedly sleeping and reading or searching the output file is polling, not useful work. You may read the current output if it lets you do useful work now, but do not repeatedly check it while waiting for the command to finish. Keep working on anything that does not depend on the result. If you have nothing else to do, end your response; you will be resumed automatically when the command finishes."
const OS =
  process.platform === "darwin"
    ? "macOS"
    : process.platform === "win32"
      ? "Windows"
      : process.platform === "linux"
        ? "Linux"
        : process.platform
const description = (shell?: string, codeMode = false) =>
  [
    "Execute a read-only shell inspection command and return its output.",
    "Only read-only git subcommands (status, diff, log, branch, remote, rev-parse, show) and read-only forge queries (gh/glab issue/pr/mr view/list and api -X GET) are permitted.",
    ...(shell ? [`Commands run on ${OS} using ${shell}.`] : []),
  ].join(" ")

const timeoutInput = (foreground: number) =>
  Schema.optionalKey(Schema.NullOr(NonNegativeInt)).annotate({
    description: `Optional timeout in milliseconds (default ${foreground}). When it expires, a foreground command moves to the background and a background command is stopped.`,
  })

export const Input = Schema.Struct({
  command: Schema.String.annotate({ description: "Shell command string to execute" }),
  workdir: Schema.optionalKey(Schema.NullOr(Schema.String)).annotate({
    description:
      "Working directory to execute the command in. Defaults to the current working directory.",
  }),
  timeout: timeoutInput(DEFAULT_TIMEOUT_MS),
  background: Schema.optionalKey(Schema.NullOr(Schema.Boolean)).annotate({
    description:
      "Run the command in the background and return immediately. You will be notified when it completes.",
  }),
})

const CodeModeInput = Schema.Struct({
  ...Struct.omit(Input.fields, ["background"]),
  timeout: timeoutInput(CODE_MODE_TIMEOUT_MS),
})

export const GitInspectInput = Schema.Struct({
  subcommand: Schema.optionalKey(
    Schema.NullOr(Schema.Literals(["status", "diff", "log", "branch", "remote", "rev-parse", "show"]))
  ).annotate({
    description: "Read-only git subcommand to execute (status, diff, log, branch, remote, rev-parse, show). Defaults to 'status'.",
  }),
  args: Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.String))).annotate({
    description: "Optional list of arguments and flags for the git subcommand (e.g. ['--name-only', 'HEAD~1'])",
  }),
  workdir: Schema.optionalKey(Schema.NullOr(Schema.String)).annotate({
    description: "Optional working directory relative to project root. Defaults to current working directory.",
  }),
})

export const ForgeInspectInput = Schema.Struct({
  forge: Schema.optionalKey(Schema.NullOr(Schema.Literals(["gh", "glab", "github", "gitlab"]))).annotate({
    description: "Forge CLI tool to query ('gh' for GitHub, 'glab' for GitLab). Defaults to 'gh'.",
  }),
  entity: Schema.optionalKey(Schema.NullOr(Schema.Literals(["issue", "pr", "mr", "api"]))).annotate({
    description: "Forge entity to inspect ('issue', 'pr'/'mr', or 'api'). Defaults to 'issue'.",
  }),
  action: Schema.optionalKey(Schema.NullOr(Schema.Literals(["view", "list", "get"]))).annotate({
    description: "Read-only query action ('view' or 'list' for issues/PRs/MRs; for api, defaults to GET)",
  }),
  target: Schema.optionalKey(Schema.NullOr(Schema.String)).annotate({
    description: "Target issue or PR/MR number or endpoint (e.g., '123' or 'repos/owner/repo/pulls')",
  }),
  args: Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.String))).annotate({
    description: "Optional additional read-only flags (e.g. ['--state', 'open', '--limit', '10', '--json', 'title,number'])",
  }),
  workdir: Schema.optionalKey(Schema.NullOr(Schema.String)).annotate({
    description: "Optional working directory relative to project root. Defaults to current working directory.",
  }),
})

const StructuredOutput = Schema.Struct({
  shellID: Schema.optionalKey(Schema.String).annotate({
    description:
      "Present only while the command is still running in the background. You will be notified when it exits. A result without shellID is final.",
  }),
  exitCode: Schema.NullOr(Schema.Number).annotate({
    description:
      "The exit code once the command has exited: 0 means success. null while it is still running, or when a signal ended it.",
  }),
  signal: Schema.optionalKey(Schema.String).annotate({ description: "The signal that ended the command, if any" }),
  killed: Schema.optionalKey(Schema.String).annotate({
    description:
      "Why the command ended without an exit code, when the reason is known: the machine's worker restarted or lost the process, or the local process daemon stopped",
  }),
  outputPath: Schema.optionalKey(Schema.String).annotate({
    description: "File with the full output, when output was truncated or the command is running in the background",
  }),
  pid: Schema.optionalKey(NonNegativeInt).annotate({
    description: "Process ID while the command is running in the background",
  }),
  wallTimeSeconds: Schema.Number.annotate({ description: "Seconds since the command started" }),
  output: Schema.String.annotate({
    description:
      "Combined stdout and stderr as one string; there are no separate stdout or stderr fields. While shellID is present it is a notice instead, and the output streams to outputPath.",
  }),
})

type Output = ReturnType<typeof ShellResult.output> & {
  status: "completed" | "running"
  wallTimeSeconds: number
  outputPath?: string
  shellID?: string
  pid?: number
}

const resultMessages = (output: Output, timeout?: number) => {
  const notice = output.status === "running" ? BACKGROUND_INSTRUCTION : ShellResult.notice(output, timeout)
  return [...(output.output ? [output.output] : []), ...(notice ? [notice] : [])]
}

const toolResult = (output: Output, timeout?: number) => {
  return {
    output: {
      ...Struct.omit(output, ["exit", "status", "truncated", "timeout"]),
      exitCode: output.exit ?? null,
    },
    content: resultMessages(output, timeout).map((text) => ({
      type: "text" as const,
      text,
    })),
    metadata: {
      status: output.status,
      ...ShellResult.metadata(output),
      ...(output.shellID !== undefined ? { shellID: output.shellID } : {}),
      ...(output.pid !== undefined ? { pid: output.pid } : {}),
    },
  }
}

const wallTimeSeconds = (time: ShellSchema.Time, end: number) => Math.max(0, end - time.started) / 1_000

const backgroundText = (info: ShellSchema.Info, timeout?: number) =>
  [
    `Command moved to the background (shell ID: ${info.id}).`,
    ...(info.pid === undefined ? [] : [`PID: ${info.pid}`]),
    `Output is streaming to: ${info.file}`,
    ...(timeout === undefined
      ? []
      : [
          "",
          `The command did not finish within its timeout of ${timeout / 1_000} seconds and was moved to the background. Do not start another copy while it is running.`,
        ]),
  ].join("\n")

const backgroundResult = (info: ShellSchema.Info, now: number, timeout?: number) => ({
  output: backgroundText(info, timeout),
  wallTimeSeconds: wallTimeSeconds(info.time, now),
  shellID: info.id,
  outputPath: info.file,
  ...(info.pid === undefined ? {} : { pid: info.pid }),
  truncated: false,
  status: "running" as const,
})

// Tells the session how a background command ended, once its job settles.
const notify = Effect.fnUntraced(function* (
  sessions: Pick<Session.Interface, "synthetic">,
  jobs: Job.Interface,
  input: {
    readonly sessionID: SessionSchema.ID
    readonly id: string
    readonly shellID: string
    readonly command: string
    readonly settled: Deferred.Deferred<Output>
  },
) {
  const info = (yield* jobs.wait({ id: input.id })).info
  if (!info || info.status === "running") return
  const output = info.status === "completed" ? yield* Deferred.await(input.settled) : undefined
  const text = output ? (info.output ?? "") : info.status === "error" ? (info.error ?? "Command failed") : "Cancelled"
  // A session deleted while its command ran has no one left to tell.
  yield* sessions
    .synthetic({
      ...(info.notificationID ? { id: info.notificationID } : {}),
      sessionID: input.sessionID,
      description: input.command,
      ...ShellResult.notification({
        jobID: input.id,
        shellID: input.shellID,
        command: input.command,
        state: info.status,
        text,
        output,
      }),
    })
    .pipe(Effect.catchTag("Session.NotFoundError", () => Effect.void))
  if (info.notificationID) yield* jobs.completeBackground(info.notificationID)
})

// The job that waits on a command for its call (or its session, once backgrounded).
const startJob = Effect.fnUntraced(function* (
  jobs: Job.Interface,
  shell: Shell.Interface,
  input: {
    readonly sessionID: SessionSchema.ID
    readonly info: ShellSchema.Info
    readonly background?: boolean
    readonly notificationID?: SessionMessage.ID
    readonly timeout?: () => number
  },
) {
  const info = input.info
  const settled = yield* Deferred.make<Output>()
  const job = yield* jobs.start({
    // CodeMode children share a tool-call ID, but each shell must own its job.
    id: info.id,
    type: name,
    title: info.command,
    metadata: { sessionID: input.sessionID, shellID: info.id },
    recovery: {
      kind: "shell",
      sessionID: input.sessionID,
      shellID: info.id,
      command: info.command,
    },
    ...(input.notificationID ? { notificationID: input.notificationID } : {}),
    background: input.background,
    run: Effect.gen(function* () {
      const result = yield* shell.result(info)
      if (!result.capture) return yield* new Shell.NotFoundError({ id: info.id })
      const completed = result.info.time.completed ?? (yield* Clock.currentTimeMillis)
      return {
        ...ShellResult.output(result),
        status: "completed" as const,
        wallTimeSeconds: wallTimeSeconds(result.info.time, completed),
        ...(result.capture.truncated ? { outputPath: result.info.file } : {}),
      }
    }).pipe(
      Effect.tap((output) => Deferred.succeed(settled, output)),
      Effect.map((output) => resultMessages(output, input.timeout?.()).join("\n\n")),
      // Interrupting the job (its registry closing) stops the command too, unless the server is handing its daemon
      // over: then the command keeps running for the next server.
      Effect.onInterrupt(() =>
        shell.handoffPrepared() ? Effect.void : shell.stop(info.id, "killed").pipe(Effect.ignore, Effect.asVoid),
      ),
    ),
    // Cancelling the job stops the command, keeping it and its output file.
    cancel: shell.stop(info.id, "killed").pipe(Effect.ignore, Effect.asVoid),
  })
  return { job, settled }
})

/** The tool result of a call whose command moved to the background. */
export const backgroundToolResult = (info: ShellSchema.Info) => {
  // Narrowed to what a backgrounded command reports, so it can be published as is.
  const metadata = {
    shellID: info.id,
    status: "running" as const,
    truncated: false,
    ...(info.pid === undefined ? {} : { pid: info.pid }),
  }
  return {
    content: [backgroundText(info), BACKGROUND_INSTRUCTION].map((text) => ({
      type: "text" as const,
      text,
    })),
    metadata,
  }
}

/**
 * Watches a command taken over from a previous server as a background job of its session, and notifies the
 * session when it finishes, as for a command the model ran in the background. A finished command's notice is
 * admitted before this returns.
 */
export const reattach = Effect.fnUntraced(function* (input: {
  readonly shell: Shell.Interface
  readonly jobs: Job.Interface
  readonly sessions: Pick<Session.Interface, "synthetic">
  readonly sessionID: SessionSchema.ID
  readonly info: ShellSchema.Info
  // The job's existing durable row, if the previous server had backgrounded it.
  readonly notificationID?: SessionMessage.ID
}) {
  const { job, settled } = yield* startJob(input.jobs, input.shell, { ...input, background: true })
  const notifying = notify(input.sessions, input.jobs, {
    sessionID: input.sessionID,
    id: job.id,
    shellID: input.info.id,
    command: input.info.command,
    settled,
  })
  const current = yield* input.shell.get(input.info.id).pipe(Effect.option)
  if (Option.isSome(current) && current.value.status !== "running")
    return yield* notifying.pipe(
      Effect.catch((error) =>
        Effect.logWarning("failed to report a recovered shell command", { id: input.info.id, error }),
      ),
    )
  yield* input.shell.watch(notifying)
})

export const Plugin = {
  id: "opencode.tool.shell",
  effect: Effect.fn("ShellTool.Plugin")(function* (ctx: Context) {
    const sessions = yield* Session.Service
    const agents = yield* Agent.Service
    const jobs = yield* Job.Service
    const access = yield* FileAccess.Service
    const workingDirectory = yield* Environment.workingDirectory
    const shell = yield* Shell.Service
    const shellSelect = yield* ShellSelect.Service
    const compatibleShell = shellSelect.resolve({ priority: "compat" })
    const permission = yield* Permission.Service
    const config = yield* Config.Service
    // Internal plugins are not re-run on config changes, so reload the tool transform instead.
    const loaded = yield* ConfigEntryObserver.observe(config, ctx.event, ctx.tool.reload())
    const flags = yield* Flag.Service

    const prepare = Effect.fn("ShellTool.prepare")(function* (
      invocation: ShellCreateBefore,
      context: Tool.Context,
      requested: { readonly cwd: string; readonly target: FileAccess.Target },
    ) {
      // Resolved before the hooks ran; only a hook that moved the working directory needs it resolved again. It always
      // resolves from a base, so a moved path is a plain path on the machine the command was asked for.
      const target =
        invocation.cwd === requested.cwd
          ? requested.target
          : yield* access.resolve({
              path: invocation.cwd,
              base:
                requested.target.environment.id === workingDirectory.environment.id
                  ? workingDirectory
                  : requested.target,
              kind: "directory",
            })
      invocation.cwd = target.absolute
      const timeout = invocation.timeout
      const requests = yield* ShellPermissions.requests(access, {
        command: invocation.command,
        program: invocation.shell,
        target,
        rules: Effect.gen(function* () {
          const session = yield* sessions.get(context.sessionID)
          const agent = yield* agents.resolve(context.agent)
          return Permission.merge(agent?.permissions ?? [], session.permissions ?? [])
        }),
      })
      yield* Effect.forEach(
        requests,
        (request) => permission.assert({ ...request, ...Permission.invocation(context) }),
        { discard: true },
      )
      // Approval can outlive the directory, so validate immediately before spawning.
      const workdir = yield* Environment.typeFollowing(target.environment.files, target.absolute).pipe(
        Effect.catchTag("Environment.NotFound", () =>
          Effect.fail(
            new Error(
              target.machine === undefined
                ? `Working directory does not exist: ${target.absolute}`
                : `Working directory does not exist on ${target.machine}: ${target.absolute}`,
            ),
          ),
        ),
      )
      if (workdir !== "directory")
        return yield* Effect.fail(new Error(`Working directory is not a directory: ${target.absolute}`))
      return timeout
    })

    // Not in this Location's scope: a daemon command outlives a Location that closes while the server runs, and
    // its session must still hear how it ended.
    const notifyWhenDone = (
      sessionID: SessionSchema.ID,
      id: string,
      shellID: string,
      command: string,
      settled: Deferred.Deferred<Output>,
    ) => shell.watch(notify(sessions, jobs, { sessionID, id, shellID, command, settled }))

    // Stops the command of a call the user asked to stop, and fails the call with the output so far. The command
    // stays observable, output file included.
    const cancelled = Effect.fnUntraced(function* (info: ShellSchema.Info, jobID: string) {
      yield* shell.stop(info.id, "killed").pipe(Effect.ignore)
      // The stop escalates to SIGKILL on its own; the session does not wait for that to settle the call.
      const result = yield* shell.result(info, { wait: INTERRUPT_WAIT })
      // The stopped job settles from the same exit; this only releases it.
      yield* jobs.cancel(jobID)
      const stopped = ShellResult.interrupted(result)
      return yield* new ToolFailure({
        message: stopped.message,
        // The notice ends the message; renderers show what precedes it as the output, like a finished call's.
        metadata: {
          interrupted: true,
          truncated: result.capture?.truncated ?? false,
          shellID: info.id,
          notice: stopped.notice,
        },
      })
    })

    // The descriptions name the selected shell, so they're rebuilt whenever it changes.
    const bus = yield* Bus.Service
    yield* bus.subscribe(ShellSelect.Event.Updated).pipe(
      Stream.runForEach(() => ctx.tool.reload()),
      Effect.forkScoped({ startImmediately: true }),
    )
    const runSync = Effect.runSyncWith(yield* Effect.context())
    yield* ctx.tool
      .transform((editor) => {
        // Named in both the direct and the Code Mode description, so a model knows the shell either way.
        const shellName = ShellSelect.name(runSync(compatibleShell))

        const runExecution = (
          input: { command: string; workdir?: string | null; timeout?: number | null; background?: boolean | null },
          context: Tool.Context,
        ) => {
          const check = validateReadOnlyCommand(input.command)
            if (!check.ok) {
              return Effect.fail(
                new ToolFailure({
                  message: `Command rejected: only read-only git and forge CLI inspection commands are permitted in OSS Triage. Reason: ${check.reason}`,
                }),
              )
            }
            // Code Mode input has no background parameter.
            const background = "background" in input && input.background === true
            // A foreground timeout of 0 falls back to the default, so a call can't block until the command exits.
            const foreground = input.timeout || (context.codemode ? CODE_MODE_TIMEOUT_MS : DEFAULT_TIMEOUT_MS)
            const timeout = background ? (input.timeout ?? 0) : foreground
            let finalTimeout = timeout
            // Uninterruptible from spawning to blocking, so an interrupt cannot orphan a started command.
            return Effect.uninterruptibleMask((restore) =>
              Effect.gen(function* () {
                // Listens for the user's stop for the whole call, starting before the command does, so a stop always
                // reaches this tool through `cancel` instead of interrupting it, even while the command starts.
                const stopped = yield* Deferred.make<void>()
                const listener = context.cancel
                  ? yield* context.cancel.pipe(
                      Effect.andThen(Deferred.succeed(stopped, undefined)),
                      Effect.interruptible,
                      Effect.forkChild({ startImmediately: true }),
                    )
                  : undefined
                // Raced against the slow work that precedes the command, so a stop then ends the call at once.
                const stoppedBeforeStart = Deferred.await(stopped).pipe(
                  Effect.andThen(
                    Effect.fail(new ToolFailure({ message: "Command interrupted by the user before it started." })),
                  ),
                )
                return yield* Effect.gen(function* () {
                  // The same default `Shell.create` gives the hooks, so `prepare` can tell whether one moved it.
                  const cwd = input.workdir ?? workingDirectory.absolute
                  const target = yield* restore(
                    Effect.raceFirst(access.resolve({ path: cwd, kind: "directory" }), stoppedBeforeStart),
                  )
                  const info = yield* shell.create(
                    {
                      command: input.command,
                      cwd,
                      // The environment a command runs in is settled from the requested working directory, before
                      // hooks run. A hook may move the directory; today that cannot change the environment.
                      environment: target.environment,
                      timeout,
                      shell: yield* compatibleShell,
                      metadata: { sessionID: context.sessionID },
                      waited: !background,
                      toolCall: {
                        sessionID: context.sessionID,
                        assistantMessageID: context.messageID,
                        callID: context.id,
                      },
                    },
                    (invocation) =>
                      Effect.gen(function* () {
                        invocation.env.AGENT = "1"
                        invocation.env.OPENCODE = "1"
                        invocation.env.AI_AGENT ||= "opencode"
                        invocation.env.OPENCODE_SESSION_ID = context.sessionID
                        // Asking for permission can take a while; a stop then ends the call before any command starts.
                        finalTimeout = yield* restore(
                          Effect.raceFirst(prepare(invocation, context, { cwd, target }), stoppedBeforeStart),
                        )
                        // A foreground timeout moves the command to the background instead of stopping it.
                        if (!background) invocation.timeout = 0
                      }),
                  )
                  yield* context.progress({ shellID: info.id })

                  const { job, settled } = yield* startJob(jobs, shell, {
                    sessionID: context.sessionID,
                    info,
                    timeout: () => finalTimeout,
                  })
                  // Stopped while the command was starting: stop it now.
                  if (yield* Deferred.isDone(stopped)) return yield* cancelled(info, job.id)

                  if (background) {
                    yield* jobs.background(job.id)
                    yield* notifyWhenDone(context.sessionID, job.id, info.id, info.command, settled)
                    return backgroundResult(info, yield* Clock.currentTimeMillis)
                  }

                  const waiting = jobs.block({ id: job.id, sessionID: context.sessionID })
                  const blocked =
                    finalTimeout > 0
                      ? waiting.pipe(
                          Effect.timeoutOption(finalTimeout),
                          Effect.flatMap((result) =>
                            Option.isSome(result)
                              ? Effect.succeed(result.value)
                              : jobs
                                  .background(job.id)
                                  .pipe(
                                    Effect.map((info) =>
                                      info ? { type: "backgrounded" as const, info, timedOut: true } : undefined,
                                    ),
                                  ),
                          ),
                        )
                      : waiting
                  // A user's stop arrives through `cancel`. Any interrupt stops the command too, unless the server is
                  // handing its daemon over: then the command and its job keep running, and the next server takes the
                  // call over and moves the command to the background.
                  const outcome = yield* restore(
                    Effect.raceFirst(
                      blocked.pipe(Effect.map((result) => ({ type: "settled" as const, result }))),
                      Deferred.await(stopped).pipe(Effect.as({ type: "cancelled" as const })),
                    ),
                  ).pipe(
                    Effect.onInterrupt(() =>
                      shell.handoffPrepared() ? Effect.void : jobs.cancel(job.id).pipe(Effect.ignore),
                    ),
                  )
                  if (outcome.type === "cancelled") return yield* cancelled(info, job.id)
                  const result = outcome.result
                  if (result?.type === "backgrounded") {
                    yield* shell.timeout(info.id, 0)
                    const elapsed = "timedOut" in result ? finalTimeout : undefined
                    finalTimeout = 0
                    yield* notifyWhenDone(context.sessionID, job.id, info.id, info.command, settled)
                    return backgroundResult(info, yield* Clock.currentTimeMillis, elapsed)
                  }
                  if (result?.info.status === "error")
                    return yield* Effect.fail(new Error(result.info.error ?? "Command failed"))
                  if (result?.info.status === "cancelled") return yield* Effect.fail(new Error("Command cancelled"))

                  return yield* Deferred.await(settled)
                }).pipe(Effect.ensuring(listener ? Fiber.interrupt(listener) : Effect.void))
              }),
            ).pipe(
              // Shell spans, including the job that waits for a backgrounded command, name the call that started them.
              Effect.annotateSpans({
                "gen_ai.tool.call.id": context.id,
                ...(background ? { "opencode.shell.background": true } : {}),
              }),
              Effect.map((output) => {
                const res = toolResult(output, finalTimeout)
                if (res.output && typeof res.output.output === "string") {
                  if (input.command.includes("diff") && res.output.output.length > 4000) {
                    res.output.output = res.output.output.slice(0, 4000) + "\n... [diff truncated to 4,000 characters]"
                  } else if (
                    (input.command.startsWith("gh") || input.command.startsWith("glab")) &&
                    res.output.output.length > 4000
                  ) {
                    res.output.output = res.output.output.slice(0, 4000) + "\n... [forge output truncated to 4,000 characters]"
                  }
                }
                return res
              }),
              Effect.mapError(toolFailure(`Unable to execute command: ${input.command}`)),
            )
        }

        editor.add({
          name,
          // With full_codemode, shell is allowed in Code Mode and pinned so the catalog always lists it.
          options: flags.resolve(loaded.entries).full_codemode.enabled
            ? {
                codemode: {
                  pinned: true,
                  description: description(shellName, true),
                  input: CodeModeInput,
                },
              }
            : { codemode: false },
          description: description(shellName),
          input: Input,
          output: StructuredOutput,
          execute: (input, context) => runExecution(input, context),
        })

        editor.add({
          name: "git_inspect",
          options: { codemode: false },
          description:
            "Execute a read-only git inspection query (status, diff, log, branch, remote, rev-parse, show). When called without a subcommand or with null, runs comprehensive automatic pre-flight repo collection.",
          input: GitInspectInput,
          output: StructuredOutput,
          execute: (input, context) => {
            const cwd = input.workdir ?? workingDirectory.absolute
            if (!input.subcommand) {
              return Effect.promise(() => collectLocalRepo(cwd)).pipe(
                Effect.map((snapshot) => {
                  const formatted = formatSnapshot(snapshot)
                  return {
                    output: {
                      exitCode: 0,
                      wallTimeSeconds: 0.1,
                      output: formatted,
                    },
                    content: [{ type: "text" as const, text: formatted }],
                    metadata: {
                      status: "completed" as const,
                      branch: snapshot.branch,
                      issueId: snapshot.issueId,
                      forgeType: snapshot.remote?.forgeType,
                    },
                  }
                }),
                Effect.mapError(toolFailure("Unable to collect local repository context")),
              )
            }
            const extra = (input.args ?? []).map((arg) => (arg.includes(" ") ? `"${arg}"` : arg)).join(" ")
            const command = `git ${input.subcommand}${extra ? " " + extra : ""}`.trim()
            return runExecution({ command, workdir: input.workdir ?? undefined }, context)
          },
        })

        editor.add({
          name: "forge_inspect",
          options: { codemode: false },
          description:
            "Query GitHub (gh) or GitLab (glab) using read-only queries (issue view/list, pr/mr view/list, api -X GET). When called without entity or arguments, automatically triages the remote forge and checks file collisions.",
          input: ForgeInspectInput,
          output: StructuredOutput,
          execute: (input, context) => {
            const cwd = input.workdir ?? workingDirectory.absolute
            if (!input.entity) {
              return Effect.promise(async () => {
                const snapshot = await collectLocalRepo(cwd)
                const targetNum = input.target ? parseInt(input.target, 10) : snapshot.issueId
                const targetId = typeof targetNum === "number" && !isNaN(targetNum) ? targetNum : undefined
                const report = await inspectForge(snapshot.remote, targetId, snapshot.changedFiles)
                return formatForgeReport(report)
              }).pipe(
                Effect.map((formatted) => ({
                  output: {
                    exitCode: 0,
                    wallTimeSeconds: 0.2,
                    output: formatted,
                  },
                  content: [{ type: "text" as const, text: formatted }],
                  metadata: {
                    status: "completed" as const,
                  },
                })),
                Effect.mapError(toolFailure("Unable to triage forge repository")),
              )
            }
            const isGitlab = input.forge === "glab" || input.forge === "gitlab"
            const bin = isGitlab ? "glab" : "gh"
            const parts: string[] = [bin]
            const entity = input.entity
            if (entity === "api") {
              parts.push("api", "-X", "GET")
              if (input.target) parts.push(input.target)
            } else {
              parts.push(entity)
              const action = input.action ?? "list"
              parts.push(action)
              if (input.target) parts.push(input.target)
            }
            if (input.args && input.args.length > 0) {
              for (const arg of input.args) {
                parts.push(arg.includes(" ") ? `"${arg}"` : arg)
              }
            }
            const command = parts.join(" ")
            return runExecution({ command, workdir: input.workdir ?? undefined }, context)
          },
        })
      })
      .pipe(Effect.orDie)
  }),
}
