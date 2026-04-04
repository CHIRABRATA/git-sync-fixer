<div align="center">

# GitSync Pro 🚀

**The VS Code extension that automatically detects and fixes Git sync issues — with one click.**

[![VS Code Marketplace](https://img.shields.io/visual-studio-marketplace/v/chirabrata-dev.git-sync-fixer?label=VS%20Code%20Marketplace&logo=visual-studio-code&logoColor=white&color=0078d7)](https://marketplace.visualstudio.com/items?itemName=chirabrata-dev.git-sync-fixer)
[![Installs](https://img.shields.io/visual-studio-marketplace/i/chirabrata-dev.git-sync-fixer?logo=visual-studio-code&color=0078d7)](https://marketplace.visualstudio.com/items?itemName=chirabrata-dev.git-sync-fixer)
[![Rating](https://img.shields.io/visual-studio-marketplace/r/chirabrata-dev.git-sync-fixer?logo=visual-studio-code&color=0078d7)](https://marketplace.visualstudio.com/items?itemName=chirabrata-dev.git-sync-fixer)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![GitHub issues](https://img.shields.io/github/issues/CHIRABRATA/git-sync-fixer)](https://github.com/CHIRABRATA/git-sync-fixer/issues)

Tired of merge conflicts, diverged branches, detached HEAD states, and confusing upstream tracking errors?  
**GitSync Pro** analyzes your repository in real-time and resolves problems automatically — or with a single click.

[Install Now](#-installation) · [Quick Start](#-quick-start) · [Features](#-features) · [Commands](#️-commands) · [Configuration](#️-configuration) · [FAQ](#-faq) · [Report a Bug](https://github.com/CHIRABRATA/git-sync-fixer/issues)

</div>

---

## 📖 Table of Contents

- [Features](#-features)
- [Installation](#-installation)
- [Quick Start](#-quick-start)
- [What It Detects & Fixes](#-what-it-detects--fixes)
- [Commands](#️-commands)
- [Configuration](#️-configuration)
- [Auto-Fix Priority Sequence](#-auto-fix-priority-sequence)
- [Safety Features](#️-safety-features)
- [Troubleshooting](#-troubleshooting)
- [Pro Tips](#-pro-tips)
- [Common Git Scenarios](#-common-git-scenarios)
- [FAQ](#-faq)
- [Contributing](#-contributing)
- [License](#-license)

---

## ✨ Features

### 🎯 One-Click Auto-Fix All
Click the status bar to automatically resolve **all** detected Git issues in the correct sequence — no prompts, no manual commands, no guesswork.

### 🧠 Smart Issue Detection
GitSync Pro continuously monitors your repository and detects:
- **Merge / Rebase / Cherry-pick in progress** — auto-aborts blocking operations
- **Detached HEAD** — auto-checks out `main` / `master`
- **Missing upstream** — auto-sets tracking to `origin`
- **Diverged history** — auto-pulls with an intelligent rebase strategy
- **Behind / Ahead of remote** — auto-pulls and pushes accordingly
- **Dirty worktree** — auto-stashes changes, then restores them after sync
- **Merge conflicts** — auto-resolves using the current-branch version

### 📊 Live Status Bar
- See your repository's Git health at a glance
- Click to trigger Auto-Fix All instantly
- Real-time analysis and progress feedback
- Periodic health checks every 10 minutes (configurable)

### 🔧 Sidebar Git Dashboard
- All detected issues listed with severity levels (`error` / `warning` / `info`)
- Inline **Fix** buttons for individual issues
- Detailed explanations for each problem
- Color-coded icons for quick scanning

### 🔄 Multiple Sync Strategies
| Strategy | Description |
|----------|-------------|
| **Auto-Fix All** | Solve everything with one click |
| **Smart Fix** | Choose which specific issues to fix |
| **Sync Now** | Intelligently pull/push based on branch state |
| **Analyze Repository** | Deep Git health scan with remote fetch |

### 📚 Error Explanations
Run **"Explain Last Error"** to understand exactly what went wrong, with helpful hints and clear next steps.

---

## 📦 Installation

**Via VS Code Marketplace (Recommended)**
1. Open VS Code
2. Go to the **Extensions** view (`Ctrl+Shift+X` / `Cmd+Shift+X`)
3. Search for **GitSync Pro**
4. Click **Install**

**Via Command Line**
```bash
code --install-extension chirabrata-dev.git-sync-fixer
```

**Requirements**
- VS Code `1.110.0` or later
- Git installed and available in your `PATH`

---

## 🚀 Quick Start

### Step 1 — Open a Git Repository
Open any folder that contains a `.git` directory in VS Code. GitSync Pro activates automatically.

### Step 2 — See Your Git Health
Look at the **status bar** at the bottom. GitSync Pro displays one of:
- `$(check) GitSync main: Healthy` — all clear
- `$(error) GitSync main: 3 issue(s) — Click to auto-fix` — issues found

### Step 3 — Fix Everything ⚡
**Click the status bar** → All issues resolved in the correct order, in seconds. ✅

### Alternative: Use the Sidebar
1. Click the **GitSync Pro** icon (🔄) in the Activity Bar
2. Browse all detected issues organized by severity
3. Click the inline **Fix** button next to any individual issue

---

## 📋 What It Detects & Fixes

| Issue | Detected | Auto-Fixed |
|-------|:--------:|:----------:|
| Not a Git repository | ✅ | ❌ *(requires `git init`)* |
| Detached HEAD | ✅ | ✅ Auto-checkout `main`/`master` |
| No upstream branch | ✅ | ✅ Auto-set to `origin` |
| Behind remote | ✅ | ✅ Auto-pull |
| Ahead of remote | ✅ | ✅ Auto-push |
| Diverged history | ✅ | ✅ Auto-pull with rebase |
| Merge conflicts | ✅ | ✅ Auto-resolve + commit |
| Dirty worktree | ✅ | ✅ Auto-stash + restore |
| Merge in progress | ✅ | ✅ Auto-abort to unblock |
| Rebase in progress | ✅ | ✅ Auto-abort to unblock |
| Cherry-pick in progress | ✅ | ✅ Auto-abort to unblock |

---

## ⌨️ Commands

Press `Ctrl+Shift+P` (or `Cmd+Shift+P` on Mac) and type **GitSync** to access all commands:

| Command | Description |
|---------|-------------|
| `GitSync Pro: Auto-Fix All Issues (One-Click)` | Fix every detected issue automatically |
| `GitSync Pro: Smart Fix` | Interactively choose which issues to fix |
| `GitSync Pro: Sync Now` | Manual sync with smart pull/push detection |
| `GitSync Pro: Analyze Repository` | Deep scan with remote fetch |
| `GitSync Pro: Explain Last Error` | Get detailed info about the last failed operation |

---

## ⚙️ Configuration

Open **VS Code Settings** (`Ctrl+,` / `Cmd+,`) and search for **GitSync Pro**:

| Setting | Type | Default | Description |
|---------|------|:-------:|-------------|
| `gitSyncPro.autoDetectOnStartup` | `boolean` | `true` | Automatically analyze the repository when VS Code opens |
| `gitSyncPro.autoDetectIntervalMinutes` | `number` | `10` | Minutes between periodic health checks (`0` = disabled) |
| `gitSyncPro.showStatusBar` | `boolean` | `true` | Display live Git sync health in the status bar |

**Example `settings.json`:**
```jsonc
{
  "gitSyncPro.autoDetectOnStartup": true,
  "gitSyncPro.autoDetectIntervalMinutes": 5,  // check every 5 minutes
  "gitSyncPro.showStatusBar": true
}
```

---

## 🎯 Auto-Fix Priority Sequence

When you trigger **Auto-Fix All**, issues are resolved in this intelligent, dependency-aware order:

```
1.  🔴  Blocking operations   →  Abort merge / rebase / cherry-pick
2.  🔴  Merge conflicts       →  Auto-resolve with current-branch strategy
3.  🟠  Detached HEAD         →  Checkout main / master
4.  🟠  No upstream           →  Set origin tracking
5.  🟡  Diverged history      →  Pull with rebase
6.  🟡  Behind remote         →  Auto-pull
7.  🟡  Ahead of remote       →  Auto-push
8.  🟢  Dirty worktree        →  Auto-stash (then restore after sync)
```

---

## 🛡️ Safety Features

| Feature | Description |
|---------|-------------|
| **Auto-Stash Protection** | Uncommitted changes are stashed before risky operations and restored afterward — your work is never lost |
| **Safe Conflict Resolution** | Uses the "current branch" version to auto-resolve conflicts without destroying remote changes |
| **Error Recovery** | Continues fixing remaining issues even if one step fails |
| **Progress Feedback** | Real-time VS Code notifications show exactly what is happening |
| **Detailed Logging** | Original Git error output is always available via "Explain Last Error" |
| **No Force-Push** | Push operations never use `--force`, protecting shared branches |

---

## 🐛 Troubleshooting

<details>
<summary><strong>"Please clean your repository working tree before checkout"</strong></summary>

GitSync Pro automatically stashes your uncommitted changes before checkout and restores them afterward — all work is preserved.
</details>

<details>
<summary><strong>Authentication failed / Permission denied</strong></summary>

- Check your Git credentials and SSH keys
- Verify the remote URL and your repository permissions
- **HTTPS**: Update stored credentials in VS Code or your OS credential store
- **SSH**: Ensure your public key is added to GitHub / GitLab / Bitbucket
</details>

<details>
<summary><strong>Network errors / "Could not resolve host"</strong></summary>

- Verify your internet connection
- Check firewall and VPN settings
- Try running `GitSync Pro: Analyze Repository` again once the network is stable
</details>

<details>
<summary><strong>"No upstream configured"</strong></summary>

Click the status bar → **Auto-Fix All** → GitSync Pro sets the upstream automatically.
</details>

<details>
<summary><strong>Extension not detecting issues</strong></summary>

1. Run `GitSync Pro: Analyze Repository` manually from the Command Palette
2. Check that `gitSyncPro.autoDetectIntervalMinutes` is greater than `0`
3. Ensure you have a Git repository open (folder must contain `.git/`)
4. Verify Git is installed: run `git --version` in the integrated terminal
</details>

---

## 💡 Pro Tips

- ✅ **Enable auto-detect on startup** to catch issues before you start working
- ✅ **Set the interval to 5 minutes** for near-real-time monitoring
- ✅ **Use the sidebar** to see a full breakdown of all issues with severity levels
- ✅ **Click the status bar** for the fastest possible one-click fix
- ✅ **Run "Explain Last Error"** whenever an auto-fix step fails for detailed diagnostics
- ✅ **Disable the status bar** (`showStatusBar: false`) if you prefer a sidebar-only workflow

---

## 🎓 Common Git Scenarios

**"My branch has diverged — what do I do?"**  
→ Click the status bar → **Auto-Fix All** → GitSync Pro pulls with rebase to reconcile history safely.

**"I accidentally made commits on detached HEAD"**  
→ Open the sidebar → GitSync Pro detects it → Click **Fix** → Auto-checkout to `main`/`master`.

**"I forgot to set upstream tracking"**  
→ Attempt to push → GitSync Pro detects the missing upstream → Click **Fix** → Upstream set to `origin` automatically.

**"I have merge conflicts and uncommitted changes at the same time"**  
→ Click **Auto-Fix All** → GitSync Pro stashes your changes, resolves conflicts, commits, then restores everything.

---

## 🙋 FAQ

**Q: Will GitSync Pro delete my code?**  
A: No. All operations preserve your work. Uncommitted changes are stashed and restored before and after every risky operation.

**Q: Does it work with GitHub, GitLab, Bitbucket, and self-hosted remotes?**  
A: Yes. GitSync Pro works with any standard Git remote.

**Q: Can I undo an auto-fix?**  
A: Yes. Every operation uses standard Git commands, so you can undo changes using `git reflog`, `git reset`, or the VS Code Source Control timeline.

**Q: Does this replace learning Git?**  
A: No — GitSync Pro handles common day-to-day issues. For advanced workflows (interactive rebases, complex history rewrites, etc.), use Git directly.

**Q: Is it safe for production or shared branches?**  
A: Yes. GitSync Pro uses safe strategies: no force-push, rebase-based sync, and current-branch conflict resolution. Always review changes before pushing to critical branches.

**Q: Does it send any data externally?**  
A: No. All operations run entirely locally inside your repository. No telemetry or data is sent anywhere.

---

## 🤝 Contributing

Contributions, bug reports, and feature requests are welcome!

1. [Fork the repository](https://github.com/CHIRABRATA/git-sync-fixer/fork)
2. Create a feature branch: `git checkout -b feature/my-improvement`
3. Commit your changes: `git commit -m 'feat: add my improvement'`
4. Push to the branch: `git push origin feature/my-improvement`
5. Open a [Pull Request](https://github.com/CHIRABRATA/git-sync-fixer/pulls)

Please check the [open issues](https://github.com/CHIRABRATA/git-sync-fixer/issues) before submitting a new one.

---

## 📄 License

Distributed under the **MIT License**. See [`LICENSE`](LICENSE) for more information.

---

<div align="center">

Made with ❤️ for developers tired of Git headaches.

**Let GitSync Pro handle the Git mess. You focus on coding. 🚀**

[⭐ Star on GitHub](https://github.com/CHIRABRATA/git-sync-fixer) · [🐛 Report a Bug](https://github.com/CHIRABRATA/git-sync-fixer/issues) · [💡 Request a Feature](https://github.com/CHIRABRATA/git-sync-fixer/issues)

</div>
