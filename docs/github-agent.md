# CleanSlate Agent on GitHub

The **Cleanslate Agent** GitHub App brings the CleanSlate agent into issues and
pull requests. It runs the same agent as the editor and the CLI in a disposable
cloud workspace and answers as `cleanslate-agent[bot]`.

## Asking it for help

| You do this | It does this |
| --- | --- |
| Mention `@cleanslate-agent` in an issue comment | Answers, or makes the change on a new branch and opens a draft pull request linked to the issue, without being asked to open one. |
| Mention `@cleanslate-agent` in a pull request comment, review or review comment | Answers, or commits the requested change to that pull request's existing branch. It does not open a new pull request. |
| Start the mention with "review", e.g. `@cleanslate-agent review this` | Reviews the pull request without changing it. |
| Add the `cleanslate` label to an issue or pull request | Works on it as if asked to resolve it. |
| Add the `cleanslate-review` label to a pull request | Posts a review as a comment. It never approves or requests changes; people decide that. |
| CI fails on a pull request the agent worked on | Tries to fix it on that branch, at most twice in a row. Mention it to let it try again. |

Mentions are only picked up in comments. A mention in the body of a newly
opened issue or pull request is not picked up, so to get the agent to work on
a new issue, open the issue first and then mention it in a comment.

It reacts with 👀 when it picks something up and replies in the same thread
when it finishes. A mention while it is already working on the same issue or
pull request is queued and handled next.

## Setting it up

Install the **Cleanslate Agent** app on the GitHub account or organization
that owns the repository, then link that installation to a CleanSlate account
from the GitHub plugin's **Manage connection** in CleanSlate. Installations
that are not linked to an account are ignored, so the agent stays silent until
this is done.

## Who can use it

Only repository owners, organization members and collaborators can start work.
Mentions from anyone else are ignored. Labels need triage access to the
repository.

Pull requests from forks are handled read-only: the agent can read and review
them, but it never pushes to a fork or copies fork code into this repository.

## Limits

- Each installation has a daily limit on runs. When it is reached the agent says
  so once and starts again the next day (UTC).
- Usage counts against the CleanSlate account that installed the app.
- When the agent is busy, runs can wait in a queue for a few minutes. The 👀
  reaction shows it has picked the request up.

## Repository instructions

The agent reads `.cleanslate/instructions.md` and `AGENTS.md` at the repository
root before it starts, the same as the CLI. Put build, test and style rules
there.
