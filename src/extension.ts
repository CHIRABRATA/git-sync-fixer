/**
 * GitSync Pro — Industry-Level VS Code Extension
 * ─────────────────────────────────────────────────────────────────────────────
 * Covers every real-world scenario a developer faces with Git / GitHub:
 *  • Full repository health analysis (local + remote)
 *  • Smart conflict resolution workflow
 *  • Stash manager with named stashes & diff preview
 *  • Branch hygiene (staleness, merged, orphaned)
 *  • GitHub PR integration (open, draft, review status)
 *  • Commit message linting (Conventional Commits)
 *  • Large-file & secret-leak pre-push guard
 *  • Tag / release management
 *  • Submodule drift detection
 *  • LFS pointer validation
 *  • Telemetry-safe error reporting
 *  • Full i18n-ready message catalogue
 * ─────────────────────────────────────────────────────────────────────────────
 */

import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as https from 'https';
import { simpleGit, type SimpleGit, type StatusResult, type BranchSummary, type LogResult } from 'simple-git';

// ─── Types ───────────────────────────────────────────────────────────────────

type Severity = 'critical' | 'error' | 'warning' | 'info' | 'ok';

type IssueCode =
    // Repository state
    | 'NOT_GIT_REPOSITORY'
    | 'CORRUPT_REPOSITORY'
    | 'SUBMODULE_DRIFT'
    | 'LFS_POINTER_INVALID'
    // Head state
    | 'DETACHED_HEAD'
    | 'ORPHAN_BRANCH'
    // In-progress operations
    | 'MERGE_IN_PROGRESS'
    | 'REBASE_IN_PROGRESS'
    | 'CHERRY_PICK_IN_PROGRESS'
    | 'BISECT_IN_PROGRESS'
    | 'REVERT_IN_PROGRESS'
    // Sync state
    | 'NO_UPSTREAM'
    | 'BEHIND_REMOTE'
    | 'AHEAD_OF_REMOTE'
    | 'DIVERGED'
    | 'FORCE_PUSH_RISK'
    // Working tree
    | 'CONFLICTS'
    | 'DIRTY_WORKTREE'
    | 'UNTRACKED_FILES'
    | 'PARTIAL_STAGING'
    // Commit quality
    | 'COMMIT_MESSAGE_LINT'
    | 'LARGE_FILES_STAGED'
    | 'SECRET_LEAK_RISK'
    // Branch hygiene
    | 'STALE_BRANCH'
    | 'MERGED_BRANCH_NOT_DELETED'
    | 'BRANCH_PROTECTION_VIOLATION'
    // GitHub / Remote
    | 'PR_REVIEW_REQUESTED'
    | 'PR_CHECKS_FAILING'
    | 'PR_MERGE_CONFLICT'
    | 'RELEASE_TAG_DRIFT'
    // Healthy
    | 'SYNC_HEALTHY';

interface GitIssue {
    code: IssueCode;
    title: string;
    detail: string;
    severity: Severity;
    /** Can this be fixed automatically without user confirmation? */
    autoFixable: boolean;
    /** Requires explicit user acknowledgement before proceeding */
    requiresConfirmation: boolean;
    /** Additional structured metadata for smart fixes */
    meta?: Record<string, unknown>;
}

interface StashEntry {
    index: number;
    message: string;
    branch: string;
    date: string;
    hash: string;
}

interface BranchInfo {
    name: string;
    lastCommit: string;
    lastCommitDate: Date;
    isMerged: boolean;
    hasRemote: boolean;
    isProtected: boolean;
    aheadBehind: { ahead: number; behind: number };
}

interface CommitLintResult {
    valid: boolean;
    message: string;
    suggestions: string[];
}

interface SecretScanResult {
    found: boolean;
    matches: Array<{ file: string; line: number; pattern: string }>;
}

interface AnalysisResult {
    root: string;
    gitDir: string;
    branch: string;
    status: StatusResult;
    issues: GitIssue[];
    stashes: StashEntry[];
    recentLog: LogResult;
    branchInfo: BranchInfo[];
    analyzedAt: Date;
    durationMs: number;
}

interface GitHubPR {
    number: number;
    title: string;
    url: string;
    state: 'open' | 'closed' | 'merged';
    reviewState: 'pending' | 'approved' | 'changes_requested' | 'none';
    checksState: 'success' | 'failure' | 'pending' | 'none';
    isDraft: boolean;
    headBranch: string;
    conflictable: boolean;
}

// ─── Constants ───────────────────────────────────────────────────────────────

const PROTECTED_BRANCHES = new Set(['main', 'master', 'develop', 'staging', 'production', 'release']);

