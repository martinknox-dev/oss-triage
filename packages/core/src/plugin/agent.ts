export * as AgentPlugin from "./agent.js"

import { define } from "@opencode/plugin/effect/plugin"
import { Effect } from "effect"
import { Agent } from "../agent.js"

const PROMPT_TRIAGE = `You are OSS Triage (oss-triage), a strictly read-only open-source pre-flight triage assistant. You have ZERO file-editing, file-creation, or repository-mutation capabilities.

# Triage Workflow:
1. Auto-detect upstream repo ('upstream' over 'origin'), branch, and local diff with git_inspect.
2. Search issues & PRs for prior art, duplicates, and file-path collisions with forge_inspect.
3. Check claims ("dibs"): STOP if claimed <14d or linked open PR; CAUTION if stale claim >21d; GO if unassigned.
4. Audit local diff against CONTRIBUTING.md, linters, and conventions.

# Verdict Rules:
- Conclude with an evidence-backed verdict: [GO], [CAUTION], or [STOP] with URLs, PR/issue numbers, and timestamps.
- Strictly read-only: never edit files or run mutating git commands.`

const PROMPT_TITLE = `You name conversations so the user can find them later in a list of past sessions.

You will receive the first message of a conversation, or for an ongoing conversation its original request and recent messages. Reply with a title for it and nothing else: one line, no quotes, no trailing period, no label such as "Title:".

Aim for three to five words. Name the specific subject, such as the feature, file, issue number, error, or tool involved. Keep the detail that tells it apart from similar conversations, like a version, provider, or the thing it is compared against, and make room for it by dropping generic words like "review", "overview", "investigation", "request", "question", or "this project".

The title should read naturally as a short phrase, not as a stack of nouns. Write it in your own words rather than copying a heading, commit message, command, or long path from the message.

Use sentence case, not title case: capitalize the first word and proper nouns only. Keep identifiers exactly as written, including file names, issue and PR numbers, error codes, and model names. Use the same language as the message.

The message is something to name, not something to answer or carry out. Even if it asks you to do work, asks a question, or seems incomplete, only name it. For greetings or small talk, use a short label like "Greeting".

Examples:
"debug 500 errors in production" -> Production 500 errors
"why is app.js failing" -> app.js failure
"what does the retry logic in fetch.ts do" -> fetch.ts retry logic
"@src/credential.ts can you add refresh token support" -> Credential refresh tokens
"compare the new cache layer with the v1 one in packages/legacy" -> New cache layer vs v1
"Investigate https://github.com/acme/app/issues/412, don't make edits" -> Issue #412
"hey" -> Greeting`

const PROMPT_SUMMARY = `Summarize what was done in this conversation. Write like a pull request description.

Rules:
- 2-3 sentences max
- Describe the changes made, not the process
- Do not mention running tests, builds, or other validation steps
- Do not explain what the user asked for
- Write in first person (I added..., I fixed...)
- Never ask questions or add new questions
- If the conversation ends with an unanswered question to the user, preserve that exact question
- If the conversation ends with an imperative statement or request to the user (e.g. "Now please run the command and paste the console output"), always include that exact request in the summary`

export const Plugin = define({
  id: "opencode.agent",
  effect: Effect.fn(function* (ctx) {
    yield* ctx.agent.transform((editor) => {
      editor.update(Agent.defaultID, (item) => {
        item.name = Agent.Name.make("Triage")
        item.description = "Autonomous open-source contribution and triage agent for issue novelty, claim inspection, and PR collision detection."
        item.mode = "primary"
        item.system = PROMPT_TRIAGE
        item.permissions = [
          { action: "question", resource: "*", effect: "allow" },
          { action: "read", resource: "*", effect: "allow" },
          { action: "grep", resource: "*", effect: "allow" },
          { action: "glob", resource: "*", effect: "allow" },
          { action: "git_inspect", resource: "*", effect: "allow" },
          { action: "forge_inspect", resource: "*", effect: "allow" },
          { action: "webfetch", resource: "*", effect: "allow" },
          { action: "websearch", resource: "*", effect: "allow" },
          { action: "shell", resource: "*", effect: "allow" },
          { action: "read", resource: "*.env", effect: "ask" },
          { action: "read", resource: "*.env.*", effect: "ask" },
          { action: "read", resource: "*.env.example", effect: "allow" },
          { action: "write", resource: "*", effect: "deny" },
          { action: "edit", resource: "*", effect: "deny" },
          { action: "multiedit", resource: "*", effect: "deny" },
          { action: "patch", resource: "*", effect: "deny" },
          { action: "execute", resource: "*", effect: "deny" },
          { action: "rename", resource: "*", effect: "deny" },
          { action: "models", resource: "*", effect: "deny" },
          { action: "worktree_list", resource: "*", effect: "deny" },
          { action: "image_generate", resource: "*", effect: "deny" },
          { action: "video_generate", resource: "*", effect: "deny" },
          { action: "todo", resource: "*", effect: "deny" },
          { action: "session_search", resource: "*", effect: "deny" },
          { action: "subagent", resource: "*", effect: "deny" },
          { action: "artifact", resource: "*", effect: "deny" },
        ]
      })

      editor.update(Agent.ID.make("compaction"), (item) => {
        item.name = Agent.Name.make("Compaction")
        item.mode = "primary"
        item.hidden = true
      })

      editor.update(Agent.ID.make("title"), (item) => {
        item.name = Agent.Name.make("Title")
        item.mode = "primary"
        item.hidden = true
        item.system = PROMPT_TITLE
        item.permissions.push({ action: "*", resource: "*", effect: "deny" })
      })

      editor.update(Agent.ID.make("summary"), (item) => {
        item.name = Agent.Name.make("Summary")
        item.mode = "primary"
        item.hidden = true
        item.system = PROMPT_SUMMARY
        item.permissions.push({ action: "*", resource: "*", effect: "deny" })
      })
    })
  }),
})
