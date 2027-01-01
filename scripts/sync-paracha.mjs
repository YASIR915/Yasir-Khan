#!/usr/bin/env node
/**
 * Two-Way Safe Sync CLI: YASIR915/Yasir-Khan (Paracha) <-> alharramenterprises-ai/Yasir-Khan (Local)
 *
 * Usage:
 *   npm run sync:paracha         -> Pull Paracha updates safely, then push local branch & print PR link
 *   npm run sync:paracha:status  -> Show ahead/behind commits & overlapping files without modifying files
 *   npm run sync:paracha:pull    -> Pull new commits from Paracha into current branch (safe merge)
 *   npm run sync:paracha:push    -> Push local commits to origin & print PR link to Paracha
 */
import { execFileSync } from 'node:child_process';

const UPSTREAM_NAME = 'paracha';
const UPSTREAM_URL = 'https://github.com/YASIR915/Yasir-Khan.git';
const LOCAL_OWNER = 'alharramenterprises-ai';
const LOCAL_REPO = 'Yasir-Khan';
const UPSTREAM_OWNER = 'YASIR915';
const BRANCH = 'main';

const mode = String(process.argv[2] || 'both').trim().toLowerCase();
if (!['both', 'status', 'pull', 'push'].includes(mode)) {
  console.error('Invalid mode. Use: status | pull | push | both');
  process.exit(1);
}

function runGit(args, options = {}) {
  return execFileSync('git', args, {
    encoding: 'utf8',
    stdio: options.inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'],
  });
}

function hasGitRepo() {
  try {
    runGit(['rev-parse', '--is-inside-work-tree']);
    return true;
  } catch {
    return false;
  }
}

function ensureUpstreamRemote() {
  const remotes = runGit(['remote']).split(/\r?\n/).map((r) => r.trim()).filter(Boolean);
  if (!remotes.includes(UPSTREAM_NAME)) {
    runGit(['remote', 'add', UPSTREAM_NAME, UPSTREAM_URL]);
    console.log(`Added remote '${UPSTREAM_NAME}' -> ${UPSTREAM_URL}`);
  }
}

function isWorkingTreeClean() {
  return runGit(['status', '--porcelain']).trim() === '';
}

function printPrLinks() {
  console.log('\nPR Links (1-click on GitHub):');
  console.log(
    `  Send to Paracha : https://github.com/${UPSTREAM_OWNER}/${LOCAL_REPO}/compare/${BRANCH}...${LOCAL_OWNER}:${BRANCH}?expand=1`
  );
  console.log(
    `  Pull in GitHub  : https://github.com/${LOCAL_OWNER}/${LOCAL_REPO}/compare/${BRANCH}...${UPSTREAM_OWNER}:${BRANCH}?expand=1`
  );
}

function showStatus() {
  runGit(['fetch', 'origin', BRANCH]);
  runGit(['fetch', UPSTREAM_NAME, BRANCH]);

  const counts = runGit(['rev-list', '--left-right', '--count', `HEAD...${UPSTREAM_NAME}/${BRANCH}`])
    .trim()
    .split(/\s+/);
  const ahead = Number(counts[0] || 0);
  const behind = Number(counts[1] || 0);

  console.log(`\nLocal vs Paracha (${UPSTREAM_OWNER}/${LOCAL_REPO}:${BRANCH})`);
  console.log(`  Ahead  (local commits to send)   : ${ahead}`);
  console.log(`  Behind (Paracha commits to pull) : ${behind}`);

  if (behind > 0) {
    console.log('\nNew commits on Paracha:');
    console.log(runGit(['log', '--oneline', '-n', '15', `HEAD..${UPSTREAM_NAME}/${BRANCH}`]).trim());
  }
  if (ahead > 0) {
    console.log('\nLocal commits not yet on Paracha:');
    console.log(runGit(['log', '--oneline', '-n', '15', `${UPSTREAM_NAME}/${BRANCH}..HEAD`]).trim());
  }

  return { ahead, behind };
}

function main() {
  if (!hasGitRepo()) {
    console.error('This folder is not a git repository yet.');
    console.error(`Clone https://github.com/${LOCAL_OWNER}/${LOCAL_REPO}.git on your PC, then run: npm run sync:paracha`);
    printPrLinks();
    process.exit(1);
  }

  ensureUpstreamRemote();
  const { ahead, behind } = showStatus();

  if (mode === 'status') {
    printPrLinks();
    return;
  }

  if ((mode === 'pull' || mode === 'both') && behind > 0) {
    if (!isWorkingTreeClean()) {
      console.error('\nUncommitted changes detected! Commit or stash your local changes before pulling.');
      process.exit(1);
    }
    console.log(`\nMerging ${behind} commit(s) from Paracha (${UPSTREAM_NAME}/${BRANCH})...`);
    try {
      runGit(['merge', '--no-edit', `${UPSTREAM_NAME}/${BRANCH}`], { inherit: true });
      console.log('Successfully merged Paracha updates with all local features preserved.');
    } catch {
      console.error('\nMerge conflict detected! No files were force-overwritten.');
      console.error('Resolve conflicts manually, or run: git merge --abort');
      process.exit(1);
    }
  } else if (mode === 'pull' || mode === 'both') {
    console.log('\nAlready up to date with Paracha — nothing to pull.');
  }

  if (mode === 'push' || mode === 'both') {
    console.log(`\nPushing local '${BRANCH}' to origin...`);
    runGit(['push', 'origin', BRANCH], { inherit: true });
    if (ahead > 0 || behind > 0) {
      console.log('\nLocal repo updated on GitHub.');
    }
    printPrLinks();
  }
}

main();