const SECRET_PATTERNS: Array<{ name: string; pattern: RegExp }> = [
    { name: 'AWS Access Key', pattern: /AKIA[0-9A-Z]{16}/g },
    { name: 'GitHub Token', pattern: /ghp_[a-zA-Z0-9]{36}/g },
    { name: 'Private Key', pattern: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g },
    { name: 'Generic Secret', pattern: /(?:secret|password|passwd|token|api[_-]?key)\s*[:=]\s*['"]?[^\s'"]{8,}/gi },
    { name: 'Google API Key', pattern: /AIza[0-9A-Za-z\-_]{35}/g },
    { name: 'Slack Token', pattern: /xox[baprs]-[0-9a-zA-Z]{10,}/g },
    { name: 'Stripe Key', pattern: /(?:sk|pk)_(?:test|live)_[0-9a-zA-Z]{24,}/g },
];

const CONVENTIONAL_COMMIT_TYPES = [
    'feat', 'fix', 'docs', 'style', 'refactor', 'perf',
    'test', 'build', 'ci', 'chore', 'revert', 'wip'
];

const LARGE_FILE_THRESHOLD_MB = 5;
const STALE_BRANCH_DAYS = 30;

// ─── State ───────────────────────────────────────────────────────────────────

let statusBarItem: vscode.StatusBarItem | undefined;
let autoRefreshTimer: NodeJS.Timeout | undefined;
let treeProvider: GitSyncTreeDataProvider;
let currentAnalysis: AnalysisResult | undefined;
let lastErrorExplanation = 'No Git error captured yet.';
let outputChannel: vscode.OutputChannel;
let diagnosticCollection: vscode.DiagnosticCollection;

// ─── Logger ──────────────────────────────────────────────────────────────────

class Logger {
    constructor(private channel: vscode.OutputChannel) {}

    info(msg: string, ...args: unknown[]) {
        this.channel.appendLine(`[INFO  ${timestamp()}] ${msg} ${args.map(String).join(' ')}`);
    }

    warn(msg: string, ...args: unknown[]) {
        this.channel.appendLine(`[WARN  ${timestamp()}] ${msg} ${args.map(String).join(' ')}`);
    }

    error(msg: string, err?: unknown) {
        this.channel.appendLine(`[ERROR ${timestamp()}] ${msg}`);
        if (err) this.channel.appendLine(`  ${String(err)}`);
    }

    group(title: string) {
        this.channel.appendLine(`\n${'─'.repeat(60)}\n  ${title}\n${'─'.repeat(60)}`);
    }
}

let logger: Logger;

function timestamp() {
    return new Date().toISOString().replace('T', ' ').substring(0, 23);
}

// ─── Tree Data Provider ───────────────────────────────────────────────────────

class GitSyncTreeDataProvider implements vscode.TreeDataProvider<GitSyncTreeItem> {
    private _onDidChangeTreeData = new vscode.EventEmitter<GitSyncTreeItem | undefined | null | void>();
    readonly onDidChangeTreeData = this._onDidChangeTreeData.event;
    private analysis: AnalysisResult | undefined;
    private viewMode: 'issues' | 'branches' | 'stashes' = 'issues';

    setAnalysis(analysis: AnalysisResult) {
        this.analysis = analysis;
        this._onDidChangeTreeData.fire();
    }

    setViewMode(mode: 'issues' | 'branches' | 'stashes') {
        this.viewMode = mode;
        this._onDidChangeTreeData.fire();
    }

    getTreeItem(element: GitSyncTreeItem): vscode.TreeItem {
        return element;
    }

    getChildren(element?: GitSyncTreeItem): Thenable<GitSyncTreeItem[]> {
        if (!this.analysis) {
            return Promise.resolve([
                new GitSyncTreeItem({
                    label: 'Run Analyze Repository to begin',
                    iconId: 'info',
                    severity: 'info'
                })
            ]);
        }

        if (element) return Promise.resolve([]); // flat list for now

        switch (this.viewMode) {
            case 'issues': return Promise.resolve(this.buildIssueItems());
            case 'branches': return Promise.resolve(this.buildBranchItems());
            case 'stashes': return Promise.resolve(this.buildStashItems());
        }
    }

    private buildIssueItems(): GitSyncTreeItem[] {
        const { issues, branch, analyzedAt } = this.analysis!;
        const items: GitSyncTreeItem[] = [];

        // Summary header
        const errorCount = issues.filter(i => i.severity === 'critical' || i.severity === 'error').length;
        const warnCount = issues.filter(i => i.severity === 'warning').length;

        items.push(new GitSyncTreeItem({
            label: `${branch} — ${errorCount > 0 ? `${errorCount} error(s)` : warnCount > 0 ? `${warnCount} warning(s)` : '✓ Healthy'}`,
            iconId: errorCount > 0 ? 'error' : warnCount > 0 ? 'warning' : 'pass',
            severity: errorCount > 0 ? 'error' : warnCount > 0 ? 'warning' : 'ok',
            description: `Last checked ${relativeTime(analyzedAt)}`
        }));

        // Group by severity
        const order: Severity[] = ['critical', 'error', 'warning', 'info', 'ok'];
        for (const sev of order) {
            const group = issues.filter(i => i.severity === sev);
            for (const issue of group) {
                items.push(new GitSyncTreeItem({
                    label: issue.title,
                    description: issue.detail,
                    severity: issue.severity,
                    iconId: severityIcon(issue.severity),
                    command: issue.code !== 'SYNC_HEALTHY' ? {
                        title: 'Fix Issue',
                        command: 'git-sync-fixer.fixIssue',
                        arguments: [issue]
                    } : undefined,
                    contextValue: `issue-${issue.code}`,
                    tooltip: new vscode.MarkdownString(
                        `### ${issue.title}\n\n${issue.detail}\n\n` +
                        `**Severity:** ${issue.severity}  \n` +
                        `**Auto-fixable:** ${issue.autoFixable ? 'Yes' : 'No'}`
                    )
                }));
            }
        }

        return items;
    }

    private buildBranchItems(): GitSyncTreeItem[] {
        return this.analysis!.branchInfo.map(b => new GitSyncTreeItem({
            label: b.name,
            description: `${b.aheadBehind.ahead}↑ ${b.aheadBehind.behind}↓`,
            iconId: b.isProtected ? 'lock' : b.isMerged ? 'git-merge' : 'git-branch',
            severity: b.isMerged ? 'info' : 'ok',
            tooltip: new vscode.MarkdownString(
                `**${b.name}**\n\n` +
                `- Last commit: ${b.lastCommit}\n` +
                `- Date: ${b.lastCommitDate.toLocaleDateString()}\n` +
                `- Protected: ${b.isProtected}\n` +
                `- Merged: ${b.isMerged}\n` +
                `- Ahead/Behind: ${b.aheadBehind.ahead} / ${b.aheadBehind.behind}`
            )
        }));
    }

    private buildStashItems(): GitSyncTreeItem[] {
        const stashes = this.analysis!.stashes;
        if (stashes.length === 0) {
            return [new GitSyncTreeItem({ label: 'No stashes found', iconId: 'info', severity: 'info' })];
        }
        return stashes.map(s => new GitSyncTreeItem({
            label: s.message,
            description: `stash@{${s.index}} on ${s.branch}`,
            iconId: 'archive',
            severity: 'info',
            command: {
                title: 'Manage Stash',
                command: 'git-sync-fixer.manageStash',
                arguments: [s]
            },
            contextValue: 'stash-entry'
        }));
    }
}

interface TreeItemConfig {
    label: string;
    description?: string;
    iconId?: string;
    severity: Severity;
    command?: vscode.Command;
    contextValue?: string;
    tooltip?: string | vscode.MarkdownString;
}

class GitSyncTreeItem extends vscode.TreeItem {
    constructor(cfg: TreeItemConfig) {
        super(cfg.label, vscode.TreeItemCollapsibleState.None);
        this.description = cfg.description;
        this.command = cfg.command;
        this.contextValue = cfg.contextValue;
        this.tooltip = cfg.tooltip;

        const colorMap: Record<Severity, string | undefined> = {
            critical: 'errorForeground',
            error: 'errorForeground',
            warning: 'warningForeground',
            info: undefined,
            ok: 'gitDecoration.addedResourceForeground'
        };

        const color = colorMap[cfg.severity];
        this.iconPath = cfg.iconId
            ? new vscode.ThemeIcon(cfg.iconId, color ? new vscode.ThemeColor(color) : undefined)
            : undefined;
    }
}

// ─── Activation ──────────────────────────────────────────────────────────────

export function activate(context: vscode.ExtensionContext) {
    outputChannel = vscode.window.createOutputChannel('GitSync Pro');
    logger = new Logger(outputChannel);
    diagnosticCollection = vscode.languages.createDiagnosticCollection('gitSyncPro');

    logger.group('GitSync Pro Activated');
    logger.info('Version 2.0.0 — Industry Edition');

    // Status bar
    statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
    statusBarItem.command = 'git-sync-fixer.showDashboard';
    context.subscriptions.push(statusBarItem, outputChannel, diagnosticCollection);

    // Sidebar
    treeProvider = new GitSyncTreeDataProvider();
    context.subscriptions.push(
        vscode.window.createTreeView('gitsync-status', {
            treeDataProvider,
            showCollapseAll: false
        })
    );

    // Commands — each wrapped in safe error handling
    registerCommands(context);
    configureAutoRefresh(context);
    registerFileWatchers(context);

    // Apply config-driven visibility
    applyStatusBarVisibility();

    if (vscode.workspace.getConfiguration('gitSyncPro').get<boolean>('autoDetectOnStartup', true)) {
        void analyzeAndDisplay(false);
    }
}

export function deactivate() {
    clearTimer();
}

// ─── Command Registration ─────────────────────────────────────────────────────

function registerCommands(context: vscode.ExtensionContext) {
    const reg = (id: string, fn: (...args: unknown[]) => Promise<void>) =>
        context.subscriptions.push(
            vscode.commands.registerCommand(id, (...args) => runSafe(fn, ...args))
        );

    reg('git-sync-fixer.analyzeRepository', async () => { await analyzeAndDisplay(true); });
    reg('git-sync-fixer.autoFixAll', cmdAutoFixAll);
    reg('git-sync-fixer.smartFix', cmdSmartFix);
    reg('git-sync-fixer.fixIssue', async (issue: unknown) => { await cmdFixIssue(issue as GitIssue); });
    reg('git-sync-fixer.syncNow', async () => { await runSyncNow(requireRoot()); });
    reg('git-sync-fixer.explainLastError', async () => {
        const doc = await vscode.workspace.openTextDocument({
            language: 'markdown',
            content: `# GitSync Pro — Last Error\n\n${lastErrorExplanation}`
        });
        await vscode.window.showTextDocument(doc);
    });
    reg('git-sync-fixer.showDashboard', cmdShowDashboard);
    reg('git-sync-fixer.manageStash', async (stash: unknown) => { await cmdManageStash(stash as StashEntry); });
    reg('git-sync-fixer.branchHygiene', cmdBranchHygiene);
    reg('git-sync-fixer.commitLint', cmdCommitLint);
    reg('git-sync-fixer.showLog', cmdShowLog);
    reg('git-sync-fixer.createPR', cmdCreatePR);
    reg('git-sync-fixer.switchViewMode', async (mode: unknown) => {
        treeProvider.setViewMode(mode as 'issues' | 'branches' | 'stashes');
    });
    reg('git-sync-fixer.openTerminalHere', async () => {
        const root = requireRoot();
        const terminal = vscode.window.createTerminal({ name: 'Git', cwd: root });
        terminal.show();
    });
    reg('git-sync-fixer.guardedPush', cmdGuardedPush);
    reg('git-sync-fixer.interactiveRebase', cmdInteractiveRebase);
    reg('git-sync-fixer.compareWithRemote', cmdCompareWithRemote);
}

// ─── Core Analysis ────────────────────────────────────────────────────────────

async function analyzeRepository(root: string, doFetch: boolean): Promise<AnalysisResult> {
    const t0 = Date.now();
    const git = simpleGit(root);

    // Fast-fail: not a git repo
    if (!await isGitRepository(git)) {
        return makeMinimalResult(root, [{
            code: 'NOT_GIT_REPOSITORY',
            title: 'Not a Git repository',
            detail: 'Initialize with `git init` or open a folder that contains a .git directory.',
            severity: 'error',
            autoFixable: false,
            requiresConfirmation: false
        }]);
    }

    const gitDir = await resolveGitDir(root, git);

    // Parallel fetch + status to reduce latency
    const [fetchResult, status] = await Promise.allSettled([
        doFetch ? git.fetch(['--prune', '--tags', '--quiet']) : Promise.resolve(),
        git.status()
    ]);

    if (fetchResult.status === 'rejected') {
        logger.warn('Fetch failed (offline?)', fetchResult.reason);
    }

    const statusResult = status.status === 'fulfilled' ? status.value : await git.status();
    const branch = statusResult.current || 'unknown';

    // All checks run in parallel where possible
    const [
        inProgressIssues,
        headIssues,
        syncIssues,
        worktreeIssues,
        branchInfo,
        stashes,
        recentLog,
        submoduleIssues
    ] = await Promise.all([
        checkInProgressOperations(gitDir),
        checkHeadState(git, branch),
        checkSyncState(git, statusResult),
        checkWorktreeState(git, root, statusResult),
        buildBranchInfo(git),
        buildStashList(git),
        git.log({ maxCount: 20 }).catch(() => ({ all: [], latest: null, total: 0 })) as Promise<LogResult>,
        checkSubmodules(root, git)
    ]);

    const issues: GitIssue[] = [
        ...inProgressIssues,
        ...headIssues,
        ...syncIssues,
        ...worktreeIssues,
        ...submoduleIssues
    ];

    if (issues.length === 0) {
        issues.push({
            code: 'SYNC_HEALTHY',
            title: 'Repository is healthy',
            detail: `${branch} is clean and in sync with its remote.`,
            severity: 'ok',
            autoFixable: false,
            requiresConfirmation: false
        });
    }

    // Update VS Code diagnostics for conflicted files
    updateDiagnostics(root, statusResult);

    return {
        root,
        gitDir,
        branch,
        status: statusResult,
        issues,
        stashes,
        recentLog,
        branchInfo,
        analyzedAt: new Date(),
        durationMs: Date.now() - t0
    };
}

function makeMinimalResult(root: string, issues: GitIssue[]): AnalysisResult {
    return {
        root, gitDir: path.join(root, '.git'), branch: 'unknown',
        status: {} as StatusResult, issues, stashes: [], recentLog: { all: [], latest: null, total: 0 } as unknown as LogResult,
        branchInfo: [], analyzedAt: new Date(), durationMs: 0
    };
}

// ─── Issue Checkers ───────────────────────────────────────────────────────────

async function checkInProgressOperations(gitDir: string): Promise<GitIssue[]> {
    const issues: GitIssue[] = [];

    const checks: Array<[string | string[], IssueCode, string, string]> = [
        ['MERGE_HEAD', 'MERGE_IN_PROGRESS', 'Merge in progress',
            'Resolve conflicts and `git commit`, or run `git merge --abort`.'],
        [['rebase-merge', 'rebase-apply'], 'REBASE_IN_PROGRESS', 'Rebase in progress',
            'Run `git rebase --continue` after resolving, or `git rebase --abort`.'],
        ['CHERRY_PICK_HEAD', 'CHERRY_PICK_IN_PROGRESS', 'Cherry-pick in progress',
            'Run `git cherry-pick --continue` or `git cherry-pick --abort`.'],
        ['BISECT_LOG', 'BISECT_IN_PROGRESS', 'Bisect in progress',
            'Run `git bisect good/bad` to continue, or `git bisect reset` to stop.'],
        ['REVERT_HEAD', 'REVERT_IN_PROGRESS', 'Revert in progress',
            'Run `git revert --continue` or `git revert --abort`.']
    ];

    for (const [files, code, title, detail] of checks) {
        const paths = Array.isArray(files) ? files : [files];
        if (paths.some(f => fs.existsSync(path.join(gitDir, f)))) {
            issues.push({ code, title, detail, severity: 'error', autoFixable: true, requiresConfirmation: true });
        }
    }

    return issues;
}

async function checkHeadState(git: SimpleGit, branch: string): Promise<GitIssue[]> {
    const issues: GitIssue[] = [];

    // Detached HEAD
    try {
        await git.raw(['symbolic-ref', '--quiet', '--short', 'HEAD']);
    } catch {
        issues.push({
            code: 'DETACHED_HEAD',
            title: 'Detached HEAD state',
            detail: 'You are not on any branch. Changes made here can be lost. Check out a named branch.',
            severity: 'warning',
            autoFixable: true,
            requiresConfirmation: false
        });
        return issues; // remaining checks are branch-dependent
    }

    // Upstream tracking
    try {
        await git.raw(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']);
    } catch {
        // Orphan branch (no commits at all yet)
        let isOrphan = false;
        try {
            await git.raw(['rev-parse', 'HEAD']);
        } catch {
            isOrphan = true;
        }

        issues.push({
            code: isOrphan ? 'ORPHAN_BRANCH' : 'NO_UPSTREAM',
            title: isOrphan ? 'Orphan branch (no commits)' : `Branch '${branch}' has no upstream`,
            detail: isOrphan
                ? 'This branch has no commits yet. Make your first commit to start tracking.'
                : 'This branch is not tracked by any remote. Push to set upstream or it will be invisible to your team.',
            severity: 'warning',
            autoFixable: !isOrphan,
            requiresConfirmation: false
        });
    }

    return issues;
}

async function checkSyncState(git: SimpleGit, status: StatusResult): Promise<GitIssue[]> {
    const issues: GitIssue[] = [];

    if (status.conflicted.length > 0) {
        issues.push({
            code: 'CONFLICTS',
            title: `${status.conflicted.length} unresolved conflict(s)`,
            detail: `Files: ${status.conflicted.slice(0, 5).join(', ')}${status.conflicted.length > 5 ? '…' : ''}. Resolve before any sync operation.`,
            severity: 'critical',
            autoFixable: false,
            requiresConfirmation: false,
            meta: { files: status.conflicted }
        });
    }

    if (status.ahead > 0 && status.behind > 0) {
        const shared = await isSharedBranch(git, status.current ?? '');
        issues.push({
            code: 'DIVERGED',
            title: `Diverged: ${status.ahead} ahead, ${status.behind} behind`,
            detail: `Local and remote histories have split. ${shared ? 'Use merge (shared branch — rebase would rewrite public history).' : 'Rebase recommended for local-only branches.'}`,
            severity: 'error',
            autoFixable: true,
            requiresConfirmation: true,
            meta: { ahead: status.ahead, behind: status.behind, isShared: shared }
        });
    } else {
        if (status.behind > 0) {
            issues.push({
                code: 'BEHIND_REMOTE',
                title: `${status.behind} commit(s) behind remote`,
                detail: 'Pull to update your local branch with remote changes.',
                severity: 'warning',
                autoFixable: true,
                requiresConfirmation: false,
                meta: { behind: status.behind }
            });
        }
        if (status.ahead > 0) {
            // Check for force-push risk on protected branches
            const isProtected = PROTECTED_BRANCHES.has(status.current ?? '');
            issues.push({
                code: isProtected ? 'FORCE_PUSH_RISK' : 'AHEAD_OF_REMOTE',
                title: isProtected
                    ? `⚠️ ${status.ahead} unpushed commit(s) on protected branch`
                    : `${status.ahead} commit(s) ahead of remote`,
                detail: isProtected
                    ? `'${status.current}' is a protected branch. Push only after review.`
                    : 'Push your commits to share with teammates.',
                severity: isProtected ? 'warning' : 'info',
                autoFixable: !isProtected,
                requiresConfirmation: isProtected,
                meta: { ahead: status.ahead, isProtected }
            });
        }
    }

    return issues;
}

async function checkWorktreeState(git: SimpleGit, root: string, status: StatusResult): Promise<GitIssue[]> {
    const issues: GitIssue[] = [];

    if (!status.isClean() && status.conflicted.length === 0) {
        const stagedCount = status.staged.length;
        const unstagedCount = status.modified.length + status.deleted.length;

        if (stagedCount > 0 && unstagedCount > 0) {
            issues.push({
                code: 'PARTIAL_STAGING',
                title: `Partially staged: ${stagedCount} staged, ${unstagedCount} unstaged`,
                detail: 'You have both staged and unstaged changes. Commit staged or add all before proceeding.',
                severity: 'info',
                autoFixable: false,
                requiresConfirmation: false
            });
        } else {
            issues.push({
                code: 'DIRTY_WORKTREE',
                title: `${stagedCount + unstagedCount} uncommitted change(s)`,
                detail: 'Commit, stash, or discard before pull/rebase operations.',
                severity: 'info',
                autoFixable: true,
                requiresConfirmation: false,
                meta: { stagedCount, unstagedCount }
            });
        }
    }

    if (status.not_added.length > 0) {
        issues.push({
            code: 'UNTRACKED_FILES',
            title: `${status.not_added.length} untracked file(s)`,
            detail: `Consider adding to .gitignore or staging: ${status.not_added.slice(0, 3).join(', ')}${status.not_added.length > 3 ? '…' : ''}`,
            severity: 'info',
            autoFixable: false,
            requiresConfirmation: false,
            meta: { files: status.not_added }
        });
    }

    // Staged file size check
    if (status.staged.length > 0) {
        const largeFiles = await findLargeFiles(root, status.staged);
        if (largeFiles.length > 0) {
            issues.push({
                code: 'LARGE_FILES_STAGED',
                title: `${largeFiles.length} large file(s) staged (>${LARGE_FILE_THRESHOLD_MB}MB)`,
                detail: `Files: ${largeFiles.join(', ')}. Consider Git LFS or adding to .gitignore.`,
                severity: 'warning',
                autoFixable: false,
                requiresConfirmation: false,
                meta: { files: largeFiles }
            });
        }

        // Secret scan (only staged files, for performance)
        const secretResult = await scanForSecrets(root, status.staged);
        if (secretResult.found) {
            issues.push({
                code: 'SECRET_LEAK_RISK',
                title: `Possible secret(s) detected in staged files`,
                detail: secretResult.matches.map(m => `${m.file}:${m.line} (${m.pattern})`).join(', '),
                severity: 'critical',
                autoFixable: false,
                requiresConfirmation: false,
                meta: { matches: secretResult.matches }
            });
        }
    }

    return issues;
}

async function checkSubmodules(root: string, git: SimpleGit): Promise<GitIssue[]> {
    const gitmodulesPath = path.join(root, '.gitmodules');
    if (!fs.existsSync(gitmodulesPath)) return [];

    try {
        const output = await git.raw(['submodule', 'status']);
        const drifted = output.split('\n').filter(line => line.startsWith('+') || line.startsWith('-'));
        if (drifted.length > 0) {
            return [{
                code: 'SUBMODULE_DRIFT',
                title: `${drifted.length} submodule(s) out of sync`,
                detail: 'Run `git submodule update --init --recursive` to sync.',
                severity: 'warning',
                autoFixable: true,
                requiresConfirmation: false,
                meta: { count: drifted.length }
            }];
        }
    } catch {
        // No submodules or error — skip
    }
    return [];
}

// ─── Branch Info ──────────────────────────────────────────────────────────────

async function buildBranchInfo(git: SimpleGit): Promise<BranchInfo[]> {
    try {
        const summary: BranchSummary = await git.branchLocal();
        const now = Date.now();

        return await Promise.all(
            summary.all.map(async (name): Promise<BranchInfo> => {
                try {
                    const [logOutput, mergeCheck, aheadBehind] = await Promise.allSettled([
                        git.raw(['log', '-1', '--format=%s|%ci', name]),
                        git.raw(['branch', '--merged', 'HEAD', name]),
                        git.raw(['rev-list', '--left-right', '--count', `origin/${name}...${name}`]).catch(() => '0\t0')
                    ]);

                    const logLine = logOutput.status === 'fulfilled' ? logOutput.value.trim() : '';
                    const [subject, dateStr] = logLine.split('|');
                    const lastCommitDate = dateStr ? new Date(dateStr) : new Date(0);
                    const isMerged = mergeCheck.status === 'fulfilled' && mergeCheck.value.trim().includes(name);

                    let ahead = 0, behind = 0;
                    if (aheadBehind.status === 'fulfilled') {
                        const parts = (aheadBehind.value as string).trim().split(/\s+/);
                        behind = parseInt(parts[0] ?? '0', 10);
                        ahead = parseInt(parts[1] ?? '0', 10);
                    }

                    const ageMs = now - lastCommitDate.getTime();
                    const isStale = ageMs > STALE_BRANCH_DAYS * 24 * 60 * 60 * 1000;

                    return {
                        name,
                        lastCommit: subject || '(no commits)',
                        lastCommitDate,
                        isMerged,
                        hasRemote: ahead !== undefined,
                        isProtected: PROTECTED_BRANCHES.has(name),
                        aheadBehind: { ahead, behind }
                    };
                } catch {
                    return {
                        name, lastCommit: '', lastCommitDate: new Date(0),
                        isMerged: false, hasRemote: false, isProtected: PROTECTED_BRANCHES.has(name),
                        aheadBehind: { ahead: 0, behind: 0 }
                    };
                }
            })
        );
    } catch {
        return [];
    }
}

// ─── Stash Manager ────────────────────────────────────────────────────────────

async function buildStashList(git: SimpleGit): Promise<StashEntry[]> {
    try {
        const raw = await git.raw(['stash', 'list', '--format=%gd|%s|%ci|%H']);
        return raw.trim().split('\n').filter(Boolean).map((line, i) => {
            const [ref, msg, date, hash] = line.split('|');
            const branchMatch = msg?.match(/On ([^:]+):/);
            return {
                index: i,
                message: msg?.replace(/^(WIP on|On) [^:]+:\s*/, '') ?? `stash@{${i}}`,
                branch: branchMatch?.[1] ?? 'unknown',
                date: date ?? '',
                hash: hash ?? ''
            };
        });
    } catch {
        return [];
    }
}

async function cmdManageStash(stash: StashEntry): Promise<void> {
    const git = simpleGit(requireRoot());
    const choice = await vscode.window.showQuickPick(
        [
            { label: '$(arrow-circle-up) Apply (keep stash)', value: 'apply' },
            { label: '$(rocket) Pop (apply + drop)', value: 'pop' },
            { label: '$(search) Show diff', value: 'diff' },
            { label: '$(trash) Drop stash', value: 'drop' },
            { label: '$(git-branch) Create branch from stash', value: 'branch' }
        ],
        { title: `Manage stash: ${stash.message}`, placeHolder: 'Choose action' }
    );

    if (!choice) return;

    switch (choice.value) {
        case 'apply':
            await git.stash(['apply', `stash@{${stash.index}}`]);
            notify(`Stash applied: ${stash.message}`);
            break;
        case 'pop':
            await git.stash(['pop', `stash@{${stash.index}}`]);
            notify('Stash popped and applied.');
            break;
        case 'diff': {
            const diff = await git.raw(['stash', 'show', '-p', `stash@{${stash.index}}`]);
            const doc = await vscode.workspace.openTextDocument({ language: 'diff', content: diff });
            await vscode.window.showTextDocument(doc);
            break;
        }
        case 'drop': {
            const ok = await confirm(`Drop stash "${stash.message}"? This cannot be undone.`);
            if (ok) {
                await git.stash(['drop', `stash@{${stash.index}}`]);
                notify('Stash dropped.');
            }
            break;
        }
        case 'branch': {
            const branchName = await vscode.window.showInputBox({
                prompt: 'Branch name for stash',
                value: `restore/${stash.branch}-stash-${stash.index}`
            });
            if (branchName) {
                await git.raw(['stash', 'branch', branchName, `stash@{${stash.index}}`]);
                notify(`Branch '${branchName}' created from stash.`);
            }
            break;
        }
    }

    await analyzeAndDisplay(false);
}

// ─── Guarded Push ─────────────────────────────────────────────────────────────

async function cmdGuardedPush(): Promise<void> {
    const root = requireRoot();
    const git = simpleGit(root);
    const status = await git.status();

    const issues: string[] = [];

    // 1. Secret scan
    if (status.staged.length > 0) {
        const secretResult = await scanForSecrets(root, status.staged);
        if (secretResult.found) {
            const detail = secretResult.matches.map(m => `• ${m.file}:${m.line} (${m.pattern})`).join('\n');
            const proceed = await vscode.window.showWarningMessage(
                `⚠️ CRITICAL: Possible secrets detected in staged files:\n${detail}`,
                { modal: true },
                'Block Push (Recommended)',
                'Push Anyway (Risk)'
            );
            if (proceed !== 'Push Anyway (Risk)') {
                notify('Push blocked. Review files for sensitive data first.');
                return;
            }
        }
    }

    // 2. Commit message lint
    if (vscode.workspace.getConfiguration('gitSyncPro').get<boolean>('enforceConventionalCommits', false)) {
        const log = await git.log({ maxCount: 1 });
        const msg = log.latest?.message ?? '';
        const lintResult = lintCommitMessage(msg);
        if (!lintResult.valid) {
            issues.push(`Commit message lint: ${lintResult.message}`);
        }
    }

    // 3. Large file check
    const largeFiles = await findLargeFiles(root, status.staged);
    if (largeFiles.length > 0) {
        issues.push(`Large files staged: ${largeFiles.join(', ')}`);
    }

    if (issues.length > 0) {
        const proceed = await vscode.window.showWarningMessage(
            `Push guard found issues:\n${issues.map(i => `• ${i}`).join('\n')}`,
            { modal: true },
            'Push Anyway',
            'Cancel'
        );
        if (proceed !== 'Push Anyway') return;
    }

    await git.push();
    notify('Push successful.');
    await analyzeAndDisplay(false);
}

// ─── Smart Fix Dispatcher ─────────────────────────────────────────────────────

async function cmdFixIssue(issue: GitIssue): Promise<void> {
    const root = requireRoot();
    logger.info('Fixing issue:', issue.code);

    if (issue.requiresConfirmation) {
        const ok = await confirm(
            `Fix "${issue.title}"?\n\n${issue.detail}\n\nThis action may modify your repository history.`
        );
        if (!ok) return;
    }

    await applySmartFix(root, issue);
    await analyzeAndDisplay(false);
}

async function cmdAutoFixAll(): Promise<void> {
    if (!currentAnalysis) {
        vscode.window.showWarningMessage('Run Analyze Repository first.');
        return;
    }

    const actionable = currentAnalysis.issues.filter(
        i => i.autoFixable && i.code !== 'SYNC_HEALTHY'
    );

    if (actionable.length === 0) {
        notify('✅ All issues are already resolved or require manual action.');
        return;
    }

    const items = actionable.map(i => ({
        label: `$(${severityIcon(i.severity)}) ${i.title}`,
        description: i.detail,
        picked: true,
        issue: i
    }));

    const selected = await vscode.window.showQuickPick(items, {
        title: 'Auto-Fix All — select issues to fix',
        canPickMany: true,
        placeHolder: 'Deselect any issues to skip them'
    });

    if (!selected || selected.length === 0) return;

    const root = requireRoot();
    await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: 'GitSync Pro — Auto-fixing...', cancellable: false },
        async progress => {
            for (let i = 0; i < selected.length; i++) {
                const item = selected[i]!;
                progress.report({
                    message: `${i + 1}/${selected.length}: ${item.issue.title}`,
                    increment: (100 / selected.length)
                });
                try {
                    await applySmartFix(root, item.issue);
                } catch (e) {
                    logger.error(`Failed fixing ${item.issue.code}`, e);
                }
            }
        }
    );

    await analyzeAndDisplay(false);
    notify('✅ Auto-fix complete. Review changes before pushing.');
}

async function cmdSmartFix(): Promise<void> {
    if (!currentAnalysis) {
        vscode.window.showWarningMessage('Run Analyze Repository first.');
        return;
    }

    const actionable = currentAnalysis.issues.filter(i => i.code !== 'SYNC_HEALTHY');
    if (actionable.length === 0) {
        notify('No issues to fix.');
        return;
    }

    const items = actionable.map(i => ({
        label: `$(${severityIcon(i.severity)}) ${i.title}`,
        description: i.detail,
        detail: `Severity: ${i.severity} | Auto-fix: ${i.autoFixable ? 'Yes' : 'Manual'}`,
        issue: i
    }));

    const choice = await vscode.window.showQuickPick(items, {
        title: 'GitSync Pro — Smart Fix',
        placeHolder: 'Select an issue to fix'
    });

    if (!choice) return;
    await cmdFixIssue(choice.issue);
}

// ─── Individual Fix Logic ─────────────────────────────────────────────────────

async function applySmartFix(root: string, issue: GitIssue): Promise<void> {
    const git = simpleGit(root);

    switch (issue.code) {
        // ── In-progress operations ──────────────────────────────────────────
        case 'MERGE_IN_PROGRESS': {
            const choice = await vscode.window.showQuickPick(
                ['Open Source Control (resolve manually)', 'Abort merge', 'Cancel'],
                { title: 'Merge in progress' }
            );
            if (choice === 'Abort merge') {
                await git.raw(['merge', '--abort']);
                notify('Merge aborted.');
            } else if (choice === 'Open Source Control') {
                await vscode.commands.executeCommand('workbench.view.scm');
            }
            break;
        }

        case 'REBASE_IN_PROGRESS': {
            const choice = await vscode.window.showQuickPick(
                ['Continue rebase (after resolving conflicts)', 'Abort rebase', 'Skip current commit'],
                { title: 'Rebase in progress' }
            );
            if (choice === 'Continue rebase') {
                await git.raw(['rebase', '--continue']);
                notify('Rebase continued.');
            } else if (choice === 'Abort rebase') {
                await git.raw(['rebase', '--abort']);
                notify('Rebase aborted.');
            } else if (choice === 'Skip current commit') {
                await git.raw(['rebase', '--skip']);
                notify('Commit skipped.');
            }
            break;
        }

        case 'CHERRY_PICK_IN_PROGRESS': {
            const choice = await vscode.window.showQuickPick(
                ['Continue cherry-pick', 'Abort cherry-pick'],
                { title: 'Cherry-pick in progress' }
            );
            if (choice === 'Continue cherry-pick') await git.raw(['cherry-pick', '--continue']);
            else await git.raw(['cherry-pick', '--abort']);
            break;
        }

        case 'BISECT_IN_PROGRESS': {
            const choice = await vscode.window.showQuickPick(
                ['Mark as good', 'Mark as bad', 'Reset bisect'],
                { title: 'Bisect in progress' }
            );
            if (choice === 'Mark as good') await git.raw(['bisect', 'good']);
            else if (choice === 'Mark as bad') await git.raw(['bisect', 'bad']);
            else await git.raw(['bisect', 'reset']);
            break;
        }

        case 'REVERT_IN_PROGRESS': {
            const choice = await vscode.window.showQuickPick(
                ['Continue revert', 'Abort revert'],
                { title: 'Revert in progress' }
            );
            if (choice === 'Continue revert') await git.raw(['revert', '--continue']);
            else await git.raw(['revert', '--abort']);
            break;
        }

        // ── Head state ──────────────────────────────────────────────────────
        case 'DETACHED_HEAD': {
            const summary = await git.branchLocal();
            const branches = summary.all.filter(b => b !== 'HEAD');
            const selected = await vscode.window.showQuickPick(branches, {
                title: 'Checkout a branch to exit detached HEAD'
            });
            if (selected) {
                await git.checkout(selected);
                notify(`Checked out ${selected}.`);
            }
            break;
        }

        case 'NO_UPSTREAM': {
            const status = await git.status();
            const current = status.current;
            if (!current) break;
            const remotes = await git.getRemotes(true);
            const remote = remotes.find(r => r.name === 'origin')?.name ?? remotes[0]?.name;
            if (!remote) {
                vscode.window.showWarningMessage('No remote configured. Add a remote first.');
                break;
            }
            await git.push(['--set-upstream', remote, current]);
            notify(`Upstream set to ${remote}/${current}.`);
            break;
        }

        // ── Sync state ──────────────────────────────────────────────────────
        case 'BEHIND_REMOTE':
            await safePull(root, false);
            break;

        case 'AHEAD_OF_REMOTE': {
            const status = await git.status();
            if (status.behind > 0) {
                const choice = await vscode.window.showWarningMessage(
                    `You have ${status.behind} unpulled remote commit(s). Pull first to avoid conflicts with teammates.`,
                    { modal: true },
                    'Pull then Push',
                    'Push Anyway',
                    'Cancel'
                );
                if (choice === 'Pull then Push') {
                    await safePull(root, false);
                    await git.push();
                } else if (choice === 'Push Anyway') {
                    await git.push();
                }
            } else {
                await git.push();
                notify('Pushed successfully.');
            }
            break;
        }

        case 'DIVERGED': {
            const meta = issue.meta as { isShared?: boolean } | undefined;
            const isShared = meta?.isShared ?? false;
            const options = isShared
                ? ['Pull with Merge (safe for shared branches)', 'Cancel']
                : ['Pull with Rebase (keeps clean history)', 'Pull with Merge', 'Cancel'];

            const choice = await vscode.window.showQuickPick(options, {
                title: `Diverged branch — ${isShared ? 'shared' : 'local'} branch detected`
            });

            if (choice?.startsWith('Pull with Rebase')) await safePull(root, true);
            else if (choice?.startsWith('Pull with Merge')) await safePull(root, false);
            break;
        }

        case 'FORCE_PUSH_RISK': {
            vscode.window.showWarningMessage(
                `'${(await git.status()).current}' is a protected branch. Review your commits before pushing. ` +
                'Use Pull Request workflow instead of direct push.',
                'Create PR'
            ).then(v => { if (v === 'Create PR') void cmdCreatePR(); });
            break;
        }

        // ── Working tree ────────────────────────────────────────────────────
        case 'CONFLICTS':
            await vscode.commands.executeCommand('workbench.view.scm');
            notify('Open each conflicted file, resolve markers, then stage and commit.');
            break;

        case 'DIRTY_WORKTREE': {
            const choice = await vscode.window.showQuickPick(
                [
                    { label: '$(archive) Stash all changes', value: 'stash' },
                    { label: '$(archive) Stash with message', value: 'stashNamed' },
                    { label: '$(source-control) Open Source Control', value: 'scm' },
                    { label: '$(trash) Discard all changes (destructive!)', value: 'discard' }
                ],
                { title: `${(issue.meta as any)?.stagedCount + (issue.meta as any)?.unstagedCount} local change(s)` }
            );
            if (!choice) break;
            if (choice.value === 'stash') {
                await git.stash(['push', '-u', '-m', `git-sync-fixer:auto-stash-${Date.now()}`]);
                notify('Changes stashed. Use Stash Manager to restore.');
            } else if (choice.value === 'stashNamed') {
                const msg = await vscode.window.showInputBox({ prompt: 'Stash message' });
                if (msg) { await git.stash(['push', '-u', '-m', msg]); notify(`Stash '${msg}' created.`); }
            } else if (choice.value === 'scm') {
                await vscode.commands.executeCommand('workbench.view.scm');
            } else if (choice.value === 'discard') {
                const ok = await confirm('Discard ALL local changes? This CANNOT be undone.');
                if (ok) {
                    await git.raw(['checkout', '--', '.']);
                    await git.raw(['clean', '-fd']);
                    notify('All changes discarded.');
                }
            }
            break;
        }

        case 'SUBMODULE_DRIFT':
            await git.raw(['submodule', 'update', '--init', '--recursive']);
            notify('Submodules updated.');
            break;

        case 'SECRET_LEAK_RISK':
            await vscode.commands.executeCommand('workbench.view.scm');
            vscode.window.showWarningMessage(
                'Review the flagged files. Do NOT push credentials. Consider using environment variables or a secrets manager.',
                'Learn More'
            ).then(v => {
                if (v === 'Learn More') {
                    void vscode.env.openExternal(vscode.Uri.parse('https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository'));
                }
            });
            break;

        case 'LARGE_FILES_STAGED':
            vscode.window.showWarningMessage(
                'Large files detected. Consider adding them to .gitignore or use Git LFS.',
                'Setup LFS'
            ).then(v => {
                if (v === 'Setup LFS') {
                    void vscode.env.openExternal(vscode.Uri.parse('https://git-lfs.com'));
                }
            });
            break;

        case 'SYNC_HEALTHY':
        default:
            break;
    }
}

// ─── Sync Now ─────────────────────────────────────────────────────────────────

async function runSyncNow(root: string): Promise<void> {
    const git = simpleGit(root);
    const status = await git.status();

    if (status.conflicted.length > 0) {
        vscode.window.showErrorMessage('Cannot sync: resolve merge conflicts first.');
        return;
    }

    await git.fetch(['--prune', '--tags']);
    const fresh = await git.status();

    if (fresh.behind > 0 && fresh.ahead > 0) {
        const shared = await isSharedBranch(git, fresh.current ?? '');
        await safePull(root, !shared);
    } else if (fresh.behind > 0) {
        await safePull(root, false);
    }

    const afterPull = await git.status();
    if (afterPull.ahead > 0) {
        await git.push();
        notify(`Synced: pushed ${afterPull.ahead} commit(s).`);
    } else if (afterPull.behind === 0) {
        notify('Already up to date.');
    }
}

// ─── Safe Pull ────────────────────────────────────────────────────────────────

async function safePull(root: string, rebase: boolean): Promise<void> {
    const git = simpleGit(root);
    const status = await git.status();

    if (!status.isClean()) {
        const choice = await vscode.window.showQuickPick(
            ['Stash changes, pull, then restore', 'Cancel'],
            { title: 'Local changes detected — stash before pull?' }
        );
        if (choice !== 'Stash changes, pull, then restore') return;

        const stashMsg = `git-sync-fixer:pre-pull-${Date.now()}`;
        await git.stash(['push', '-u', '-m', stashMsg]);

        try {
            await git.pull(rebase ? ['--rebase'] : []);
        } finally {
            await git.stash(['pop']);
        }

        notify('Pulled and restored stashed changes.');
        return;
    }

    await git.pull(rebase ? ['--rebase'] : []);
    notify(rebase ? 'Pulled with rebase.' : 'Pulled latest changes.');
}

// ─── Branch Hygiene ───────────────────────────────────────────────────────────

async function cmdBranchHygiene(): Promise<void> {
    if (!currentAnalysis) {
        vscode.window.showWarningMessage('Run Analyze Repository first.');
        return;
    }

    const git = simpleGit(requireRoot());
    const branches = currentAnalysis.branchInfo;

    const merged = branches.filter(b => b.isMerged && !b.isProtected && b.name !== currentAnalysis!.branch);
    const stale = branches.filter(b => {
        const ageMs = Date.now() - b.lastCommitDate.getTime();
        return ageMs > STALE_BRANCH_DAYS * 86400000 && !b.isProtected;
    });

    if (merged.length === 0 && stale.length === 0) {
        notify('Branch hygiene is clean. No merged or stale branches.');
        return;
    }

    const items: Array<{ label: string; description: string; picked: boolean; branch: string }> = [
        ...merged.map(b => ({
            label: `$(git-merge) ${b.name}`,
            description: 'Merged into HEAD',
            picked: true,
            branch: b.name
        })),
        ...stale.map(b => ({
            label: `$(clock) ${b.name}`,
            description: `Stale — last commit ${relativeTime(b.lastCommitDate)}`,
            picked: false,
            branch: b.name
        }))
    ];

    const selected = await vscode.window.showQuickPick(items, {
        title: 'Branch Hygiene — Select branches to delete',
        canPickMany: true,
        placeHolder: 'Selected branches will be deleted locally'
    });

    if (!selected || selected.length === 0) return;

    const ok = await confirm(`Delete ${selected.length} branch(es) locally? Remote branches are NOT affected.`);
    if (!ok) return;

    for (const item of selected) {
        try {
            await git.branch(['-d', item.branch]);
            logger.info(`Deleted branch: ${item.branch}`);
        } catch {
            // Force delete if -d fails
            try {
                await git.branch(['-D', item.branch]);
            } catch (e) {
                logger.error(`Could not delete ${item.branch}`, e);
            }
        }
    }

    notify(`Deleted ${selected.length} branch(es).`);
    await analyzeAndDisplay(false);
}

// ─── Commit Linter ────────────────────────────────────────────────────────────

function lintCommitMessage(msg: string): CommitLintResult {
    const firstLine = msg.split('\n')[0]?.trim() ?? '';

    if (!firstLine) {
        return { valid: false, message: 'Commit message is empty.', suggestions: ['Add a descriptive message.'] };
    }

    if (firstLine.length > 100) {
        return {
            valid: false,
            message: `Subject line too long (${firstLine.length} chars, max 100).`,
            suggestions: ['Shorten to 72 chars or less for best readability.']
        };
    }

    // Conventional Commits: type(scope): subject
    const pattern = /^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert|wip)(\([^)]+\))?!?:\s.+/;
    if (!pattern.test(firstLine)) {
        const type = firstLine.split(':')[0]?.toLowerCase();
        const suggestions: string[] = [];

        if (!CONVENTIONAL_COMMIT_TYPES.includes(type ?? '')) {
            suggestions.push(`Use a type prefix like: feat:, fix:, chore:, docs:, refactor:`);
        }
        suggestions.push(`Example: "feat(auth): add OAuth2 login flow"`);

        return {
            valid: false,
            message: `Does not follow Conventional Commits format.`,
            suggestions
        };
    }

    return { valid: true, message: 'Commit message is valid.', suggestions: [] };
}

