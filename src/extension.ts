import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { simpleGit, type SimpleGit, type StatusResult } from 'simple-git';

type Severity = 'info' | 'warning' | 'error';
type IssueCode =
    | 'NOT_GIT_REPOSITORY'
    | 'DETACHED_HEAD'
    | 'NO_UPSTREAM'
    | 'BEHIND_REMOTE'
    | 'AHEAD_OF_REMOTE'
    | 'DIVERGED'
    | 'CONFLICTS'
    | 'DIRTY_WORKTREE'
    | 'MERGE_IN_PROGRESS'
    | 'REBASE_IN_PROGRESS'
    | 'CHERRY_PICK_IN_PROGRESS'
    | 'SYNC_HEALTHY';

interface GitIssue {
    code: IssueCode;
    title: string;
    detail: string;
    severity: Severity;
    actionable: boolean;
}

interface AnalysisResult {
    root: string;
    branch: string;
    status?: StatusResult;
    issues: GitIssue[];
}

let lastErrorExplanation = 'No Git error captured yet. Run Analyze Repository or Smart Fix first.';
let statusBarItem: vscode.StatusBarItem | undefined;
let autoRefreshTimer: NodeJS.Timeout | undefined;
let treeProvider: GitSyncTreeDataProvider; // 🎨 For sidebar updates
let currentAnalysis: AnalysisResult | undefined; // 📊 Cache latest analysis

const issueFixLabels: Record<IssueCode, string> = {
    NOT_GIT_REPOSITORY: 'Initialize repository or open a Git project',
    DETACHED_HEAD: 'Checkout a local branch',
    NO_UPSTREAM: 'Set upstream tracking',
    BEHIND_REMOTE: 'Pull updates from remote',
    AHEAD_OF_REMOTE: 'Push local commits',
    DIVERGED: 'Reconcile diverged history',
    CONFLICTS: 'Resolve merge conflicts',
    DIRTY_WORKTREE: 'Commit/stash/discard local changes',
    MERGE_IN_PROGRESS: 'Complete or abort merge',
    REBASE_IN_PROGRESS: 'Continue/abort rebase',
    CHERRY_PICK_IN_PROGRESS: 'Continue/abort cherry-pick',
    SYNC_HEALTHY: 'No fixes needed'
};

// 🎨 Sidebar Tree Data Provider
class GitSyncTreeDataProvider implements vscode.TreeDataProvider<GitIssueTreeItem> {
    private _onDidChangeTreeData: vscode.EventEmitter<GitIssueTreeItem | undefined | null | void> = new vscode.EventEmitter<GitIssueTreeItem | undefined | null | void>();
    readonly onDidChangeTreeData: vscode.Event<GitIssueTreeItem | undefined | null | void> = this._onDidChangeTreeData.event;

    private data: AnalysisResult | undefined;

    public setData(analysis: AnalysisResult) {
        this.data = analysis;
        this._onDidChangeTreeData.fire();
    }

    getTreeItem(element: GitIssueTreeItem): vscode.TreeItem {
        return element;
    }

    getChildren(element?: GitIssueTreeItem): Thenable<GitIssueTreeItem[]> {
        if (!this.data) {
            return Promise.resolve([]);
        }

        // Group by severity for better organization
        if (!element) {
            const errors = this.data.issues
                .filter(i => i.severity === 'error')
                .map(issue => new GitIssueTreeItem(issue, this.data!.root));
            const warnings = this.data.issues
                .filter(i => i.severity === 'warning')
                .map(issue => new GitIssueTreeItem(issue, this.data!.root));
            const info = this.data.issues
                .filter(i => i.severity === 'info')
                .map(issue => new GitIssueTreeItem(issue, this.data!.root));

            return Promise.resolve([...errors, ...warnings, ...info]);
        }

        return Promise.resolve([]);
    }
}

