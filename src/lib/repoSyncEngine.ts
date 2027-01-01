export const DEFAULT_LOCAL_OWNER = 'alharramenterprises-ai';
export const DEFAULT_LOCAL_REPO = 'Yasir-Khan';
export const DEFAULT_LOCAL_BRANCH = 'main';

export const DEFAULT_UPSTREAM_OWNER = 'YASIR915';
export const DEFAULT_UPSTREAM_REPO = 'Yasir-Khan';
export const DEFAULT_UPSTREAM_BRANCH = 'main';

export type RepoSyncDirection = 'to_upstream' | 'to_local';
export type RepoSyncRelation = 'in_sync' | 'ahead_only' | 'behind_only' | 'diverged';

export interface RepoSyncCommitItem {
  sha: string;
  shortSha: string;
  message: string;
  author: string;
  date: string;
  url: string;
}

export interface RepoSyncFileChange {
  filename: string;
  status: string;
  additions: number;
  deletions: number;
}

export interface RepoSyncStatusPayload {
  checkedAt: string;
  localRepo: string;
  localBranch: string;
  upstreamRepo: string;
  upstreamBranch: string;
  relation: RepoSyncRelation;
  aheadBy: number;
  behindBy: number;
  incomingCommits: RepoSyncCommitItem[];
  outgoingCommits: RepoSyncCommitItem[];
  incomingFiles: RepoSyncFileChange[];
  outgoingFiles: RepoSyncFileChange[];
  overlapFiles: string[];
  prToUpstreamUrl: string;
  prToLocalUrl: string;
  workflowUrl: string;
  tokenConfigured: boolean;
  rateLimited?: boolean;
  warning?: string;
}

export interface RepoSyncPrResult {
  ok: boolean;
  prConfigured: boolean;
  created: boolean;
  alreadyOpen?: boolean;
  prUrl?: string;
  prNumber?: number;
  compareUrl: string;
  message: string;
}

const SAFE_SEGMENT_RE = /^[a-zA-Z0-9._-]+$/;
const SAFE_BRANCH_RE = /^[a-zA-Z0-9._/-]+$/;

export function isValidRepoSegment(value: string): boolean {
  const v = value.trim();
  return v.length > 0 && v.length <= 100 && SAFE_SEGMENT_RE.test(v) && !v.includes('..');
}

export function isValidBranchName(value: string): boolean {
  const v = value.trim();
  return (
    v.length > 0 &&
    v.length <= 120 &&
    SAFE_BRANCH_RE.test(v) &&
    !v.includes('..') &&
    !v.startsWith('/') &&
    !v.endsWith('/')
  );
}

export function isSafeGitHubUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' && parsed.hostname === 'github.com';
  } catch {
    return false;
  }
}

export function classifySyncRelation(aheadBy: number, behindBy: number): RepoSyncRelation {
  const ahead = Math.max(0, Math.floor(Number(aheadBy) || 0));
  const behind = Math.max(0, Math.floor(Number(behindBy) || 0));
  if (ahead === 0 && behind === 0) return 'in_sync';
  if (ahead > 0 && behind === 0) return 'ahead_only';
  if (ahead === 0 && behind > 0) return 'behind_only';
  return 'diverged';
}

export function findOverlapFiles(
  incomingFiles: ReadonlyArray<Pick<RepoSyncFileChange, 'filename'>>,
  outgoingFiles: ReadonlyArray<Pick<RepoSyncFileChange, 'filename'>>
): string[] {
  const incomingSet = new Set(incomingFiles.map((f) => f.filename.trim()).filter(Boolean));
  const overlaps = new Set<string>();
  for (const file of outgoingFiles) {
    const name = file.filename.trim();
    if (name && incomingSet.has(name)) {
      overlaps.add(name);
    }
  }
  return Array.from(overlaps).sort((a, b) => a.localeCompare(b));
}

export function buildGitHubCompareUrl(params: {
  baseOwner: string;
  baseRepo: string;
  baseBranch: string;
  headOwner: string;
  headRepo: string;
  headBranch: string;
}): string {
  const { baseOwner, baseRepo, baseBranch, headOwner, headRepo, headBranch } = params;
  if (
    !isValidRepoSegment(baseOwner) ||
    !isValidRepoSegment(baseRepo) ||
    !isValidBranchName(baseBranch) ||
    !isValidRepoSegment(headOwner) ||
    !isValidRepoSegment(headRepo) ||
    !isValidBranchName(headBranch)
  ) {
    return 'https://github.com';
  }
  const headRef =
    baseOwner === headOwner && baseRepo === headRepo
      ? encodeURIComponent(headBranch)
      : `${encodeURIComponent(headOwner)}:${encodeURIComponent(headBranch)}`;
  return `https://github.com/${encodeURIComponent(baseOwner)}/${encodeURIComponent(baseRepo)}/compare/${encodeURIComponent(baseBranch)}...${headRef}?expand=1`;
}

export function buildDefaultRepoSyncUrls() {
  return {
    prToUpstreamUrl: buildGitHubCompareUrl({
      baseOwner: DEFAULT_UPSTREAM_OWNER,
      baseRepo: DEFAULT_UPSTREAM_REPO,
      baseBranch: DEFAULT_UPSTREAM_BRANCH,
      headOwner: DEFAULT_LOCAL_OWNER,
      headRepo: DEFAULT_LOCAL_REPO,
      headBranch: DEFAULT_LOCAL_BRANCH,
    }),
    prToLocalUrl: buildGitHubCompareUrl({
      baseOwner: DEFAULT_LOCAL_OWNER,
      baseRepo: DEFAULT_LOCAL_REPO,
      baseBranch: DEFAULT_LOCAL_BRANCH,
      headOwner: DEFAULT_UPSTREAM_OWNER,
      headRepo: DEFAULT_UPSTREAM_REPO,
      headBranch: DEFAULT_UPSTREAM_BRANCH,
    }),
    workflowUrl: `https://github.com/${DEFAULT_LOCAL_OWNER}/${DEFAULT_LOCAL_REPO}/actions/workflows/two-way-repo-sync.yml`,
  };
}

export function getSyncCliCommands() {
  return {
    both: 'npm run sync:paracha',
    pull: 'npm run sync:paracha:pull',
    push: 'npm run sync:paracha:push',
    status: 'npm run sync:paracha:status',
    aiPromptPull:
      'YASIR915/Yasir-Khan se jo naye commits hain wo idhar safely merge kar do, local features mehfooz rakho, build/tests verify karo.',
    aiPromptBoth:
      'Paracha (YASIR915/Yasir-Khan) ke naye features idhar merge karo, build/tests verify karo, aur GitHub sync button dikhao.',
  };
}

export function formatSyncRelationLabel(relation: RepoSyncRelation): string {
  switch (relation) {
    case 'in_sync':
      return 'Fully Synced';
    case 'behind_only':
      return 'New Updates from Paracha';
    case 'ahead_only':
      return 'Local Work Ready to Send';
    case 'diverged':
      return 'Both Sides Have New Work';
  }
}