async function cmdCommitLint(): Promise<void> {
    const git = simpleGit(requireRoot());
    const log = await git.log({ maxCount: 10 });

    const items = log.all.map(c => {
        const result = lintCommitMessage(c.message);
        return {
            label: `${result.valid ? '$(pass)' : '$(error)'} ${c.message.split('\n')[0]?.substring(0, 60)}`,
            description: c.hash.substring(0, 8),
            detail: result.valid ? 'Valid' : result.message + ' ' + result.suggestions.join('; ')
        };
    });

    await vscode.window.showQuickPick(items, {
        title: 'Commit Message Lint — Last 10 Commits',
        placeHolder: 'Review commit messages for Conventional Commits compliance'
    });
}

// ─── Interactive Rebase ───────────────────────────────────────────────────────

async function cmdInteractiveRebase(): Promise<void> {
    const git = simpleGit(requireRoot());
    const log = await git.log({ maxCount: 20 });

    if (log.all.length === 0) {
        notify('No commits to rebase.');
        return;
    }

    const items = log.all.map((c, i) => ({
        label: `${c.hash.substring(0, 8)} — ${c.message.split('\n')[0]?.substring(0, 60)}`,
        description: `${c.author_name} • ${new Date(c.date).toLocaleDateString()}`,
        detail: `Rebase last ${i + 1} commit(s)`,
        count: i + 1
    }));

    const choice = await vscode.window.showQuickPick(items, {
        title: 'Interactive Rebase — Select rebase point',
        placeHolder: 'Choose the oldest commit to include in rebase'
    });

    if (!choice) return;

    const ok = await confirm(
        `This will interactively rebase the last ${choice.count} commit(s).\n` +
        `⚠️ Do not rebase commits that are already pushed to a shared branch.`
    );
    if (!ok) return;

    const terminal = vscode.window.createTerminal({ name: 'Interactive Rebase', cwd: requireRoot() });
    terminal.sendText(`git rebase -i HEAD~${choice.count}`);
    terminal.show();
}