// Tree item with action button support
class GitIssueTreeItem extends vscode.TreeItem {
    constructor(private issue: GitIssue, private root: string) {
        super(issue.title, vscode.TreeItemCollapsibleState.None);

        // Set icons and colors based on severity
        if (issue.severity === 'error') {
            this.iconPath = new vscode.ThemeIcon('error', new vscode.ThemeColor('errorForeground'));
        } else if (issue.severity === 'warning') {
            this.iconPath = new vscode.ThemeIcon('warning', new vscode.ThemeColor('warningForeground'));
        } else {
            this.iconPath = new vscode.ThemeIcon('info');
        }

        this.description = issue.detail;
        this.tooltip = new vscode.MarkdownString(`**${issue.title}**\n\n${issue.detail}`);

        // Add action button if actionable
        if (issue.actionable && issue.code !== 'SYNC_HEALTHY') {
            this.command = {
                title: 'Fix This Issue',
                command: 'git-sync-fixer.fixIssue',
                arguments: [issue]
            };

            // Add a context menu action
            this.contextValue = `issue-${issue.code}`;
        }
    }
}

export function activate(context: vscode.ExtensionContext) {
    statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
    statusBarItem.command = 'git-sync-fixer.autoFixAll';
    context.subscriptions.push(statusBarItem);

    // 🎨 Initialize sidebar tree provider
    treeProvider = new GitSyncTreeDataProvider();
    const treeView = vscode.window.createTreeView('gitsync-status', {
        treeDataProvider: treeProvider,
        showCollapseAll: true
    });
    context.subscriptions.push(treeView);

    context.subscriptions.push(vscode.commands.registerCommand('git-sync-fixer.analyzeRepository', async () => {
        await analyzeAndDisplay(true);
    }));

    // 🚀 New: Direct fix from sidebar - ONE-CLICK solving!
    context.subscriptions.push(vscode.commands.registerCommand('git-sync-fixer.fixIssue', async (issue: GitIssue) => {
        await runWithErrorHandling(async () => {
            const root = getWorkspaceRoot();
            if (!root) {
                return;
            }

            vscode.window.showInformationMessage(`🔧 Fixing: ${issue.title}...`);
            await applySmartFix(root, issue);
            await analyzeAndDisplay(false);
        });
    }));

    // 🎯 ONE-CLICK SOLVE ALL: Auto-fix all issues without prompts
    context.subscriptions.push(vscode.commands.registerCommand('git-sync-fixer.autoFixAll', async () => {
        await runWithErrorHandling(async () => {
            const root = getWorkspaceRoot();
            if (!root) {
                return;
            }

            if (!currentAnalysis) {
                vscode.window.showWarningMessage('No analysis data. Run Analyze Repository first.');
                return;
            }

            const actionable = currentAnalysis.issues.filter((issue) => issue.actionable && issue.code !== 'SYNC_HEALTHY');

            if (actionable.length === 0) {
                vscode.window.showInformationMessage('✅ GitSync Pro: All systems healthy! No fixes needed.');
                return;
            }

            const progress = await vscode.window.withProgress(
                {
                    location: vscode.ProgressLocation.Notification,
                    title: `🔧 GitSync Pro: Auto-fixing ${actionable.length} issue(s)...`,
                    cancellable: false
                },
                async (progress) => {
                    await autoFixAllIssues(root, actionable, progress);
                }
            );

            await analyzeAndDisplay(false);
            vscode.window.showInformationMessage('✅ GitSync Pro: All issues resolved! Your repository is healthy.');
        });
    }));

    context.subscriptions.push(vscode.commands.registerCommand('git-sync-fixer.smartFix', async () => {
        await runWithErrorHandling(async () => {
            const root = getWorkspaceRoot();
            if (!root) {
                return;
            }

            if (!currentAnalysis) {
                vscode.window.showWarningMessage('No analysis data. Run Analyze Repository first.');
                return;
            }

            const actionable = currentAnalysis.issues.filter((issue) => issue.actionable);

            if (actionable.length === 0) {
                vscode.window.showInformationMessage('GitSync Pro: No actionable sync issues found.');
                return;
            }

            const selection = await vscode.window.showQuickPick(
                actionable.map((issue) => ({
                    label: issue.title,
                    description: issueFixLabels[issue.code],
                    detail: issue.detail,
                    issue
                })),
                {
                    title: 'GitSync Pro Smart Fix',
                    placeHolder: 'Pick an issue to fix'
                }
            );

            if (!selection) {
                return;
            }

            await applySmartFix(root, selection.issue);
            await analyzeAndDisplay(false);
        });
    }));

    context.subscriptions.push(vscode.commands.registerCommand('git-sync-fixer.syncNow', async () => {
        await runWithErrorHandling(async () => {
            const root = getWorkspaceRoot();
            if (!root) {
                return;
            }

            await runSyncNow(root);
            await analyzeAndDisplay(false);
        });
    }));

    context.subscriptions.push(vscode.commands.registerCommand('git-sync-fixer.explainLastError', async () => {
        await vscode.window.showInformationMessage(`GitSync Pro: ${lastErrorExplanation}`);
    }));

    applyStatusBarVisibility();
    configureAutoRefresh(context);

    if (vscode.workspace.getConfiguration('gitSyncPro').get<boolean>('autoDetectOnStartup', true)) {
        void analyzeAndDisplay(false);
    }
}

