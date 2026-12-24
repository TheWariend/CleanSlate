# CleanSlate CLI

CleanSlate is the terminal surface for the same native agent engine and tool
registry used by the CleanSlate IDE. It runs directly against a repository
without building or launching the VS Code fork.

The engine is [`@cleanslate/sdk`](../cleanslate-sdk), and the CLI uses its tool registry —
the same set the editor has, not a reduced subset:

| Group | Count | Examples |
| --- | --- | --- |
| Discovery | 12 | read, grep, semantic and codebase search, lints, references |
| Browser | 26 | open, click, fill, screenshot, diagnostics, tabs, annotations |
| System | 12 | skills, MCP, sub-agents, todos, questions, artifacts, PR metadata |
| Edit | 4 | `apply_edit`, `multi_file_replace`, `write_file`, history rewind |
| Execution | 4 | foreground and background commands |
| Symbols, context, creation | 5 | definitions, symbols, undo, open files, bulk create |

Editing and command execution pass through an approval gate that **refuses by
default** — see [Permissions](#interactive-use).

> **Current release: 1.2.0.**

## Install

```sh
npm install -g @cleanslate/cli
```

Then, in any repository:

```sh
cleanslate "fix the failing test in math.js"
```

Or without installing:

```sh
npx @cleanslate/cli "fix the failing test in math.js"
```

Node 20 or later. On first run it walks you through provider setup; `cleanslate
--doctor` checks the result.

## Install from this checkout

Build and link it once:

```sh
cd packages/cleanslate-cli
npm install
npm run build
npm link
```

Then, from any repository, run:

```sh
cleanslate
```

The first launch opens provider setup inside the TUI. CleanSlate remembers the
provider, model, reasoning level, permission mode, and endpoint settings.
Provider credentials are stored globally in `~/.cleanslate/auth.json` with
owner-only (`0600`) permissions, independently of workspaces and sessions.
Legacy macOS Keychain credentials are migrated on first use. Run
`cleanslate --setup` whenever you want to reconnect or change provider
credentials.

Use `cleanslate --auth-list`, `cleanslate --logout`, and
`cleanslate --doctor` without opening the TUI for credential and installation
maintenance.

After provider connection, setup loads that provider's available models and
opens a terminal picker. A manual model-ID fallback remains for
custom endpoints that do not expose a model catalog. Azure alone asks for a
resource deployment name because Azure inference routes requests through
deployments rather than public model IDs.

Choose **CleanSlate** to sign in with your TheWariend account and use the same
managed models and entitlements as the IDE. CleanSlate opens the existing
TheWariend sign-in page in the system browser and completes a one-time device
authorization. Your password never passes through the CLI; the returned session
token is kept in the same owner-only global auth file as provider API keys.

Common provider examples:

```sh
ANTHROPIC_API_KEY=... cleanslate -p anthropic -m claude-sonnet-4-5
GOOGLE_API_KEY=... cleanslate -p gemini -m gemini-2.5-pro
OPENROUTER_API_KEY=... cleanslate -p openrouter -m openai/gpt-5.4
AZURE_OPENAI_API_KEY=... cleanslate -p azure -m my-deployment \
  --azure-endpoint https://example.openai.azure.com
AWS_PROFILE=my-profile cleanslate -p bedrock -m model-id --aws-region us-east-1
```

Provider/model availability changes over time; use the IDs enabled for your
account.

Semantic search uses the SDK's embeddings indexer. OpenAI and Gemini sessions
reuse the active provider credential with `text-embedding-3-small` and
`gemini-embedding-001` respectively. Other chat providers can opt into a
separate verified embeddings endpoint without changing the saved chat setup:

```sh
CLEANSLATE_EMBEDDING_PROVIDER=openai \
CLEANSLATE_EMBEDDING_MODEL=text-embedding-3-small \
CLEANSLATE_EMBEDDING_API_KEY=... \
CLEANSLATE_EMBEDDING_BASE_URL=https://api.openai.com/v1 \
cleanslate
```

Azure additionally requires `AZURE_OPENAI_EMBEDDING_ENDPOINT` and
`AZURE_OPENAI_EMBEDDING_DEPLOYMENT`. CleanSlate does not assume that a chat
endpoint supports embeddings; RAG stays disabled until an embedding-capable
provider is configured.

## Interactive use

Run `cleanslate` in a terminal to open the TUI. Useful commands:

- `/setup` — change provider, credentials, and model without leaving the TUI
- `/new` — start a clean session
- `/sessions` — browse and resume workspace sessions
- `/resume <id>` — resume a specific session
- `/delete-session <id>` — delete an inactive saved session
- `/models` — fetch and select a provider model
- `/model <id>` — switch directly to a model
- `/provider <name> <model>` — switch provider and model using environment credentials
- `/reasoning <level>` — change reasoning effort without restarting
- `/permissions read-only|default|full` — choose the host-enforced tool policy
- `/rules` — list, add or remove the commands this project always allows or blocks
- `/plan <task>` — run one turn with write tools filtered
- `Shift+Tab` — enter or leave plan mode
- `/fix`, `/explain`, `/test`, `/rewrite`, `/doc`, `/review`, `/optimize`,
  `/scaffold`, `/migrate` — the IDE agent’s task-specific slash commands
- `/clear` — clear the visible transcript
- `/context` — inspect loaded project instructions and context usage
- `/changes` — inspect the Git branch and working tree
- `/workers` — browse workers and open their live transcripts; Ctrl+W also opens this view during a turn. Enter opens the selected worker, Esc goes back, and x cancels the selected worker.
- `/workers cancel <number>` — cancel a worker using its number in the worker list.
- `/usage` — show managed plan limits, reset times, and usage credits for the signed-in CleanSlate account.
- `/worktrees` — list the Git worktrees agents worked in, with their branch and changes. Add `review`, `merge`, `resolve` or `discard` and a number to act on one.
- `/diff` — open the colored diff viewer for current changes and individual agent turns
- `/doctor` — validate the CLI, provider, workspace, Git, and MCP configuration
- `/logout` — remove the active provider credential
- `/exit` — save and quit

You can keep typing while the agent works. Enter queues the message, and queued
messages are sent in order when the turn finishes. Commands queue too, except
`/workers`, which runs right away. Press the up arrow to select a queued message: Enter edits it, `s` sends it to the running
agent at its next step, and `x` removes it. Stopping a turn pauses the queue and
keeps it with the session. `s` sends the selected message and resumes the queue.

Use Page Up and Page Down for transcript scrollback. Escape cancels the active
turn. Ctrl-O toggles the detailed tool-activity viewer; the normal transcript
keeps consecutive calls in a compact summary. Ctrl-C exits when idle.

In the diff viewer, use Left/Right to move between current changes and agent
turns, Up/Down to select files, `j`/`k` or Page Up/Page Down to scroll, and
Escape to return to the conversation.

Successful edit tools leave a compact colored diff preview directly in the
conversation with minimal added/removed line counts. Larger previews are
truncated with a `/diff` hint for full review.

Typing `/` opens the searchable command palette. Use the arrow keys to select a
command and Enter to insert it.

The interactive agent uses the terminal's alternate screen, so redraws and
provider setup replace the current view instead of accumulating in scrollback.

Sessions are isolated by workspace and stored under
`~/.cleanslate/sessions/`. They include the native provider/tool transcript, so
resuming does not flatten or reconstruct tool calls.

At session start CleanSlate deterministically loads project instructions from
`AGENTS.md`, `CLAUDE.md`, and `.cleanslate/instructions.md` when present.
Mention a text file inside the workspace as `@path/to/file` to attach its
contents to that turn. Mention PNG, JPEG, WebP, or GIF files the same way to
send them as native multimodal image parts. Attachments are
workspace-contained and size-bounded.

## One-shot and automation

Use `--no-tui` for streaming, script-friendly execution:

```sh
cleanslate --no-tui -C /path/to/repo "fix the failing tests"
cleanslate --no-tui --permission-mode read-only "audit the repository"
cleanslate --no-tui --permission-mode full "run the tests and fix failures"
cleanslate --json --permission-mode read-only "inspect the project"
cleanslate --no-tui --resume "continue the refactor"
cleanslate --list-sessions -C /path/to/repo
cleanslate --delete-session <id> -C /path/to/repo
```

`--json` emits one JSON object per stream event for scripts and higher-level
clients while preserving the same session, permission, and tool semantics as
the interactive surface.

In default mode, commands that only read the project, such as `ls` or
`git status`, run without a prompt. Everything else asks first and says why:
deleting files, force-pushing, reaching outside the project, and any command
CleanSlate cannot classify. Every part of a chained command is checked.

At the prompt, `y` allows the command once, `a` (in the TUI) allows that exact
command for the current session, `p` always allows it in this project, `b` always blocks it
in this project, and `n` refuses. `p` and `b` appear only when a rule can
describe the command exactly.

Read-only mode blocks mutations and all shell commands, including ones that only
read. Full mode permits commands without prompts, except ones your block rules
stop or cannot check. Non-interactive default-mode stdin refuses command
prompts, but still runs commands that only read or that a rule allows.

### Project rules

Use `/rules` to manage the rules for the open project:

```text
/rules
/rules allow npm test
/rules allow npm run lint *
/rules block git push
/rules remove git push
```

An allow rule matches that exact command; end it with ` *` to accept any
further arguments. A block rule always covers further arguments, wins over
allow rules, and applies in full mode too. Rules are stored in
`~/.cleanslate/permissions.json`, not in the repository, and are shared with the
desktop app.

These checks reduce prompts and catch mistakes. They are not a sandbox.

## Browser, web, and MCP

The CLI browser tools launch installed Chrome through Playwright. To use a
different browser:

```sh
CLEANSLATE_BROWSER_EXECUTABLE=/path/to/chrome cleanslate
```

If Chrome is not installed, install Playwright Chromium with
`npx playwright install chromium`.

Web search uses a configured SearXNG endpoint first and can fall back to the
agent's anonymous hosted MCP search providers. Web fetch rejects localhost,
private IPs, embedded credentials, oversized responses, and unsafe redirects.

Put stdio MCP servers in the workspace's `.mcp.json`:

```json
{
  "mcpServers": {
    "example": {
      "command": "node",
      "args": ["./tools/example-mcp.js"],
      "env": {
        "EXAMPLE_TOKEN": "..."
      }
    }
  }
}
```

Mutating or open-world MCP tools use the same fail-safe approval path as shell
commands.