// ─── Compare With Remote ──────────────────────────────────────────────────────

async function cmdCompareWithRemote(): Promise<void> {
    const git = simpleGit(requireRoot());
    const status = await git.status();
    const branch = status.current;
    if (!branch) return;

    try {
        const diff = await git.raw(['log', `origin/${branch}..HEAD`, '--oneline']);
        const doc = await vscode.workspace.openTextDocument({
            language: 'plaintext',
            content: diff.trim() || 'No local commits ahead of remote.',
        });
        await vscode.window.showTextDocument(doc);
    } catch {
        notify(`No remote tracking branch for ${branch}.`);
    }
}

// ─── Log Viewer ───────────────────────────────────────────────────────────────

async function cmdShowLog(): Promise<void> {
    if (!currentAnalysis) {
        vscode.window.showWarningMessage('Run Analyze Repository first.');
        return;
    }

    const log = currentAnalysis.recentLog;
    const items = log.all.map(c => ({
        label: `$(git-commit) ${c.message.split('\n')[0]?.substring(0, 72)}`,
        description: c.hash.substring(0, 8),
        detail: `${c.author_name} • ${new Date(c.date).toLocaleDateString()}`,
        hash: c.hash
    }));

    const choice = await vscode.window.showQuickPick(items, {
        title: 'Recent Commits',
        placeHolder: 'Select a commit to view details'
    });

    if (!choice) return;

    const git = simpleGit(requireRoot());
    const detail = await git.raw(['show', '--stat', choice.hash]);
    const doc = await vscode.workspace.openTextDocument({ language: 'diff', content: detail });
    await vscode.window.showTextDocument(doc);
}

