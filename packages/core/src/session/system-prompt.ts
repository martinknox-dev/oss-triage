export * as SessionSystemPrompt from "./system-prompt.js"

import PROMPT from "./runner/prompt/system.txt"

export function make(tools: string[]) {
  return render(PROMPT, tools)
}

export function render(prompt: string, tools: string[]) {
  const instructions: string[] = []
  if (tools.includes("shell")) {
    instructions.push(
      "- Prefer dedicated tools over shell commands; fall back to the shell when a tool cannot do what you need.",
      "- Do not chain shell commands with separators like `echo \"====\";` or `printf '---'`; the output becomes noisy in a way that makes the user's side of the conversation worse.",
    )
  }
  if (tools.includes("git_inspect")) {
    instructions.push(
      "- Use the git_inspect tool for read-only git queries: git status, git diff, git log, git branch, git remote, git rev-parse, and git show.",
    )
  }
  if (tools.includes("forge_inspect")) {
    instructions.push(
      "- Use the forge_inspect tool for read-only forge queries via gh or glab: issue view/list, pr view/list, mr view/list, and api -X GET.",
    )
  }
  return prompt
    .replace("${OSS_TRIAGE_TOOL_GUIDANCE}", instructions.join("\n"))
    .replace("${OPENCODE_TOOL_GUIDANCE}", instructions.join("\n"))
}
