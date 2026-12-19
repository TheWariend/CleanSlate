#!/usr/bin/env bash
# Records a release on main as github-actions[bot].
#
# main only accepts changes through a pull request, and the workflow token
# cannot bypass that rule. So the bot puts its empty "release(...): publish
# version X" commit(s) on a short-lived branch, opens a pull request and merges
# it itself. Nothing here starts another workflow run: events made with the
# workflow token never do.
#
# Usage: record-release.sh "release(desktop): publish version 1.3.0" [...]
# Needs GH_TOKEN (the workflow token, with contents and pull-requests write)
# and GITHUB_REPOSITORY. Never fails the job: the release is already out.

set -uo pipefail

if [ "$#" -eq 0 ]; then
  echo "record-release.sh: no commit messages given" >&2
  exit 0
fi

repo="$GITHUB_REPOSITORY"
title="$1"
branch="release-record/$(printf '%s' "$title" | tr -c 'a-zA-Z0-9.' '-' | tr -s '-' | sed 's/-$//')-${GITHUB_RUN_ID:-local}"

git config user.name "github-actions[bot]"
git config user.email "41898583+github-actions[bot]@users.noreply.github.com"

warn() {
  echo "::warning::Released, but could not record the release on main: $1"
}

cleanup() {
  if [ -n "${pr:-}" ]; then
    gh api -X PATCH "repos/$repo/pulls/$pr" -f state=closed >/dev/null 2>&1 || true
  fi
  git push --quiet origin --delete "$branch" >/dev/null 2>&1 || true
}

for attempt in 1 2 3; do
  pr=""
  # Build the commits without a checkout: the caller's work tree may be dirty.
  if ! git fetch --quiet origin main; then
    sleep $((attempt * 5)); continue
  fi
  head="$(git rev-parse FETCH_HEAD)"
  tree="$(git rev-parse 'FETCH_HEAD^{tree}')"
  for message in "$@"; do
    head="$(git commit-tree "$tree" -p "$head" -m "$message")"
  done

  if ! git push --quiet --force origin "$head:refs/heads/$branch"; then
    sleep $((attempt * 5)); continue
  fi

  body="Records the release on main. Opened and merged automatically by the release workflow."
  if ! pr="$(gh api "repos/$repo/pulls" -f title="$title" -f head="$branch" -f base=main -f body="$body" --jq .number)"; then
    pr=""
    cleanup
    warn "could not open the pull request. Check that Settings > Actions > General allows GitHub Actions to create pull requests."
    exit 0
  fi

  # A merge commit is the only method that keeps empty commits: rebase and
  # squash merge an empty pull request without changing main.
  if merged="$(gh api -X PUT "repos/$repo/pulls/$pr/merge" -f merge_method=merge -f sha="$head" \
       -f commit_title="$title" -f commit_message="Merge pull request #$pr from $branch" --jq .sha)" &&
     git fetch --quiet origin "$merged" && git merge-base --is-ancestor "$head" "$merged"; then
    git push --quiet origin --delete "$branch" >/dev/null 2>&1 || true
    echo "Recorded the release on main through pull request #$pr."
    exit 0
  fi

  # main probably moved while the pull request was open: start again on top.
  cleanup
  sleep $((attempt * 5))
done

warn "the pull request could not be merged."
exit 0
