# OSS Triage

> Autonomous Open-Source Contribution & Triage Agent

OSS Triage is an intelligent, terminal-native AI agent designed to help open-source contributors and maintainers find work, prevent duplicated effort, and verify issues before writing code.

---

## Key Capabilities

1. **Duplicate & Prior-Art Detection**: Searches existing issues, PRs, and discussion threads to identify if an idea, bug, or feature request already exists.
2. **Informal Claim & Availability Inspector**: Inspects unassigned issues and reads discussion comments to catch informal claims ("I'm working on this", "Taking a look", draft PR links) so contributors only adopt genuinely available tasks.
3. **Multi-Provider Engine**: Native streaming agent loop supporting Groq, OpenAI, Anthropic, SiliconFlow, Ollama, and more.
4. **Read-Only Analytical Guardrails**: Strictly non-destructive. Designed for triage, architectural inspection, and task verification without altering codebase files.
5. **Interactive Terminal Console**: Built on OpenTUI with command autocompletion, real-time streaming, and customizable themes.

---

## Quick Start

### Prerequisites
- [Bun](https://bun.sh/) (v1.4+)

### Installation & Launch

```bash
# Clone the repository
git clone https://github.com/martinknox-dev/oss-triage.git
cd oss-triage

# Install dependencies
bun install

# Run the interactive agent
bun run dev
```

### Slash Commands
- `/models`: Switch LLM providers and models dynamically
- `/connect`: Configure provider API keys and credentials
- `/variants`: Adjust reasoning effort and model parameters
- `/check`: Run comprehensive issue and claim triage
- `/clear`: Clear current chat session
- `/new`: Start a fresh triage session
- `/diff`: Review git repository differences
- `/themes`: Change console color palette
- `/help`: Display command menu
- `/exit`: Exit the application

---

## License
MIT
