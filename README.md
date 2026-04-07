 # GitSync Pro 🚀
<img width="447" height="534" alt="Screenshot 2026-04-05 002737" src="https://github.com/user-attachments/assets/5aa76ced-c312-477b-a524-6172c4f1dd96" />

**Automatically detect and fix Git sync issues with one click!**

Tired of git merge conflicts, diverged branches, detached HEAD states, and all those confusing upstream tracking errors? **GitSync Pro** analyzes your repository in real-time and fixes problems automatically or with a single click.

## ✨ Key Features

### 🎯 **One-Click Auto-Fix All**
- Click the status bar to automatically resolve **all** Git issues in the correct sequence
- No prompts, no manual git commands—just fixes
- Problems solved intelligently based on dependencies

### 🧠 **Smart Issue Detection**
- **Merge/Rebase Conflicts**: Auto-aborts blocking operations
- **Detached HEAD**: Auto-checks out main/master branch
- **Missing Upstream**: Auto-sets upstream tracking to origin
- **Diverged History**: Auto-pulls with intelligent rebase strategy
- **Behind/Ahead Remote**: Auto-pulls and pushes accordingly
- **Dirty Worktree**: Auto-stashes changes, then restores them after sync
- **Merge Conflicts**: Auto-resolves using current branch version

### 📊 **Live Status Bar**
- See your Git health at a glance
- Click to auto-fix all issues instantly
- Real-time analysis and progress feedback
- Status updates every 10 minutes (configurable)

### 🔧 **Sidebar Git Dashboard**
- View all detected issues with severity levels (error/warning/info)
- Inline "Fix" buttons for individual issues
- Detailed explanations for each problem
- Color-coded icons for quick scanning

### 🔄 **Multiple Sync Strategies**
- **Auto-Fix All**: Solve everything with one click
- **Smart Fix**: Cherry-pick which issues to fix manually
- **Sync Now**: Intelligently pull/push based on branch state
- **Analyze Repository**: Deep Git health scan with fetch

### 📚 **Error Explanations**
- Run "Explain Last Error" to understand what went wrong
- Helpful hints for troubleshooting
- Clear guidance on next steps

## 🚀 Quick Start

### Installation
1. Install **GitSync Pro** from the VS Code Marketplace
2. Open a Git repository in VS Code
3. Look for the **GitSync Pro** icon (sync icon) in the Activity Bar

### One-Click Fix (Recommended) ⚡
1. GitSync Pro automatically analyzes your repo on startup
2. If issues are found, see them in:
   - **Status Bar**: `$(error) GitSync main: X issue(s) - Click to auto-fix`
   - **Sidebar**: View detailed issue list with inline fix buttons
3. **Click the status bar** → All issues fixed in seconds! ✅

### Use the Sidebar
1. Open GitSync Pro from the Activity Bar
2. View all detected issues organized by severity
3. Click inline "Fix" button on any issue
4. Or use the status bar to fix everything at once

### Command Palette Options
Press `Ctrl+Shift+P` (or `Cmd+Shift+P` on Mac) and type "GitSync":

- `GitSync Pro: Auto-Fix All Issues (One-Click)` — Fix everything automatically
- `GitSync Pro: Smart Fix` — Choose which issues to fix
- `GitSync Pro: Sync Now` — Manual sync with smart detection
- `GitSync Pro: Analyze Repository` — Deep scan with fetch
- `GitSync Pro: Explain Last Error` — Get detailed error info

## 📋 What It Detects & Fixes

| Issue | Detection | Auto-Fix |
|-------|-----------|----------|
| Not a Git repository | ✅ | ❌ (requires manual init) |
| Detached HEAD | ✅ | ✅ Auto-checkout main/master |
| No upstream branch | ✅ | ✅ Auto-set to origin |
| Behind remote | ✅ | ✅ Auto-pull |
| Ahead of remote | ✅ | ✅ Auto-push |
| Diverged history | ✅ | ✅ Auto-pull with rebase |
| Merge conflicts | ✅ | ✅ Auto-resolve + commit |
| Dirty worktree | ✅ | ✅ Auto-stash + restore |
| Merge in progress | ✅ | ✅ Auto-abort to unblock |
| Rebase in progress | ✅ | ✅ Auto-abort to unblock |
| Cherry-pick in progress | ✅ | ✅ Auto-abort to unblock |

## ⚙️ Configuration

Open VS Code Settings and search for **GitSync Pro**:

