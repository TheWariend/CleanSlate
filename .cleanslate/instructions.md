# Instructions for the CleanSlate agent

- Read [CONTRIBUTING.md](../CONTRIBUTING.md) before changing code. Keep pull
  requests small and focused, and follow its conventional-commit PR titles
  (`fix:`, `feat:`, `docs:`, `chore:`, `refactor:`, `test:`).
- Prefer the `cleanSlate` directories over upstream VS Code files in
  `vscode-fork/`. When an upstream file must change, keep the diff minimal.
- Verify changes before finishing. For `packages/`: `npm test` and
  `npm run typecheck` from the repository root. For CleanSlate editor code:
  `npm run lint:qa`, plus the relevant suite from
  `vscode-fork/test/cleanslate/README.md`.
- Write short pull request descriptions: what changed, why, and how it was
  verified. Link the issue with `Fixes #<number>`.
- Never add secrets, tokens or internal service details to the repository,
  pull requests or comments.
