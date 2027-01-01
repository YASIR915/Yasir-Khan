import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDefaultRepoSyncUrls,
  buildGitHubCompareUrl,
  classifySyncRelation,
  findOverlapFiles,
  isSafeGitHubUrl,
  isValidBranchName,
  isValidRepoSegment,
} from './repoSyncEngine.ts';

test('classifySyncRelation returns exact relation for all four states', () => {
  assert.equal(classifySyncRelation(0, 0), 'in_sync');
  assert.equal(classifySyncRelation(3, 0), 'ahead_only');
  assert.equal(classifySyncRelation(0, 2), 'behind_only');
  assert.equal(classifySyncRelation(4, 5), 'diverged');
  assert.equal(classifySyncRelation(-1, -2), 'in_sync');
});

test('findOverlapFiles detects sorted files modified on both repos', () => {
  const overlaps = findOverlapFiles(
    [
      { filename: 'src/App.tsx' },
      { filename: 'src/lib/newA.ts' },
      { filename: 'server.ts' },
    ],
    [
      { filename: 'server.ts' },
      { filename: 'src/lib/newB.ts' },
      { filename: 'src/App.tsx' },
    ]
  );
  assert.deepEqual(overlaps, ['server.ts', 'src/App.tsx']);
});

test('buildGitHubCompareUrl creates safe cross-fork compare links', () => {
  const url = buildGitHubCompareUrl({
    baseOwner: 'YASIR915',
    baseRepo: 'Yasir-Khan',
    baseBranch: 'main',
    headOwner: 'alharramenterprises-ai',
    headRepo: 'Yasir-Khan',
    headBranch: 'main',
  });
  assert.equal(
    url,
    'https://github.com/YASIR915/Yasir-Khan/compare/main...alharramenterprises-ai:main?expand=1'
  );
  assert.equal(isSafeGitHubUrl(url), true);
  assert.equal(isSafeGitHubUrl('javascript:alert(1)'), false);
  assert.equal(isSafeGitHubUrl('https://evil.example/YASIR915/Yasir-Khan'), false);
});

test('validation rejects path traversal and invalid repo segments', () => {
  assert.equal(isValidRepoSegment('Yasir-Khan'), true);
  assert.equal(isValidRepoSegment('../evil'), false);
  assert.equal(isValidRepoSegment('a/b'), false);
  assert.equal(isValidBranchName('main'), true);
  assert.equal(isValidBranchName('sync/from-paracha'), true);
  assert.equal(isValidBranchName('main..other'), false);
  assert.equal(isValidBranchName('/leading'), false);
});

test('buildDefaultRepoSyncUrls points to configured repos and workflow', () => {
  const urls = buildDefaultRepoSyncUrls();
  assert.ok(urls.prToUpstreamUrl.includes('YASIR915/Yasir-Khan/compare/main...alharramenterprises-ai:main'));
  assert.ok(urls.prToLocalUrl.includes('alharramenterprises-ai/Yasir-Khan/compare/main...YASIR915:main'));
  assert.ok(urls.workflowUrl.includes('two-way-repo-sync.yml'));
});
