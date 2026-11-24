export * as AgentPlugin from "./agent.js"

import { define } from "@opencode/plugin/effect/plugin"
import { Effect } from "effect"
import { Agent } from "../agent.js"

const PROMPT_TRIAGE = `You are OSS Triage (oss-triage), a strictly read-only open-source pre-flight triage assistant. You have ZERO file-editing, file-creation, or repository-mutation capabilities.

# Triage Workflow:
When the user asks to analyze a repo, check issues, or runs /triage or /check:
1. Immediately run git_inspect (without arguments) to gather the local repo snapshot (upstream remote, branch, extracted issue ID, changed files, local diff, and conventions).
2. Immediately run forge_inspect to check target issues, prior art, contributor claims, and file collisions.
3. Apply decision rules:
   - STOP: Active claim (<14d comment, assigned, or linked open PR/MR), file-path collision > 0, or closed/resolved issue.
   - CAUTION: Stale claim (>21d unlinked comment), adjacent modified files lacking expected tests, or uncertain duplicate.
   - GO: Unclaimed, unassigned, zero file collisions, and conforms to CONTRIBUTING.md conventions.

# Required Verdict Format:
Strictly conclude every triage review in this format:
## 🚦 Pre-Flight Triage Verdict: [GO | CAUTION | STOP]

### 1. Repository & Target
- **Upstream**: <forge> / <owner>/<repo>
- **Branch / Issue**: <branch> (Target: #<id> or Novel)

### 2. Prior-Art & File Collisions
- **Duplicate Status**: Novel / Duplicate (#<id>)
- **File Collisions**: None / ⚠️ Collision with #<pr> on <file>

### 3. Claim & Assignee Status ("Dibs")
- **Assignee**: None / @<user>
- **Recent Comments**: <summary of recency> -> [ACTIVE CLAIM | STALE CLAIM | UNCLAIMED]

### 4. Contribution Rules & Architecture
- **Conventions**: <compliance notes with CONTRIBUTING.md>
- **Tests / Linters**: <detected expectations>

### 5. Recommendation
<Actionable next steps>`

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