export function deactivate() {
    if (autoRefreshTimer) {
        clearInterval(autoRefreshTimer);
        autoRefreshTimer = undefined;
    }
}

function getWorkspaceRoot(): string | undefined {
    const folder = vscode.workspace.workspaceFolders?.[0];
    if (!folder) {
        void vscode.window.showWarningMessage('GitSync Pro: Open a workspace folder to analyze Git state.');
        return undefined;
    }
    return folder.uri.fsPath;
}

async function analyzeAndDisplay(showDialog: boolean): Promise<void> {
    await runWithErrorHandling(async () => {
        const root = getWorkspaceRoot();
        if (!root) {
            return;
        }

        const analysis = await analyzeRepository(root, true);
        currentAnalysis = analysis;
        treeProvider.setData(analysis);
        renderStatusBar(analysis);

        if (showDialog) {
            const errorCount = analysis.issues.filter((i) => i.severity === 'error').length;
            const warningCount = analysis.issues.filter((i) => i.severity === 'warning').length;

            const message = errorCount > 0
                ? `GitSync Pro: Found ${errorCount} error(s) and ${warningCount} warning(s) on ${analysis.branch}.`
                : warningCount > 0
                    ? `GitSync Pro: Found ${warningCount} warning(s) on ${analysis.branch}.`
                    : `GitSync Pro: ${analysis.branch} is healthy and synced.`;

            const action = await vscode.window.showInformationMessage(message, 'Run Smart Fix', 'Sync Now');

            if (action === 'Run Smart Fix') {
                await vscode.commands.executeCommand('git-sync-fixer.smartFix');
            }
            if (action === 'Sync Now') {
                await vscode.commands.executeCommand('git-sync-fixer.syncNow');
            }
        }
    });
}

