import { describe, expect, test } from "bun:test"
import { validateReadOnlyCommand, GitInspectInput, ForgeInspectInput } from "../src/tool/plugin/shell"
import { PluginInternal } from "../src/plugin/internal"
import { CodeModeBun } from "../src/codemode/bun"
import { SessionSystemPrompt } from "../src/session/system-prompt"
import { ConfigDiscovery } from "../src/config/discovery"
import { Path } from "@opencode/util/global"
import { Schema } from "effect"

describe("Strict Read-Only Enforcement", () => {
  describe("validateReadOnlyCommand allowlist", () => {
    test("allows read-only git subcommands", () => {
      expect(validateReadOnlyCommand("git status").ok).toBe(true)
      expect(validateReadOnlyCommand("git diff").ok).toBe(true)
      expect(validateReadOnlyCommand("git diff --name-only").ok).toBe(true)
      expect(validateReadOnlyCommand("git log -n 5 --oneline").ok).toBe(true)
      expect(validateReadOnlyCommand("git branch -a").ok).toBe(true)
      expect(validateReadOnlyCommand("git remote -v").ok).toBe(true)
      expect(validateReadOnlyCommand("git rev-parse HEAD").ok).toBe(true)
      expect(validateReadOnlyCommand("git show HEAD").ok).toBe(true)
    })

    test("rejects mutating git subcommands", () => {
      expect(validateReadOnlyCommand("git commit -m 'test'").ok).toBe(false)
      expect(validateReadOnlyCommand("git push origin main").ok).toBe(false)
      expect(validateReadOnlyCommand("git checkout main").ok).toBe(false)
      expect(validateReadOnlyCommand("git apply patch.diff").ok).toBe(false)
      expect(validateReadOnlyCommand("git reset --hard HEAD").ok).toBe(false)
      expect(validateReadOnlyCommand("git rebase origin/main").ok).toBe(false)
      expect(validateReadOnlyCommand("git clean -fd").ok).toBe(false)
      expect(validateReadOnlyCommand("git rm test.txt").ok).toBe(false)
      expect(validateReadOnlyCommand("git add .").ok).toBe(false)
      expect(validateReadOnlyCommand("git branch -D feat").ok).toBe(false)
    })

    test("allows read-only gh and glab CLI queries", () => {
      expect(validateReadOnlyCommand("gh issue list").ok).toBe(true)
      expect(validateReadOnlyCommand("gh issue view 42").ok).toBe(true)
      expect(validateReadOnlyCommand("gh pr list --state open").ok).toBe(true)
      expect(validateReadOnlyCommand("gh pr view 100").ok).toBe(true)
      expect(validateReadOnlyCommand("gh api -X GET /repos/owner/repo/pulls").ok).toBe(true)
      expect(validateReadOnlyCommand("glab issue list").ok).toBe(true)
      expect(validateReadOnlyCommand("glab issue view 12").ok).toBe(true)
      expect(validateReadOnlyCommand("glab mr list").ok).toBe(true)
      expect(validateReadOnlyCommand("glab mr view 34").ok).toBe(true)
      expect(validateReadOnlyCommand("glab api -X GET /projects/123/merge_requests").ok).toBe(true)
    })

    test("rejects mutating gh and glab CLI queries", () => {
      expect(validateReadOnlyCommand("gh pr create --title 'WIP'").ok).toBe(false)
      expect(validateReadOnlyCommand("gh pr merge 100").ok).toBe(false)
      expect(validateReadOnlyCommand("gh issue create --title 'Bug'").ok).toBe(false)
      expect(validateReadOnlyCommand("gh issue close 42").ok).toBe(false)
      expect(validateReadOnlyCommand("gh api -X POST /repos/owner/repo/issues").ok).toBe(false)
      expect(validateReadOnlyCommand("glab mr create --title 'Fix'").ok).toBe(false)
    })

    test("rejects shell redirects, pipes, and chaining", () => {
      expect(validateReadOnlyCommand("git diff > patch.diff").ok).toBe(false)
      expect(validateReadOnlyCommand("git status >> log.txt").ok).toBe(false)
      expect(validateReadOnlyCommand("git log | grep error").ok).toBe(false)
      expect(validateReadOnlyCommand("git diff | tee output.txt").ok).toBe(false)
      expect(validateReadOnlyCommand("git status && git diff").ok).toBe(false)
      expect(validateReadOnlyCommand("git status; rm -rf /").ok).toBe(false)
      expect(validateReadOnlyCommand("git log $(whoami)").ok).toBe(false)
      expect(validateReadOnlyCommand("git show `pwd`").ok).toBe(false)
    })

    test("rejects mutating and dangerous binaries", () => {
      expect(validateReadOnlyCommand("rm -rf src/").ok).toBe(false)
      expect(validateReadOnlyCommand("mv a.txt b.txt").ok).toBe(false)
      expect(validateReadOnlyCommand("cp a.txt b.txt").ok).toBe(false)
      expect(validateReadOnlyCommand("bun run build").ok).toBe(false)
      expect(validateReadOnlyCommand("node index.js").ok).toBe(false)
      expect(validateReadOnlyCommand("npm install").ok).toBe(false)
      expect(validateReadOnlyCommand("sed -i 's/foo/bar/g' file.txt").ok).toBe(false)
      expect(validateReadOnlyCommand("python -c 'print(1)'").ok).toBe(false)
      expect(validateReadOnlyCommand("bash -c 'echo pwned'").ok).toBe(false)
    })
  })

  describe("Internal Plugin Registry Read-Only Audit", () => {
    test("file-mutation plugins are completely absent from internal plugins", () => {
      const allIds = [
        ...PluginInternal.plugins.pre.map((p) => p.id),
        ...PluginInternal.plugins.post.map((p) => p.id),
      ]

      // Ensure write, edit, patch, artifact, and todo mutation tools are absent
      expect(allIds).not.toContain("opencode.tool.write")
      expect(allIds).not.toContain("opencode.tool.edit")
      expect(allIds).not.toContain("opencode.tool.patch")
      expect(allIds).not.toContain("opencode.tool.artifact")
      expect(allIds).not.toContain("opencode.tool.todo")
      expect(allIds).not.toContain("opencode.tool.automation")

      // Ensure read-only tools are present
      expect(allIds).toContain("opencode.tool.read")
      expect(allIds).toContain("opencode.tool.glob")
      expect(allIds).toContain("opencode.tool.grep")
      expect(allIds).toContain("opencode.tool.shell")
      expect(allIds).toContain("opencode.tool.websearch")
    })

    test("Bun.write in CodeMode is strictly disabled and throws", () => {
      const bunGlobal = CodeModeBun.extension.globals?.Bun as any
      expect(bunGlobal).toBeDefined()
      expect(() => bunGlobal.write("test.txt", "content")).toThrow(/Bun\.write is strictly disabled/)
    })
  })

  describe("OSS Triage Rebrand & System Prompt Verification", () => {
    test("SessionSystemPrompt correctly renders read-only guidance without branding leaks", () => {
      const rendered = SessionSystemPrompt.make(["read", "git_inspect", "forge_inspect", "shell"])
      expect(rendered).toContain("OSS Triage")
      expect(rendered).toContain("git_inspect")
      expect(rendered).toContain("forge_inspect")
      expect(rendered).not.toContain("${OSS_TRIAGE_TOOL_GUIDANCE}")
      expect(rendered).not.toContain("${OPENCODE_TOOL_GUIDANCE}")
      expect(rendered).not.toContain("Use the write tool")
      expect(rendered).not.toContain("Use the edit tool")
    })

    test("Config discovery specifies oss-triage.json as primary config and system dir", () => {
      expect(ConfigDiscovery.names[0]).toBe("oss-triage.json")
      expect(ConfigDiscovery.names[1]).toBe("oss-triage.jsonc")
      expect(ConfigDiscovery.systemDirectory("linux")).toContain("oss-triage")
      expect(ConfigDiscovery.systemDirectory("darwin")).toContain("oss-triage")
      expect(ConfigDiscovery.systemDirectory("win32")).toContain("oss-triage")
    })

    test("Global path uses oss-triage application namespace", () => {
      expect(Path.config).toContain("oss-triage")
    })
  })

  describe("Tool Schemas and Parameter Nullability", () => {
    test("GitInspectInput accepts null or omitted workdir, args, and subcommand", () => {
      const decoded1 = Schema.decodeUnknownSync(GitInspectInput)({ workdir: null })
      expect(decoded1.workdir).toBeNull()
      const decoded2 = Schema.decodeUnknownSync(GitInspectInput)({})
      expect(decoded2.workdir).toBeUndefined()
      const decoded3 = Schema.decodeUnknownSync(GitInspectInput)({ subcommand: null, workdir: null, args: null })
      expect(decoded3.subcommand).toBeNull()
      expect(decoded3.workdir).toBeNull()
    })

    test("ForgeInspectInput accepts null or omitted parameters", () => {
      const decoded = Schema.decodeUnknownSync(ForgeInspectInput)({
        forge: null,
        entity: null,
        action: null,
        target: null,
        args: null,
        workdir: null,
      })
      expect(decoded.workdir).toBeNull()
      expect(decoded.entity).toBeNull()
      expect(decoded.forge).toBeNull()
    })
  })
})