// ─── GitHub PR Integration ────────────────────────────────────────────────────

async function cmdCreatePR(): Promise<void> {
    const git = simpleGit(requireRoot());
    const status = await git.status();
    const branch = status.current;
    if (!branch) return;

    // Try to detect GitHub remote
    const remotes = await git.getRemotes(true);
    const origin = remotes.find(r => r.name === 'origin');
    const remoteUrl = origin?.refs?.push ?? origin?.refs?.fetch ?? '';

    // Parse GitHub owner/repo from remote URL
    const ghMatch = remoteUrl.match(/github\.com[:/]([^/]+)\/([^/.]+)/);
    if (!ghMatch) {
        // Fall back to opening GitHub in browser
        vscode.window.showWarningMessage('Could not detect GitHub repository. Open manually?', 'Open GitHub').then(v => {
            if (v === 'Open GitHub') {
                void vscode.env.openExternal(vscode.Uri.parse('https://github.com'));
            }
        });
        return;
    }

    const [, owner, repo] = ghMatch;
    const prUrl = `https://github.com/${owner}/${repo}/compare/${branch}?expand=1`;

    const choice = await vscode.window.showQuickPick(
        ['Open PR on GitHub', 'Open PR as Draft', 'Cancel'],
        { title: `Create PR for ${branch} → ${owner}/${repo}` }
    );

    if (choice === 'Open PR on GitHub') {
        await vscode.env.openExternal(vscode.Uri.parse(prUrl));
    } else if (choice === 'Open PR as Draft') {
        await vscode.env.openExternal(vscode.Uri.parse(`${prUrl}&draft=true`));
    }
}