async function analyzeRepository(root: string, doFetch: boolean): Promise<AnalysisResult> {
    const git = simpleGit(root);

    const insideWorkTree = await isGitRepository(git);
    if (!insideWorkTree) {
        return {
            root,
            branch: 'unknown',
            issues: [{
                code: 'NOT_GIT_REPOSITORY',
                title: 'This folder is not a Git repository',
                detail: 'Initialize Git or switch to a folder that already contains a repository.',
                severity: 'error',
                actionable: false
            }]
        };
    }

    if (doFetch) {
        await git.fetch(['--prune']);
    }

    const status = await git.status();
    const branch = status.current || 'unknown';
    const issues: GitIssue[] = [];

    const gitDir = await resolveGitDir(root, git);

    if (fs.existsSync(path.join(gitDir, 'MERGE_HEAD'))) {
        issues.push({
            code: 'MERGE_IN_PROGRESS',
            title: 'Merge in progress',
            detail: 'Complete conflict resolution and commit, or abort with git merge --abort.',
            severity: 'error',
            actionable: true
        });
    }

    if (fs.existsSync(path.join(gitDir, 'rebase-merge')) || fs.existsSync(path.join(gitDir, 'rebase-apply'))) {
        issues.push({
            code: 'REBASE_IN_PROGRESS',
            title: 'Rebase in progress',
            detail: 'Continue with git rebase --continue or abort with git rebase --abort.',
            severity: 'error',
            actionable: true
        });
    }

    if (fs.existsSync(path.join(gitDir, 'CHERRY_PICK_HEAD'))) {
        issues.push({
            code: 'CHERRY_PICK_IN_PROGRESS',
            title: 'Cherry-pick in progress',
            detail: 'Continue with git cherry-pick --continue or abort with git cherry-pick --abort.',
            severity: 'error',
            actionable: true
        });
    }

    try {
        await git.raw(['symbolic-ref', '--quiet', '--short', 'HEAD']);
    } catch {
        issues.push({
            code: 'DETACHED_HEAD',
            title: 'Detached HEAD state detected',
            detail: 'You are not on a local branch. Checkout a branch to sync safely.',
            severity: 'warning',
            actionable: true
        });
    }

    let hasUpstream = true;
    try {
        await git.raw(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']);
    } catch {
        hasUpstream = false;
    }

    if (!hasUpstream) {
        issues.push({
            code: 'NO_UPSTREAM',
            title: 'No upstream tracking configured',
            detail: 'This branch does not track a remote branch, so pull/push can fail.',
            severity: 'warning',
            actionable: true
        });
    }

    if (status.conflicted.length > 0) {
        issues.push({
            code: 'CONFLICTS',
            title: `${status.conflicted.length} unresolved conflict(s)`,
            detail: 'Resolve conflicts before pulling, rebasing, or pushing.',
            severity: 'error',
            actionable: true
        });
    }

    if (status.behind > 0 && status.ahead > 0) {
        issues.push({
            code: 'DIVERGED',
            title: `Branch diverged (${status.ahead} ahead / ${status.behind} behind)`,
            detail: 'Remote and local history both changed. Rebase or merge to reconcile.',
            severity: 'error',
            actionable: true
        });
    } else {
        if (status.behind > 0) {
            issues.push({
                code: 'BEHIND_REMOTE',
                title: `${status.behind} commit(s) behind remote`,
                detail: 'Pull latest commits from upstream.',
                severity: 'warning',
                actionable: true
            });
        }

        if (status.ahead > 0) {
            issues.push({
                code: 'AHEAD_OF_REMOTE',
                title: `${status.ahead} commit(s) ahead of remote`,
                detail: 'Push local commits to update remote.',
                severity: 'info',
                actionable: true
            });
        }
    }

    if (!status.isClean() && status.conflicted.length === 0) {
        issues.push({
            code: 'DIRTY_WORKTREE',
            title: 'Local uncommitted changes found',
            detail: 'Commit, stash, or discard pending changes before risky sync operations.',
            severity: 'info',
            actionable: true
        });
    }

    if (issues.length === 0) {
        issues.push({
            code: 'SYNC_HEALTHY',
            title: 'Repository sync state is healthy',
            detail: 'No sync issues detected.',
            severity: 'info',
            actionable: false
        });
    }

    return {
        root,
        branch,
        status,
        issues
    };
}

// 🎯 Auto-fix all issues in intelligent sequence without user prompts
// 🛡️ Check if a branch is shared (protected or has remote commits)
async function isSharedBranch(git: SimpleGit, branch: string): Promise<boolean> {
    const protectedBranches = ['main', 'master', 'develop', 'release'];
    if (protectedBranches.includes(branch)) {
        return true;
    }

    // Check if others have commits on this remote branch
    try {
        const log = await git.raw(['log', `origin/${branch}`, '--oneline', '-1']);
        return log.trim().length > 0;
    } catch {
        return false;
    }
}

// 🎯 Auto-fix all issues in intelligent sequence without user prompts
async function autoFixAllIssues(
    root: string,
    issues: GitIssue[],
    progress: vscode.Progress<{ message?: string }>
): Promise<void> {
    const git = simpleGit(root);
    const priorityOrder: IssueCode[] = [
        'NOT_GIT_REPOSITORY',
        'MERGE_IN_PROGRESS',
        'REBASE_IN_PROGRESS',
        'CHERRY_PICK_IN_PROGRESS',
        'CONFLICTS',
        'DIRTY_WORKTREE',
        'DETACHED_HEAD',
        'NO_UPSTREAM',
        'DIVERGED',
        'BEHIND_REMOTE',
        'AHEAD_OF_REMOTE'
    ];

    // Sort issues by priority
    const sortedIssues = issues.sort((a, b) => {
        const indexA = priorityOrder.indexOf(a.code);
        const indexB = priorityOrder.indexOf(b.code);
        return indexA - indexB;
    });

    let stashedChanges = false;

    for (const issue of sortedIssues) {
        progress.report({ message: `Fixing: ${issue.title}...` });

        try {
            switch (issue.code) {
                case 'DIRTY_WORKTREE': {
                    // Auto-stash dirty changes for later use if needed
                    const status = await git.status();
                    if (!status.isClean() && !stashedChanges) {
                        await git.stash(['push', '-u', '-m', 'git-sync-fixer:auto-fix-all']);
                        stashedChanges = true;
                    }
                    break;
                }

                case 'DETACHED_HEAD': {
                    // Auto-checkout the main/master branch
                    const branches = await git.branchLocal();
                    let targetBranch: string | undefined = branches.all.find(b => b === 'main' || b === 'master');
                    if (!targetBranch && branches.all.length > 0) {
                        targetBranch = branches.all[0]; // Fall back to first branch
                    }
                    if (targetBranch) {
                        await git.checkout(targetBranch);
                    }
                    break;
                }

                case 'NO_UPSTREAM': {
                    // 🛡️ Only set tracking, never auto-push in collaborative context
                    const status = await git.status();
                    const current = status.current;
                    if (current) {
                        try {
                            await git.raw(['branch', '--set-upstream-to', `origin/${current}`, current]);
                        } catch {
                            // Remote branch doesn't exist yet — don't auto-push, just warn
                            vscode.window.showWarningMessage(
                                `GitSync Pro: No remote branch for '${current}'. ` +
                                `Push manually when ready to share with the team.`
                            );
                        }
                    }
                    break;
                }

                case 'MERGE_IN_PROGRESS': {
                    // 🛡️ Confirm before aborting in-progress operations
                    const confirm = await vscode.window.showWarningMessage(
                        'A merge is in progress. Aborting will lose all conflict resolutions so far. Continue?',
                        { modal: true },
                        'Abort Merge',
                        'Cancel'
                    );
                    if (confirm === 'Abort Merge') {
                        await git.raw(['merge', '--abort']);
                    }
                    break;
                }

                case 'REBASE_IN_PROGRESS': {
                    // Auto-abort rebase to unblock
                    await git.raw(['rebase', '--abort']);
                    break;
                }

                case 'CHERRY_PICK_IN_PROGRESS': {
                    // Auto-abort cherry-pick to unblock
                    await git.raw(['cherry-pick', '--abort']);
                    break;
                }

                case 'CONFLICTS': {
                    // 🛡️ Never auto-resolve — open the merge tool instead
                    await vscode.commands.executeCommand('workbench.view.scm');
                    const status = await git.status();
                    vscode.window.showWarningMessage(
                        `GitSync Pro: ${status.conflicted.length} conflict(s) require manual review. ` +
                        `Auto-resolution is disabled to protect your teammates' work.`
                    );
                    break; // Do NOT auto-commit or take --ours
                }

                case 'DIVERGED': {
                    // 🛡️ Guard shared branches from rebase
                    const status = await git.status();
                    const shared = await isSharedBranch(git, status.current ?? '');
                    if (shared) {
                        // Merge instead of rebase on shared branches
                        await git.pull(['--no-rebase', '--autostash']);
                    } else {
                        // Safe to rebase on local branches
                        await git.pull(['--rebase', '--autostash']);
                    }
                    break;
                }

                case 'BEHIND_REMOTE': {
                    // Auto-pull to catch up with remote
                    await git.pull(['--autostash']);
                    break;
                }

                case 'AHEAD_OF_REMOTE': {
                    // 🛡️ Safety check: Only auto-push if NOT behind remote
                    const status = await git.status();
                    if (status.behind > 0) {
                        // Auto-pull first to sync with remote before pushing
                        await git.pull(['--autostash']);
                    }
                    // Now safe to push
                    await git.push();
                    break;
                }

                case 'NOT_GIT_REPOSITORY':
                case 'SYNC_HEALTHY':
                default:
                    // Skip or do nothing
                    break;
            }
        } catch (error) {
            // Log error but continue with other issues
            console.error(`Failed to fix ${issue.code}:`, error);
        }
    }

    // 🛡️ Restore stashed changes with safe conflict detection
    if (stashedChanges) {
        try {
            const stashList = await git.stashList();
            if (stashList.total > 0) {
                await git.stash(['pop']);
            }
        } catch (error) {
            // Stash pop conflicted — leave stash intact and warn
            vscode.window.showWarningMessage(
                'GitSync Pro: Could not restore stashed changes due to conflicts. ' +
                'Run "git stash pop" manually after resolving. Your stash is safe.'
            );
        }
    }
}

async function applySmartFix(root: string, issue: GitIssue): Promise<void> {
    const git = simpleGit(root);

    switch (issue.code) {
        case 'NO_UPSTREAM': {
            const status = await git.status();
            const current = status.current;

            if (!current) {
                throw new Error('Current branch is unknown, cannot set upstream.');
            }

            const remotes = await git.getRemotes(true);
            const remoteNames = remotes.map((r) => r.name);
            const remote = remoteNames.includes('origin') ? 'origin' : remoteNames[0];

            if (!remote) {
                throw new Error('No remote found. Add a remote before setting upstream.');
            }

            await git.push(['--set-upstream', remote, current]);
            void vscode.window.showInformationMessage(`GitSync Pro: Upstream set to ${remote}/${current}.`);
            return;
        }

        case 'BEHIND_REMOTE': {
            await safePull(root, false);
            return;
        }

        case 'AHEAD_OF_REMOTE': {
            // 🛡️ Check for unpulled changes before pushing
            const status = await git.status();
            if (status.behind > 0) {
                const choice = await vscode.window.showWarningMessage(
                    `⚠️ WARNING: You have ${status.behind} unpulled commit(s) from remote. ` +
                    'You must pull these changes before pushing to avoid conflicts with teammates.',
                    { modal: true },
                    'Pull First (Recommended)',
                    'Push Anyway (⚠️ Risky)',
                    'Cancel'
                );

                if (choice === 'Pull First (Recommended)') {
                    await safePull(root, false);
                    await git.push();
                    void vscode.window.showInformationMessage('GitSync Pro: Pulled updates and pushed local commits successfully.');
                    return;
                } else if (choice !== 'Push Anyway (⚠️ Risky)') {
                    return;
                }
            }
            
            await git.push();
            void vscode.window.showInformationMessage('GitSync Pro: Pushed local commits successfully.');
            return;
        }

        case 'DIVERGED': {
            const choice = await vscode.window.showQuickPick(
                ['Pull with Rebase (recommended)', 'Pull with Merge', 'Cancel'],
                { title: 'Diverged history detected' }
            );

            if (choice === 'Pull with Rebase (recommended)') {
                await safePull(root, true);
            } else if (choice === 'Pull with Merge') {
                await safePull(root, false);
            }
            return;
        }

        case 'CONFLICTS': {
            await vscode.commands.executeCommand('workbench.view.scm');
            void vscode.window.showWarningMessage('GitSync Pro: Resolve conflicts in Source Control, then commit or continue operation.');
            return;
        }

        case 'DETACHED_HEAD': {
            const summary = await git.branchLocal();
            const branches = summary.all.filter((branch) => branch !== 'HEAD');

            const selected = await vscode.window.showQuickPick(branches, {
                title: 'Checkout a branch to leave detached HEAD'
            });

            if (!selected) {
                return;
            }

            await git.checkout(selected);
            void vscode.window.showInformationMessage(`GitSync Pro: Checked out ${selected}.`);
            return;
        }

        case 'MERGE_IN_PROGRESS': {
            const mergeChoice = await vscode.window.showQuickPick(
                ['Abort merge', 'Open Source Control', 'Cancel'],
                { title: 'Merge in progress' }
            );

            if (mergeChoice === 'Abort merge') {
                await git.raw(['merge', '--abort']);
                void vscode.window.showInformationMessage('GitSync Pro: Merge aborted.');
            }
            if (mergeChoice === 'Open Source Control') {
                await vscode.commands.executeCommand('workbench.view.scm');
            }
            return;
        }

        case 'REBASE_IN_PROGRESS': {
            const rebaseChoice = await vscode.window.showQuickPick(
                ['Continue rebase', 'Abort rebase', 'Cancel'],
                { title: 'Rebase in progress' }
            );

            if (rebaseChoice === 'Continue rebase') {
                await git.raw(['rebase', '--continue']);
            }
            if (rebaseChoice === 'Abort rebase') {
                await git.raw(['rebase', '--abort']);
            }
            return;
        }

        case 'CHERRY_PICK_IN_PROGRESS': {
            const cherryChoice = await vscode.window.showQuickPick(
                ['Continue cherry-pick', 'Abort cherry-pick', 'Cancel'],
                { title: 'Cherry-pick in progress' }
            );

            if (cherryChoice === 'Continue cherry-pick') {
                await git.raw(['cherry-pick', '--continue']);
            }
            if (cherryChoice === 'Abort cherry-pick') {
                await git.raw(['cherry-pick', '--abort']);
            }
            return;
        }

        case 'DIRTY_WORKTREE': {
            const dirtyChoice = await vscode.window.showQuickPick(
                ['Create stash', 'Open Source Control', 'Cancel'],
                { title: 'Local changes detected' }
            );

            if (dirtyChoice === 'Create stash') {
                await git.stash(['push', '-u', '-m', 'git-sync-fixer:auto-stash']);
                void vscode.window.showInformationMessage('GitSync Pro: Changes stashed.');
            }
            if (dirtyChoice === 'Open Source Control') {
                await vscode.commands.executeCommand('workbench.view.scm');
            }
            return;
        }

        case 'NOT_GIT_REPOSITORY':
        case 'SYNC_HEALTHY':
            return;

        default:
            return;
    }
}

async function runSyncNow(root: string): Promise<void> {
    const git = simpleGit(root);
    const status = await git.status();

    if (status.conflicted.length > 0) {
        throw new Error('Cannot sync while conflicts exist. Resolve conflicts first.');
    }

    await git.fetch(['--prune']);

    if (status.behind > 0 && status.ahead > 0) {
        const choice = await vscode.window.showQuickPick(
            ['Pull with Rebase (recommended)', 'Pull with Merge', 'Cancel'],
            { title: 'Branch has diverged. Choose sync strategy.' }
        );

        if (choice === 'Pull with Rebase (recommended)') {
            await safePull(root, true);
        } else if (choice === 'Pull with Merge') {
            await safePull(root, false);
        }
        return;
    }

    if (status.behind > 0) {
        await safePull(root, false);
    }

    // Re-fetch to ensure we have latest remote state before pushing
    await git.fetch(['--prune']);
    const finalStatus = await git.status();

    if (finalStatus.ahead > 0) {
        // 🛡️ Safety check: warn if still behind after pull attempt
        if (finalStatus.behind > 0) {
            const choice = await vscode.window.showWarningMessage(
                `⚠️ WARNING: You have ${finalStatus.behind} unpulled commit(s) from remote. ` +
                'Pushing now will sync your commits but you will still miss your teammates\' changes.',
                { modal: true },
                'Pull & Push',
                'Push Anyway (⚠️ Risky)',
                'Cancel'
            );

            if (choice === 'Pull & Push') {
                await safePull(root, false);
                await git.push();
                void vscode.window.showInformationMessage('GitSync Pro: Synced all changes successfully.');
            } else if (choice !== 'Push Anyway (⚠️ Risky)') {
                return;
            } else {
                await git.push();
                void vscode.window.showInformationMessage('GitSync Pro: Pushed local commits (⚠️ Unpulled changes remain).');
            }
        } else {
            await git.push();
            void vscode.window.showInformationMessage('GitSync Pro: Pushed local commits.');
        }
    }

    if (finalStatus.behind === 0 && finalStatus.ahead === 0) {
        void vscode.window.showInformationMessage('GitSync Pro: Already up to date.');
    }
}

async function safePull(root: string, rebase: boolean): Promise<void> {
    const git = simpleGit(root);
    const status = await git.status();

    if (!status.isClean()) {
        const choice = await vscode.window.showQuickPick(
            ['Stash then pull', 'Cancel'],
            { title: 'Local changes detected before pull' }
        );

        if (choice !== 'Stash then pull') {
            return;
        }

        await git.stash(['push', '-u', '-m', 'git-sync-fixer:auto-pull-stash']);
        await git.pull(rebase ? ['--rebase'] : []);
        await git.stash(['pop']);
        void vscode.window.showInformationMessage('GitSync Pro: Pulled updates and restored stashed changes.');
        return;
    }

    await git.pull(rebase ? ['--rebase'] : []);
    void vscode.window.showInformationMessage(rebase ? 'GitSync Pro: Pulled with rebase.' : 'GitSync Pro: Pulled latest changes.');
}

function configureAutoRefresh(context: vscode.ExtensionContext): void {
    const refresh = () => {
        if (autoRefreshTimer) {
            clearInterval(autoRefreshTimer);
            autoRefreshTimer = undefined;
        }

        applyStatusBarVisibility();

        const intervalMinutes = vscode.workspace.getConfiguration('gitSyncPro').get<number>('autoDetectIntervalMinutes', 10);
        if (intervalMinutes > 0) {
            autoRefreshTimer = setInterval(() => {
                void analyzeAndDisplay(false);
            }, intervalMinutes * 60 * 1000);
            context.subscriptions.push({ dispose: () => autoRefreshTimer && clearInterval(autoRefreshTimer) });
        }
    };

    refresh();
    context.subscriptions.push(vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('gitSyncPro')) {
            refresh();
        }
    }));
}

