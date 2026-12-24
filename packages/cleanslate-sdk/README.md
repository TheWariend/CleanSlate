# @cleanslate/sdk

The Slate agent runtime: execution loop, tool protocol, edit engine and Node
host. It is the engine behind [CleanSlate](https://github.com/TheWariend/CleanSlate)
— the same code drives the editor and the terminal.

It has no editor dependency. A surface supplies host capabilities; the runtime
drives the loop.

> **Current release: 1.4.0.**

## Install

```bash
npm install @cleanslate/sdk
```

Node 20 or later.

## Progress updates

While it works, the agent tells the user in its own words what it is about to do
and what it found. These messages arrive as ordinary `chat_text` parts between
tool calls, streamed as the model writes them, so a host that renders
`chat_text` needs no extra code. If the model makes five tool-calling turns in a
row without writing anything, the runtime reminds it to say something.

The updates cost some output tokens. Pass `progressUpdates: false` to
`CleanSlateNodeAgentRuntime` for runs nobody watches. Child agents always run
with it off. Chat mode is unaffected.

## Chat mode

`CleanSlateNodeAgentRuntime.chat(message, signal?)` runs a conversational turn
through the shared streaming loop. It keeps conversation history, attachments,
provider configuration, cancellation, context compaction, and extension hooks.
Use `run()` for the existing agent behavior and `plan()` for planning.

```ts
for await (const part of runtime.chat('Explain this project.')) {
  if (part.type === 'chat_text') process.stdout.write(part.content);
}

// The host explicitly selects agent behavior when the user wants work done.
for await (const part of runtime.run('Implement the change we discussed.')) {
  // Render the same stream contract.
}
```

Chat answers and asks questions in ordinary assistant text. It exposes only the
configured native read/search tools, including web search and retrieval; edits,
commands, browser operations, connected-service actions, delegation, and plan or
artifact submission are blocked before execution, even if a model calls them.
Pass `tools: []` when constructing the runtime for conversation without tools.
Custom tools are excluded unless the host marks them `readOnly: true`; this is a
trusted host assertion, not a sandbox for custom code. Native action tools cannot
be opted in by setting that flag. Host permission checks still apply.

Chat streams assistant turns with `phase: 'CHAT'` and emits `task_complete` after
a non-empty assistant reply, without claiming implementation or verification.
Snapshots retain the transcript and `agent.mode: 'Chat'`; the host selects
`chat()`, `run()`, or `plan()` on every turn. Chat never switches itself into agent
mode. Extensions observe Chat through the `chat` entry point.

Hosts using `CleanSlateQueryRunner` or `CleanSlateExecutionQueryEngine` directly
select Chat with `runOptions.interactionMode: 'chat'` and compose its prompt using
`composePrompt({ mode: 'Chat' })`. The default interaction mode remains `agent`.

## Agent extensions

Hosts can register trusted, in-process extensions without rebuilding CleanSlate. The stable v1 contract supports task-context contribution and ordered observation of runtime stream parts.

```ts
import { CleanSlateNodeAgentRuntime } from '@cleanslate/sdk/node';

const runtime = new CleanSlateNodeAgentRuntime({
  rootPath: process.cwd(),
  configuration,
  extensions: [{
    apiVersion: 1,
    id: 'memory.example',
    permissions: ['context:read', 'stream:read'],
    provideContext: run => `Memory for: ${run.task}`,
    onStreamPart: (_run, part) => observe(part),
  }],
  extensionHostOptions: {
    grantedPermissions: {
      'memory.example': ['context:read', 'stream:read'],
    },
    onError: event => console.warn(event.extensionId, event.hook),
  },
});
```

Permissions are deny-by-default and require both extension declaration and a host grant. `context:read` permits `provideContext`; `stream:read` permits lifecycle and stream hooks. Hooks run in registration order, extension failures are isolated from the agent, and every started run ends exactly once with `completed`, `cancelled`, or `failed`. Extensions are trusted code in the host process; this API is a capability boundary, not a process sandbox. Future incompatible contracts will use a different `apiVersion`.

## External agents over ACP

The workspace version exposes portable contracts and conversation handoff through
`@cleanslate/sdk/acp`, and the local process runtime through
`@cleanslate/sdk/node/acp`. The Node runtime discovers installed agents, persists
custom registrations, manages sessions and permissions, streams responses, and
reads model and control choices advertised by each agent.

```ts
import { ExternalAgentService } from '@cleanslate/sdk/node/acp';

const agents = new ExternalAgentService();
const available = agents.listAgents().filter(agent => agent.available);
const selected = available[0];
if (!selected) throw new Error('Install or register an ACP agent first.');
const subscription = agents.onDidEmitEvent(event => console.log(event));
try {
  await agents.startSession({
    cleanSlateSessionId: 'my-chat',
    config: { transport: 'acp', agentId: selected.id },
    cwd: process.cwd(),
  });
  await agents.prompt({ cleanSlateSessionId: 'my-chat', prompt: 'Explain this project.' });
} finally {
  await agents.closeSession('my-chat');
  subscription.dispose();
  agents.dispose();
}
```

Hosts handle permission events with `respondToPermission`, and render their own
pickers, logos, and transcripts. Agent executables and optional ACP adapters must
be installed by the host; this SDK does not install them automatically. Hosts
that bundle adapters can supply a module resolver to `ExternalAgentRegistry` and
are responsible for satisfying the adapter, agent, authentication, and trademark
terms that apply to their distribution.
Usage windows are optional; unsupported account usage is reported explicitly.

## What is in it

- **The execution loop** — turn management, budgets, an evidence ledger, and the
  completion boundary that decides when a task is actually finished.
- Tools for file editing, search, commands, browsing, and host integrations, listed below.
- **The edit engine** — exact-string matching with anchors, version guards and
  atomic multi-file application.
- **A Node host** — filesystem-backed text models and child-process commands, so
  the runtime works with no editor present.

## The tools

`ALL_TOOLS` exports 63 tools. Availability depends on what the host provides —
a surface with no browser has no browser tools.

| Group | Count | Tools |
| --- | --- | --- |
| Discovery | 12 | `read_file`, `read_file_range`, `semantic_search`, `search_workspace`, `search_codebase`, `find_by_name`, `grep_search`, `web_search`, `web_fetch`, `list_dir`, `read_lints`, `find_references` |
| Browser | 26 | `browser_open`, `browser_snapshot`, `browser_click`, `browser_fill`, `browser_type`, `browser_key`, `browser_scroll`, `browser_screenshot`, `browser_diagnostics`, tab and annotation control, … |
| System | 12 | `spawn_worker`, `wait_worker`, `list_workers`, `cancel_worker`, `list_skills`, `mcp_list_tools`, `mcp_call_tool`, `read_reference`, `update_todo`, `ask_question`, `submit_artifact`, `prepare_pull_request` |
| Edit | 4 | `apply_edit`, `multi_file_replace`, `write_file`, `file_history_rewind` |
| Execution | 4 | `execute_command`, `start_background_command`, `read_background_command`, `stop_background_command` |
| Symbols | 3 | `read_symbols`, `get_definitions`, `undo_edit` |
| Context | 1 | `get_open_files` |
| Creation | 1 | `create_multiple_files` |

```js
import { ALL_TOOLS, getToolByName } from '@cleanslate/sdk';

ALL_TOOLS.length;                  // 63
getToolByName('multi_file_replace');
```

Every command-running tool passes through the host's approval gate first, which
refuses by default.

### Child agents

`spawn_worker` is backed by `CleanSlateAgentCoordinator`. It starts a child in
the background and returns its ID immediately. `wait_worker`, `list_workers`
and `cancel_worker` observe or control that child separately, so the parent can
continue work or start other children in parallel. The coordinator owns child
identity, lifecycle, cancellation and concurrency; a host only supplies the
function that runs one child.

`CleanSlateNodeAgentRuntime` hosts that pass `worktrees: new CleanSlateNodeWorktrees()`
also offer `isolation: "worktree"` on `spawn_worker`. Other hosts expose it with
`spawnIsolatedWorkerTool` and the coordinator's `worktrees` option. That child works in its own Git
worktree and branch, so parallel children can edit the same file. Its changes
stay on that branch until they are merged. A merge that would conflict leaves
the main folder unchanged and returns the conflicting files. Removing a worktree
that holds uncommitted or ignored files, or commits that exist nowhere else,
returns `removed: false` unless `discardUnsaved` is set.
Outside a Git repository the child shares the folder as before.

In the IDE, the existing Side Chat tab is the worker conversation surface. It
shows the delegated prompt as the user turn and streams the child agent's reply
into the following assistant turn without adding a new panel or creating a
sidebar/history conversation. The SDK coordinator stays UI-agnostic; other
hosts can project the same lifecycle events however they choose.

```js
import { CleanSlateAgentCoordinator } from '@cleanslate/sdk';

const agents = new CleanSlateAgentCoordinator(async (request, child) => {
  child.emitProgress('Inspecting the requested scope');
  return runIsolatedAgent(request.prompt, child.signal);
});

agents.onDidChangeAgent(({ type, agent }) => {
  console.log(type, agent.id, agent.status);
});
```

`CleanSlateNodeAgentRuntime` wires this automatically. Use `listChildAgents()`,
`cancelChildAgent(id)` and `onAgentEvent` to build a terminal or web UI around it.

### Side conversations

`CleanSlateConversationBranchService` stores an explicit conversation tree. A
side chat has its own message list and a `parentId`; hosts choose whether to
start empty or inherit the parent's messages. The service has no UI or provider
dependency, so an IDE can place a side chat in a companion pane while a server
can expose the same branch over an API.

The Node runtime also provides `createSideChat()`, `listSideChats()`,
`getSideChat(id)` and `closeSideChat(id)`. Each returned side chat contains an
independent `CleanSlateNodeAgentRuntime`; by default it receives a bounded,
read-only context seed from its parent but never shares mutable conversation
state.

## Entry points

| Import | Contains |
| --- | --- |
| `@cleanslate/sdk` | The runtime: the loop, the tools, the edit engine, the host contracts. Touches no Node built-in, so an editor renderer can load it. |
| `@cleanslate/sdk/node` | The Node host: filesystem-backed models, child-process commands, the provider bridge, Playwright. |
| `@cleanslate/sdk/<module>.js` | Any single module, e.g. `@cleanslate/sdk/tools/ReadFileTool.js`. For surfaces that want one piece rather than the barrel. |

## Shape

```js
import { ALL_TOOLS } from '@cleanslate/sdk';
import { createNodeHost } from '@cleanslate/sdk/node';

const context = createNodeHost({
  rootPath: process.cwd(),
  configuration: { /* provider settings */ },
  // Defaults to refusing every command, so a host that forgets a policy
  // fails safe rather than running whatever the model asks for.
  approveCommand: async ({ command }) => confirm(command)
});
```

A host implements as much as it can and leaves the rest undefined. Tools that
need an absent capability report it as unavailable instead of failing the run —
so a terminal without a browser view simply has no browser tools.

### CleanSlate Managed AI

Node hosts can authenticate with CleanSlate's browser device flow, then pass the
returned account token to the built-in `cleanslate` provider.

```js
import {
  authenticateCleanSlateInBrowser,
  CleanSlateNodeAgentRuntime,
  createNodeProviderConfiguration
} from '@cleanslate/sdk/node';

const { token, entitlements } = await authenticateCleanSlateInBrowser();
const model = entitlements.models?.[0]?.id;
if (!model) throw new Error('This account has no managed models.');

const runtime = new CleanSlateNodeAgentRuntime({
  rootPath: process.cwd(),
  configuration: createNodeProviderConfiguration({
    provider: 'cleanslate',
    model,
    apiKey: token
  }),
  approveCommand: async () => false
});

for await (const event of runtime.run('Inspect this project')) {
  console.log(event);
}
```

## Host capabilities

| Interface | Provides |
| --- | --- |
| `ISlateTextModel` / `IModelHost` | reading and replacing text |
| `IFileHost` | the filesystem |
| `IWorkspaceHost` | workspace roots |
| `ISearchHost` | text search |
| `IMarkerHost` | diagnostics |
| `ILanguageFeaturesHost` | definitions, references, symbols |
| `ITreeSitterHost` | grammars for structural queries |
| `ICleanSlateBulkEditHost` | applying edits as one unit |
| `ICleanSlateBrowserAutomationService` | a browser, if the surface has one |

`ISlateTextModel` is deliberately small — about fifteen members, all concerned
with reading and replacing text — so a host can back a document with a file
rather than an editor.

## Vendored code

`src/core/` contains modules copied from
[microsoft/vscode](https://github.com/microsoft/vscode) (MIT), with their
copyright headers intact. Four more were reimplemented rather than copied, to
avoid pulling a large subtree in for a handful of functions. What was copied,
what was rewritten, and why, is recorded in [VENDOR.md](./VENDOR.md).

## Licence

MIT. See [LICENSE](./LICENSE) and [NOTICE](./NOTICE).