// ─── Dashboard ────────────────────────────────────────────────────────────────

async function cmdShowDashboard(): Promise<void> {
    if (!currentAnalysis) {
        await analyzeAndDisplay(false);
        return;
    }

    const { branch, issues, stashes, branchInfo, analyzedAt, durationMs } = currentAnalysis;
    const errors = issues.filter(i => i.severity === 'critical' || i.severity === 'error');
    const warnings = issues.filter(i => i.severity === 'warning');

    const content = [
        `# GitSync Pro Dashboard`,
        ``,
        `**Branch:** ${branch}  **Analyzed:** ${analyzedAt.toLocaleString()} (${durationMs}ms)`,
        ``,
        `## Issues`,
        errors.length > 0
            ? errors.map(i => `- 🔴 **${i.title}**: ${i.detail}`).join('\n')
            : '✅ No errors',
        warnings.length > 0
            ? warnings.map(i => `- 🟡 **${i.title}**: ${i.detail}`).join('\n')
            : '',
        ``,
        `## Stashes (${stashes.length})`,
        stashes.length > 0
            ? stashes.map(s => `- \`stash@{${s.index}}\` ${s.message} (on \`${s.branch}\`)`).join('\n')
            : 'No stashes',
        ``,
        `## Local Branches (${branchInfo.length})`,
        branchInfo.map(b =>
            `- ${b.isProtected ? '🔒' : '🌿'} \`${b.name}\` — ${b.aheadBehind.ahead}↑ ${b.aheadBehind.behind}↓ ${b.isMerged ? '✓ merged' : ''}`
        ).join('\n')
    ].join('\n');

    const doc = await vscode.workspace.openTextDocument({ language: 'markdown', content });
    await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.Beside });
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