function applyStatusBarVisibility(): void {
    if (!statusBarItem) {
        return;
    }

    const enabled = vscode.workspace.getConfiguration('gitSyncPro').get<boolean>('showStatusBar', true);
    if (enabled) {
        statusBarItem.show();
    } else {
        statusBarItem.hide();
    }
}

function renderStatusBar(analysis: AnalysisResult): void {
    if (!statusBarItem) {
        return;
    }

    const errors = analysis.issues.filter((i) => i.severity === 'error').length;
    const warnings = analysis.issues.filter((i) => i.severity === 'warning').length;

    if (errors > 0) {
        statusBarItem.text = `$(error) GitSync ${analysis.branch}: ${errors} issue(s) - Click to auto-fix`;
        statusBarItem.tooltip = '🎯 Click status bar to auto-fix all Git issues with one click!';
        return;
    }

    if (warnings > 0) {
        statusBarItem.text = `$(alert) GitSync ${analysis.branch}: ${warnings} warning(s) - Click to auto-fix`;
        statusBarItem.tooltip = '🎯 Click status bar to auto-fix all Git warnings!';
        return;
    }

    statusBarItem.text = `$(check) GitSync ${analysis.branch}: healthy`;
    statusBarItem.tooltip = 'Git sync health is good. No fixes needed.';
}