| Setting | Type | Default | Description |
|---------|------|---------|-------------|
| **Auto Detect on Startup** | Boolean | `true` | Automatically check repository when VS Code opens |
| **Auto Detect Interval** | Number | `10` | Minutes between periodic health checks (0 = disabled) |
| **Show Status Bar** | Boolean | `true` | Display live Git health in the status bar |

## 🎯 Auto-Fix Priority Sequence

When you click "Auto-Fix All," issues are resolved in this intelligent order:

1. **Blocking Operations** (Merge/Rebase/Cherry-pick)
2. **Merge Conflicts** (Auto-resolved with safe strategy)
3. **Detached HEAD** (Auto-checkout)
4. **No Upstream** (Auto-set)
5. **Diverged History** (Pull with rebase)
6. **Behind Remote** (Auto-pull)
7. **Ahead of Remote** (Auto-push)
8. **Dirty Worktree** (Auto-stash)

## 🛡️ Safety Features

- **Auto-Stash Protection**: Uncommitted changes are automatically stashed before risky operations and restored afterward
- **Conflict Resolution**: Uses "current branch" version to safely auto-resolve conflicts
- **Error Recovery**: Continues fixing other issues even if one fails
- **Progress Feedback**: Real-time notifications show what's happening
- **Detailed Logging**: Original Git errors available via "Explain Last Error"

## 🐛 Troubleshooting

### "Please clean your repository working tree before checkout"
✅ **Solution**: GitSync Pro auto-stashes your changes and restores them—all work is preserved!

### Authentication failed / Permission denied
✅ **Solutions**:
- Check your Git credentials and SSH keys
- Verify remote URL and repository permissions
- For HTTPS: Update stored credentials in VS Code
- For SSH: Ensure your public key is added to GitHub/GitLab

### Network errors / "Could not resolve host"
✅ **Solutions**:
- Check your internet connection
- Verify firewall/VPN settings
- Try again after network is stable

### "No upstream configured"
✅ **Solution**: Click status bar → Auto-Fix All → Upstream automatically set!

### Extension not detecting issues
✅ **Solutions**:
- Manual trigger: Run `GitSync Pro: Analyze Repository`
- Check auto-detect interval in settings
- Ensure you have a Git repository open
- Verify Git is installed: `git --version` in terminal

## 💡 Pro Tips

✅ Enable auto-detect to catch issues as they happen  
✅ Use the sidebar for a detailed issue breakdown  
✅ Click status bar for instant one-click fix  
✅ Set interval to 5 minutes for real-time monitoring  
✅ Disable status bar if you prefer sidebar-only view  
✅ Use "Explain Last Error" for debugging failed operations  

## 🎓 Common Git Scenarios

### "My branch has diverged—what do I do?"
→ Click status bar → Auto-Fix All → GitSync Pro pulls with rebase to reconcile history safely

### "I accidentally made commits on detached HEAD"
→ Open sidebar → Watch GitSync Pro detect it → Click Fix → Auto-checkout to main/master

### "I forgot to set upstream tracking"
→ Try to push → GitSync Pro detects → Click Fix → Upstream set to origin automatically

### "I have merge conflicts and dirty changes"
→ Click Auto-Fix All → Auto-stashes your work → Resolves conflicts → Restores everything

## 📊 Extension Details

- **Category**: SCM Providers
- **Requirements**: VS Code 1.110.0+, Git installed
- **Size**: Minimal (~500KB with dependencies)
- **Performance**: Non-blocking, runs in background
- **Privacy**: All operations are local to your repository

## 🙋 FAQ

**Q: Will this delete my code?**  
A: No! All operations preserve your work. Dirty changes are stashed and restored.

**Q: Does it work with GitHub, GitLab, Bitbucket?**  
A: Yes! Any Git remote works with GitSync Pro.

**Q: Can I undo a fix?**  
A: Yes! Use Git's undo commands or your VS Code timeline.

**Q: Does this replace Git knowledge?**  
A: No—GitSync Pro handles common issues. For advanced workflows, use Git directly.

**Q: Is it safe for production branches?**  
A: Yes! Uses safe strategies (auto-rebase, no force-push, current-branch conflict resolution).

## 🤝 Contributing

Contributions are welcome!

1. Fork the repository
2. Create a feature/fix branch
3. Make your changes and test locally
4. Open a pull request with a clear description

## 📄 License

MIT

## 🙏 Credit

Made with ❤️ for developers tired of Git headaches.

---

**Let GitSync Pro handle the Git mess. You focus on coding.** 🚀