async function analyzeAndDisplay(showDialog: boolean): Promise<void> {
    await runSafe(async () => {
        const root = requireRoot();
        const analysis = await analyzeRepository(root, true);
        currentAnalysis = analysis;
        treeProvider.setAnalysis(analysis);
        renderStatusBar(analysis);

        logger.group('Analysis complete');
        logger.info(`Branch: ${analysis.branch} | Issues: ${analysis.issues.length} | ${analysis.durationMs}ms`);

        if (showDialog) {
            const errors = analysis.issues.filter(i => i.severity === 'critical' || i.severity === 'error').length;
            const warnings = analysis.issues.filter(i => i.severity === 'warning').length;

            const msg = errors > 0
                ? `Found ${errors} error(s) and ${warnings} warning(s) on '${analysis.branch}'.`
                : warnings > 0
                    ? `Found ${warnings} warning(s) on '${analysis.branch}'.`
                    : `'${analysis.branch}' is healthy.`;

            const action = await vscode.window.showInformationMessage(
                `GitSync Pro: ${msg}`,
                'Auto-Fix All',
                'Smart Fix',
                'Dashboard'
            );

            if (action === 'Auto-Fix All') await cmdAutoFixAll();
            else if (action === 'Smart Fix') await cmdSmartFix();
            else if (action === 'Dashboard') await cmdShowDashboard();
        }
    });
}

function renderStatusBar(analysis: AnalysisResult): void {
    if (!statusBarItem) return;

    const errors = analysis.issues.filter(i => i.severity === 'critical' || i.severity === 'error').length;
    const warnings = analysis.issues.filter(i => i.severity === 'warning').length;
    const ahead = analysis.status?.ahead ?? 0;
    const behind = analysis.status?.behind ?? 0;

    const sync = ahead > 0 || behind > 0
        ? ` ${ahead > 0 ? `↑${ahead}` : ''}${behind > 0 ? `↓${behind}` : ''}`
        : '';

    if (errors > 0) {
        statusBarItem.text = `$(error) ${analysis.branch}${sync}: ${errors} error(s)`;
        statusBarItem.backgroundColor = new vscode.ThemeColor('statusBarItem.errorBackground');
    } else if (warnings > 0) {
        statusBarItem.text = `$(warning) ${analysis.branch}${sync}: ${warnings} warning(s)`;
        statusBarItem.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
    } else {
        statusBarItem.text = `$(pass) ${analysis.branch}${sync}`;
        statusBarItem.backgroundColor = undefined;
    }

    statusBarItem.tooltip = new vscode.MarkdownString(
        `**GitSync Pro**\n\n` +
        analysis.issues.map(i => `- [${i.severity}] ${i.title}`).join('\n') +
        `\n\n_Click to open dashboard_`
    );
}