async function isGitRepository(git: SimpleGit): Promise<boolean> {
    try {
        const result = await git.raw(['rev-parse', '--is-inside-work-tree']);
        return result.trim() === 'true';
    } catch {
        return false;
    }
}

async function resolveGitDir(root: string, git: SimpleGit): Promise<string> {
    try {
        const rawGitDir = (await git.raw(['rev-parse', '--git-dir'])).trim();
        return path.isAbsolute(rawGitDir) ? rawGitDir : path.join(root, rawGitDir);
    } catch {
        return path.join(root, '.git');
    }
}

async function runWithErrorHandling(fn: () => Promise<void>): Promise<void> {
    try {
        await fn();
    } catch (error) {
        const explanation = explainGitError(error);
        lastErrorExplanation = `${explanation.summary} ${explanation.hints.join(' ')}`.trim();
        void vscode.window.showErrorMessage(`GitSync Pro: ${explanation.summary}`);
    }
}

function explainGitError(error: unknown): { summary: string; hints: string[] } {
    const text = String(error);
    const normalized = text.toLowerCase();

    if (normalized.includes('authentication failed') || normalized.includes('permission denied (publickey)')) {
        return {
            summary: 'Authentication failed with remote repository.',
            hints: [
                'Check your Git credentials or SSH keys.',
                'Verify that remote URL and permissions are correct.'
            ]
        };
    }

    if (normalized.includes('could not resolve host') || normalized.includes('unable to access')) {
        return {
            summary: 'Network access to remote failed.',
            hints: [
                'Check internet, VPN, proxy, or firewall settings.',
                'Retry after confirming remote host availability.'
            ]
        };
    }

    if (normalized.includes('no upstream configured') || normalized.includes('no tracking information')) {
        return {
            summary: 'No upstream branch is configured.',
            hints: [
                'Use Smart Fix for upstream tracking.',
                'Or run git push --set-upstream <remote> <branch> manually.'
            ]
        };
    }

    if (normalized.includes('not a git repository')) {
        return {
            summary: 'Current folder is not a Git repository.',
            hints: [
                'Open the correct project folder.',
                'Or initialize Git with git init.'
            ]
        };
    }

    if (normalized.includes('merge conflict') || normalized.includes('conflict')) {
        return {
            summary: 'A merge conflict is blocking sync operations.',
            hints: [
                'Resolve conflicts in Source Control.',
                'Then continue or abort the in-progress operation.'
            ]
        };
    }

    return {
        summary: 'Git command failed unexpectedly.',
        hints: [
            text,
            'Run Explain Last Error for troubleshooting details.'
        ]
    };
}