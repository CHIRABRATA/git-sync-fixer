# GitSync Pro (git-sync-fixer)

GitSync Pro is a VS Code extension focused on Git sync pain points. It detects common repository state problems, offers guided fixes, shows live health status, and explains Git errors in plain language.

## Core Features

- Auto-detection of sync problems on startup and on interval.
- Smart fixes for common Git issues.
- Live state display in the status bar.
- Human-friendly error explanations for failed Git commands.

## What It Detects

- Not a Git repository.
- Detached HEAD.
- No upstream tracking branch.
- Behind remote.
- Ahead of remote.
- Diverged branch history.
- Merge conflicts.
- Dirty working tree.
- Merge/rebase/cherry-pick in progress.

## Commands

- `GitSync Pro: Analyze Repository`
- `GitSync Pro: Smart Fix`
- `GitSync Pro: Sync Now`
- `GitSync Pro: Explain Last Error`

## Smart Fix Actions

- Set upstream (`git push --set-upstream ...`).
- Pull updates (with optional rebase strategy).
- Push local commits.
- Guide conflict resolution through Source Control.
- Exit detached HEAD by checking out a branch.
- Continue/abort merge, rebase, or cherry-pick.
- Stash local changes before sensitive sync operations.

## Extension Settings

- `gitSyncPro.autoDetectOnStartup` (default: `true`)
- `gitSyncPro.autoDetectIntervalMinutes` (default: `10`, set `0` to disable periodic checks)
- `gitSyncPro.showStatusBar` (default: `true`)

## Requirements

- Git installed and available on PATH.
- A workspace folder open in VS Code.

## Known Limitations

- This extension focuses on sync and repository-state problems, not every advanced Git workflow.
- Automatic fixes are intentionally conservative for safety.

## Release Notes

### 0.0.1

- Initial feature-complete implementation of detection, smart fixes, status display, and error explanations.