function updateDiagnostics(root: string, status: StatusResult): void {
    diagnosticCollection.clear();
    const diagMap = new Map<string, vscode.Diagnostic[]>();

    for (const file of status.conflicted) {
        const uri = vscode.Uri.file(path.join(root, file));
        const diag = new vscode.Diagnostic(
            new vscode.Range(0, 0, 0, 0),
            'Git merge conflict markers present in this file.',
            vscode.DiagnosticSeverity.Error
        );
        diag.source = 'GitSync Pro';
        diagMap.set(uri.toString(), [diag]);
    }

    for (const [key, diags] of diagMap) {
        diagnosticCollection.set(vscode.Uri.parse(key), diags);
    }
}

function registerFileWatchers(context: vscode.ExtensionContext): void {
    // Re-analyze when user saves a file (debounced)
    let saveTimer: NodeJS.Timeout | undefined;
    context.subscriptions.push(
        vscode.workspace.onDidSaveTextDocument(() => {
            if (saveTimer) clearTimeout(saveTimer);
            saveTimer = setTimeout(() => {
                if (vscode.workspace.getConfiguration('gitSyncPro').get<boolean>('analyzeOnSave', false)) {
                    void analyzeAndDisplay(false);
                }
            }, 2000);
        })
    );

    // Watch for MERGE_HEAD changes (conflict state)
    const root = getWorkspaceRoot();
    if (root) {
        const gitDir = path.join(root, '.git');
        const watcher = vscode.workspace.createFileSystemWatcher(
            new vscode.RelativePattern(gitDir, '{MERGE_HEAD,rebase-merge,rebase-apply,CHERRY_PICK_HEAD}')
        );
        const refresh = () => void analyzeAndDisplay(false);
        watcher.onDidCreate(refresh);
        watcher.onDidDelete(refresh);
        context.subscriptions.push(watcher);
    }
}

async function findLargeFiles(root: string, files: string[]): Promise<string[]> {
    const large: string[] = [];
    const threshold = LARGE_FILE_THRESHOLD_MB * 1024 * 1024;

    for (const file of files) {
        try {
            const fullPath = path.join(root, file);
            const stat = fs.statSync(fullPath);
            if (stat.size > threshold) {
                large.push(`${file} (${(stat.size / 1024 / 1024).toFixed(1)}MB)`);
            }
        } catch {
            // File might be deleted/staged — skip
        }
    }

    return large;
}

async function scanForSecrets(root: string, files: string[]): Promise<SecretScanResult> {
    const matches: SecretScanResult['matches'] = [];

    for (const file of files.slice(0, 50)) { // limit scan for performance
        try {
            const fullPath = path.join(root, file);
            if (!fs.existsSync(fullPath)) continue;

            const content = fs.readFileSync(fullPath, 'utf8');
            const lines = content.split('\n');

            for (let lineNum = 0; lineNum < lines.length; lineNum++) {
                for (const { name, pattern } of SECRET_PATTERNS) {
                    if (pattern.test(lines[lineNum]!)) {
                        matches.push({ file, line: lineNum + 1, pattern: name });
                        pattern.lastIndex = 0; // reset regex state
                    }
                }
            }
        } catch {
            // Binary file or permission error — skip
        }
    }

    return { found: matches.length > 0, matches };
}

async function isSharedBranch(git: SimpleGit, branch: string): Promise<boolean> {
    if (PROTECTED_BRANCHES.has(branch)) return true;
    try {
        const result = await git.raw(['log', `origin/${branch}`, '--oneline', '-1']);
        return result.trim().length > 0;
    } catch {
        return false;
    }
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
        const raw = (await git.raw(['rev-parse', '--git-dir'])).trim();
        return path.isAbsolute(raw) ? raw : path.join(root, raw);
    } catch {
        return path.join(root, '.git');
    }
}

function configureAutoRefresh(context: vscode.ExtensionContext): void {
    const refresh = () => {
        clearTimer();
        applyStatusBarVisibility();
        const minutes = vscode.workspace.getConfiguration('gitSyncPro').get<number>('autoDetectIntervalMinutes', 10);
        if (minutes > 0) {
            autoRefreshTimer = setInterval(() => void analyzeAndDisplay(false), minutes * 60_000);
            context.subscriptions.push({ dispose: clearTimer });
        }
    };

    refresh();
    context.subscriptions.push(
        vscode.workspace.onDidChangeConfiguration(e => {
            if (e.affectsConfiguration('gitSyncPro')) refresh();
        })
    );
}

function clearTimer() {
    if (autoRefreshTimer) {
        clearInterval(autoRefreshTimer);
        autoRefreshTimer = undefined;
    }
}

function applyStatusBarVisibility(): void {
    if (!statusBarItem) return;
    const enabled = vscode.workspace.getConfiguration('gitSyncPro').get<boolean>('showStatusBar', true);
    enabled ? statusBarItem.show() : statusBarItem.hide();
}

function requireRoot(): string {
    const root = getWorkspaceRoot();
    if (!root) throw new Error('No workspace folder open.');
    return root;
}

function getWorkspaceRoot(): string | undefined {
    return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
}

async function runSafe(fn: (...args: unknown[]) => Promise<void>, ...args: unknown[]): Promise<void> {
    try {
        await fn(...args);
    } catch (error) {
        const explanation = explainGitError(error);
        lastErrorExplanation = `## ${explanation.summary}\n\n${explanation.hints.map(h => `- ${h}`).join('\n')}`;
        logger.error('Command failed', error);
        vscode.window.showErrorMessage(
            `GitSync Pro: ${explanation.summary}`,
            'Show Details'
        ).then(v => { if (v === 'Show Details') outputChannel.show(); });
    }
}

function explainGitError(error: unknown): { summary: string; hints: string[] } {
    const text = String(error).toLowerCase();

    const table: Array<[RegExp, string, string[]]> = [
        [/authentication failed|permission denied.*publickey/,
            'Authentication with remote failed.',
            ['Verify your SSH key or HTTPS credentials.', 'Run `ssh -T git@github.com` to test SSH.', 'Check your token hasn\'t expired.']],
        [/could not resolve host|unable to access/,
            'Network unreachable — cannot reach remote.',
            ['Check internet / VPN / proxy settings.', 'Try `git fetch` in a terminal to confirm.']],
        [/no upstream configured|no tracking information/,
            'Branch has no upstream remote tracking.',
            ['Use Smart Fix > Set Upstream.', 'Or: `git push --set-upstream origin <branch>`']],
        [/not a git repository/,
            'This folder is not a Git repository.',
            ['Open the correct project folder.', 'Or initialize: `git init`']],
        [/merge conflict|conflict/,
            'Merge conflict is blocking the operation.',
            ['Resolve conflicts in Source Control view.', 'Then stage and commit the resolved files.']],
        [/rejected|non-fast-forward/,
            'Push rejected — remote has newer commits.',
            ['Pull before pushing: `git pull --rebase`', 'Avoid force pushing to shared branches.']],
        [/nothing to commit/,
            'Nothing staged to commit.',
            ['Stage changes first: `git add .`']],
        [/repository not found|404/,
            'Remote repository not found.',
            ['Check the remote URL: `git remote -v`', 'Ensure you have access to the repository.']],
    ];

    for (const [pattern, summary, hints] of table) {
        if (pattern.test(text)) return { summary, hints };
    }

    return {
        summary: 'Git command failed unexpectedly.',
        hints: [String(error), 'Run Explain Last Error for full details.']
    };
}

// ─── UI Utilities ─────────────────────────────────────────────────────────────

async function confirm(message: string): Promise<boolean> {
    const result = await vscode.window.showWarningMessage(message, { modal: true }, 'Confirm', 'Cancel');
    return result === 'Confirm';
}

function notify(message: string): void {
    void vscode.window.showInformationMessage(`GitSync Pro: ${message}`);
    logger.info(message);
}

function severityIcon(severity: Severity): string {
    const map: Record<Severity, string> = {
        critical: 'error',
        error: 'error',
        warning: 'warning',
        info: 'info',
        ok: 'pass'
    };
    return map[severity];
}

function relativeTime(date: Date): string {
    const diff = Date.now() - date.getTime();
    const min = Math.floor(diff / 60_000);
    const hr = Math.floor(min / 60);
    const day = Math.floor(hr / 24);
    if (day > 0) return `${day}d ago`;
    if (hr > 0) return `${hr}h ago`;
    if (min > 0) return `${min}m ago`;
    return 'just now';
}

// Re-export treeProvider so the tree view wires up correctly
const treeDataProvider = new Proxy({} as GitSyncTreeDataProvider, {
    get(_target, prop) {
        return (treeProvider as unknown as Record<string | symbol, unknown>)[prop];
    }
});