import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  GitBranch,
  GitCompare,
  GitPullRequest,
  RefreshCw,
  Terminal,
  Workflow,
} from 'lucide-react';
import {
  buildDefaultRepoSyncUrls,
  DEFAULT_LOCAL_BRANCH,
  DEFAULT_LOCAL_OWNER,
  DEFAULT_LOCAL_REPO,
  DEFAULT_UPSTREAM_BRANCH,
  DEFAULT_UPSTREAM_OWNER,
  DEFAULT_UPSTREAM_REPO,
  formatSyncRelationLabel,
  getSyncCliCommands,
  isSafeGitHubUrl,
  type RepoSyncDirection,
  type RepoSyncStatusPayload,
} from '../../lib/repoSyncEngine';
import { createRepoSyncPr, fetchRepoSyncStatus } from '../../lib/serverAuthClient';
import { UserRole } from '../../types/erp';

interface RepoSyncViewProps {
  role: UserRole;
}

function formatCommitDate(iso: string): string {
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso.slice(0, 10);
  return dt.toLocaleString('en-PK', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function RepoSyncView({ role }: RepoSyncViewProps) {
  const [status, setStatus] = useState<RepoSyncStatusPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState<RepoSyncDirection | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'info' | 'error'; text: string; linkUrl?: string; linkLabel?: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const cli = getSyncCliCommands();
  const fallbackUrls = buildDefaultRepoSyncUrls();

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchRepoSyncStatus();
      setStatus(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to check GitHub sync status.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (role === 'admin') {
      void loadStatus();
    }
  }, [role, loadStatus]);

  const handleCopy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
    } catch {
      setFeedback({ kind: 'info', text: `Copy manually: ${value}` });
    }
  };

  const handleCreatePr = async (direction: RepoSyncDirection) => {
    setActionBusy(direction);
    setFeedback(null);
    try {
      const res = await createRepoSyncPr(direction);
      const targetUrl = res.prUrl && isSafeGitHubUrl(res.prUrl) ? res.prUrl : res.compareUrl;
      if (!res.prConfigured) {
        setFeedback({
          kind: 'info',
          text: res.message,
          linkUrl: isSafeGitHubUrl(targetUrl) ? targetUrl : undefined,
          linkLabel: direction === 'to_upstream' ? 'Open Send PR on GitHub' : 'Open Pull PR on GitHub',
        });
      } else {
        setFeedback({
          kind: 'ok',
          text: res.message,
          linkUrl: isSafeGitHubUrl(targetUrl) ? targetUrl : undefined,
          linkLabel: res.prNumber ? `Open PR #${res.prNumber}` : 'Open PR on GitHub',
        });
      }
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'PR request failed.',
        linkUrl: direction === 'to_upstream' ? prToUpstreamUrl : prToLocalUrl,
        linkLabel: 'Open GitHub Compare Page',
      });
    } finally {
      setActionBusy(null);
    }
  };

  if (role !== 'admin') {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center max-w-xl mx-auto mt-8">
        <AlertTriangle className="w-8 h-8 text-amber-600 mx-auto mb-3" />
        <h2 className="text-base font-bold text-slate-900">Admin Access Required</h2>
        <p className="text-xs text-slate-600 mt-1">
          Two-Way GitHub Sync is restricted to Administrator accounts only.
        </p>
      </div>
    );
  }

  const prToUpstreamUrl =
    status && isSafeGitHubUrl(status.prToUpstreamUrl) ? status.prToUpstreamUrl : fallbackUrls.prToUpstreamUrl;
  const prToLocalUrl =
    status && isSafeGitHubUrl(status.prToLocalUrl) ? status.prToLocalUrl : fallbackUrls.prToLocalUrl;
  const workflowUrl =
    status && isSafeGitHubUrl(status.workflowUrl) ? status.workflowUrl : fallbackUrls.workflowUrl;

  const relationTone =
    status?.relation === 'in_sync'
      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
      : status?.relation === 'diverged'
      ? 'bg-amber-50 border-amber-200 text-amber-900'
      : 'bg-sky-50 border-sky-200 text-sky-900';

  return (
    <div className="space-y-5 max-w-6xl mx-auto">
      {/* Header Banner */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
            <GitCompare className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">Two-Way GitHub Sync (Paracha ↔ Local)</h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Compare live changes between{' '}
              <span className="font-mono font-semibold text-slate-800">
                {DEFAULT_UPSTREAM_OWNER}/{DEFAULT_UPSTREAM_REPO}:{DEFAULT_UPSTREAM_BRANCH}
              </span>{' '}
              and{' '}
              <span className="font-mono font-semibold text-slate-800">
                {DEFAULT_LOCAL_OWNER}/{DEFAULT_LOCAL_REPO}:{DEFAULT_LOCAL_BRANCH}
              </span>{' '}
              without overwriting either side&apos;s features.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadStatus()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{loading ? 'Checking...' : 'Check Updates Now'}</span>
          </button>
          <a
            href={workflowUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-teal-50 text-teal-900 border border-teal-200 hover:bg-teal-100"
          >
            <Workflow className="w-3.5 h-3.5" />
            <span>1-Click GitHub Action</span>
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      </section>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-3.5 text-xs text-red-900 font-medium flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {status?.warning && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-3.5 text-xs text-amber-900 font-medium flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{status.warning}</span>
        </div>
      )}

      {feedback && (
        <div
          className={`rounded-xl border p-3.5 text-xs font-medium flex flex-wrap items-center justify-between gap-2 ${
            feedback.kind === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : feedback.kind === 'error'
              ? 'bg-red-50 border-red-200 text-red-900'
              : 'bg-sky-50 border-sky-200 text-sky-900'
          }`}
        >
          <span>{feedback.text}</span>
          {feedback.linkUrl && isSafeGitHubUrl(feedback.linkUrl) && (
            <a
              href={feedback.linkUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white border border-current text-[11px] font-semibold hover:bg-slate-50"
            >
              <span>{feedback.linkLabel || 'Open on GitHub'}</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          )}
        </div>
      )}

      {/* Summary Bar */}
      {status && !status.rateLimited && (
        <section className={`border rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 ${relationTone}`}>
          <div className="flex items-center gap-2.5">
            {status.relation === 'in_sync' ? (
              <CheckCircle2 className="w-5 h-5 shrink-0" />
            ) : (
              <GitBranch className="w-5 h-5 shrink-0" />
            )}
            <div>
              <div className="text-sm font-bold">{formatSyncRelationLabel(status.relation)}</div>
              <div className="text-[11px] opacity-80">
                Checked {formatCommitDate(status.checkedAt)}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs font-semibold">
            <span className="px-3 py-1.5 rounded-lg bg-white/80 border border-current/20">
              Paracha → Local: {status.behindBy} commit{status.behindBy === 1 ? '' : 's'}
            </span>
            <span className="px-3 py-1.5 rounded-lg bg-white/80 border border-current/20">
              Local → Paracha: {status.aheadBy} commit{status.aheadBy === 1 ? '' : 's'}
            </span>
            <span className="px-3 py-1.5 rounded-lg bg-white/80 border border-current/20">
              Overlap Files: {status.overlapFiles.length}
            </span>
          </div>
        </section>
      )}

      {/* Two Direction Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Pull from Paracha */}
        <section className="bg-white border border-slate-200 rounded-xl flex flex-col">
          <div className="p-4 border-b border-slate-100 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center">
                <ArrowDownLeft className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">Paracha → Yahan (Pull)</h3>
                <p className="text-[11px] text-slate-500">New updates pushed by Paracha</p>
              </div>
            </div>
            <span className="text-lg font-extrabold text-emerald-700 tabular-nums">
              {loading ? '—' : status?.behindBy ?? 0}
            </span>
          </div>

          <div className="p-4 flex-1 space-y-3">
            <div className="max-h-56 overflow-y-auto space-y-2">
              {status?.incomingCommits.length ? (
                status.incomingCommits.map((c) => (
                  <a
                    key={c.sha}
                    href={c.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block p-2.5 rounded-lg border border-slate-100 hover:border-emerald-200 hover:bg-emerald-50/40 transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-mono font-semibold text-emerald-700">{c.shortSha}</span>
                      <span className="text-slate-400">{formatCommitDate(c.date)}</span>
                    </div>
                    <div className="text-xs font-medium text-slate-800 mt-0.5 line-clamp-2">{c.message}</div>
                  </a>
                ))
              ) : (
                <div className="text-xs text-slate-500 py-6 text-center border border-dashed border-slate-200 rounded-lg">
                  {loading ? 'Checking Paracha commits...' : 'No pending commits from Paracha right now.'}
                </div>
              )}
            </div>

            <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={actionBusy !== null}
                onClick={() => void handleCreatePr('to_local')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-60"
              >
                <GitPullRequest className="w-3.5 h-3.5" />
                <span>{actionBusy === 'to_local' ? 'Working...' : 'Create Pull PR'}</span>
              </button>
              <a
                href={prToLocalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200"
              >
                <span>Open Compare</span>
                <ExternalLink className="w-3 h-3" />
              </a>
              <button
                type="button"
                onClick={() => void handleCopy('pull_cli', cli.pull)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border border-slate-200 text-slate-700 hover:bg-slate-50"
              >
                {copiedKey === 'pull_cli' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedKey === 'pull_cli' ? 'Copied' : 'Copy Pull Cmd'}</span>
              </button>
            </div>
          </div>
        </section>

        {/* Push to Paracha */}
        <section className="bg-white border border-slate-200 rounded-xl flex flex-col">
          <div className="p-4 border-b border-slate-100 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-sky-50 text-sky-700 flex items-center justify-center">
                <ArrowUpRight className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">Yahan → Paracha (Send)</h3>
                <p className="text-[11px] text-slate-500">Your local commits ready to send</p>
              </div>
            </div>
            <span className="text-lg font-extrabold text-sky-700 tabular-nums">
              {loading ? '—' : status?.aheadBy ?? 0}
            </span>
          </div>

          <div className="p-4 flex-1 space-y-3">
            <div className="max-h-56 overflow-y-auto space-y-2">
              {status?.outgoingCommits.length ? (
                status.outgoingCommits.map((c) => (
                  <a
                    key={c.sha}
                    href={c.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block p-2.5 rounded-lg border border-slate-100 hover:border-sky-200 hover:bg-sky-50/40 transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-mono font-semibold text-sky-700">{c.shortSha}</span>
                      <span className="text-slate-400">{formatCommitDate(c.date)}</span>
                    </div>
                    <div className="text-xs font-medium text-slate-800 mt-0.5 line-clamp-2">{c.message}</div>
                  </a>
                ))
              ) : (
                <div className="text-xs text-slate-500 py-6 text-center border border-dashed border-slate-200 rounded-lg">
                  {loading ? 'Checking local commits...' : 'No unsent local commits right now.'}
                </div>
              )}
            </div>

            <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={actionBusy !== null}
                onClick={() => void handleCreatePr('to_upstream')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-sky-600 text-white hover:bg-sky-700 disabled:opacity-60"
              >
                <GitPullRequest className="w-3.5 h-3.5" />
                <span>{actionBusy === 'to_upstream' ? 'Sending...' : 'Send PR to Paracha'}</span>
              </button>
              <a
                href={prToUpstreamUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200"
              >
                <span>Open Compare</span>
                <ExternalLink className="w-3 h-3" />
              </a>
              <button
                type="button"
                onClick={() => void handleCopy('push_cli', cli.push)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border border-slate-200 text-slate-700 hover:bg-slate-50"
              >
                {copiedKey === 'push_cli' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedKey === 'push_cli' ? 'Copied' : 'Copy Push Cmd'}</span>
              </button>
            </div>
          </div>
        </section>
      </div>

      {/* Overlap / Conflict Warning */}
      {status && status.overlapFiles.length > 0 && (
        <section className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-2">
          <div className="flex items-center gap-2 text-amber-900 text-xs font-bold">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>Files Modified on Both Sides ({status.overlapFiles.length}) — Merge Carefully</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {status.overlapFiles.slice(0, 30).map((f) => (
              <span
                key={f}
                className="font-mono text-[11px] bg-white border border-amber-200 text-amber-900 px-2 py-0.5 rounded"
              >
                {f}
              </span>
            ))}
          </div>
        </section>
      )}

      {/* One-Command Setup */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Terminal className="w-4 h-4 text-slate-700" />
          <h3 className="text-sm font-bold text-slate-900">1-Command Sync (PC Terminal &amp; Quick Prompt)</h3>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="border border-slate-200 rounded-lg p-3 bg-slate-50 space-y-2">
            <div className="text-[11px] font-semibold text-slate-700">Two-Way Terminal Command (Pull + Push)</div>
            <div className="flex items-center justify-between gap-2 bg-slate-900 text-emerald-300 rounded-md px-3 py-2 font-mono text-xs">
              <span className="truncate">{cli.both}</span>
              <button
                type="button"
                onClick={() => void handleCopy('both_cli', cli.both)}
                className="text-slate-300 hover:text-white shrink-0"
                title="Copy command"
              >
                {copiedKey === 'both_cli' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </div>
            <div className="text-[11px] text-slate-500">
              Pulls Paracha updates safely (aborts cleanly on conflict), pushes your branch, and prints the PR link.
            </div>
          </div>

          <div className="border border-slate-200 rounded-lg p-3 bg-slate-50 space-y-2">
            <div className="text-[11px] font-semibold text-slate-700">One-Line Sync Message</div>
            <div className="bg-white border border-slate-200 rounded-md px-3 py-2 text-[11px] text-slate-700 leading-relaxed">
              {cli.aiPromptBoth}
            </div>
            <button
              type="button"
              onClick={() => void handleCopy('prompt_both', cli.aiPromptBoth)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold bg-white border border-slate-200 text-slate-700 hover:bg-slate-100"
            >
              {copiedKey === 'prompt_both' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
              <span>{copiedKey === 'prompt_both' ? 'Copied' : 'Copy Sync Message'}</span>
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
