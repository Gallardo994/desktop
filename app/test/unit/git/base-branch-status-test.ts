import { describe, it } from 'node:test'
import assert from 'node:assert'
import * as path from 'path'
import { writeFile } from 'fs/promises'
import { exec } from 'dugite'

import { Repository } from '../../../src/models/repository'
import { getBranches } from '../../../src/lib/git'
import {
  clearRecordedBaseBranch,
  getBaseBranchStatus,
  getBaseBranchStatusResult,
  setNoRecordedBaseBranch,
  setRecordedBaseBranch,
} from '../../../src/lib/git/base-branch-status'
import { setupEmptyRepository } from '../../helpers/repositories'

async function gitOk(args: string[], cwd: string): Promise<string> {
  const result = await exec(args, cwd)
  assert.strictEqual(
    result.exitCode,
    0,
    `git ${args.join(' ')} failed: ${result.stderr}`
  )
  return result.stdout.trim()
}

async function setupRepoWithOrigin(t: any): Promise<{
  readonly localRepo: Repository
  readonly remotePath: string
}> {
  const remoteRepo = await setupEmptyRepository(t)
  await gitOk(['config', 'receive.denyCurrentBranch', 'ignore'], remoteRepo.path)
  const localRepo = await setupEmptyRepository(t)

  await gitOk(['checkout', '-b', 'main'], localRepo.path)
  await writeFile(path.join(localRepo.path, 'shared.txt'), 'base line\n')
  await gitOk(['add', 'shared.txt'], localRepo.path)
  await gitOk(['commit', '-m', 'Initial commit'], localRepo.path)
  await gitOk(['remote', 'add', 'origin', remoteRepo.path], localRepo.path)
  await gitOk(['push', '-u', 'origin', 'main'], localRepo.path)

  return { localRepo, remotePath: remoteRepo.path }
}

async function findBranch(repository: Repository, name: string) {
  const branches = await getBranches(repository)
  const found = branches.find(b => b.name === name)
  assert.ok(found !== undefined, `expected branch ${name}`)
  return found
}

describe('git/base-branch-status', () => {
  it('checks HEAD against origin/<recorded-base> and detects behind commits and conflicts', async t => {
    const { localRepo } = await setupRepoWithOrigin(t)

    await gitOk(['checkout', '-b', 'epic'], localRepo.path)
    await writeFile(path.join(localRepo.path, 'epic.txt'), 'epic 1\n')
    await gitOk(['add', 'epic.txt'], localRepo.path)
    await gitOk(['commit', '-m', 'Epic 1'], localRepo.path)
    await gitOk(['push', '-u', 'origin', 'epic'], localRepo.path)

    await gitOk(['checkout', '-b', 'subtask'], localRepo.path)
    await setRecordedBaseBranch(localRepo, 'subtask', 'epic')
    await writeFile(path.join(localRepo.path, 'shared.txt'), 'subtask edit\n')
    await gitOk(['add', 'shared.txt'], localRepo.path)
    await gitOk(['commit', '-m', 'Subtask edit'], localRepo.path)

    await gitOk(['checkout', 'epic'], localRepo.path)
    await writeFile(path.join(localRepo.path, 'clean.txt'), 'no conflict\n')
    await gitOk(['add', 'clean.txt'], localRepo.path)
    await gitOk(['commit', '-m', 'Epic clean commit'], localRepo.path)
    await gitOk(['push', 'origin', 'epic'], localRepo.path)
    await gitOk(['reset', '--hard', 'HEAD~1'], localRepo.path)

    await gitOk(['checkout', 'subtask'], localRepo.path)

    const mainBranch = await findBranch(localRepo, 'main')
    let subtaskBranch = await findBranch(localRepo, 'subtask')

    let status = await getBaseBranchStatus(
      localRepo,
      subtaskBranch,
      mainBranch,
      null
    )
    assert.ok(status !== null)
    assert.strictEqual(status.baseBranchName, 'epic')
    assert.strictEqual(status.baseRefName, 'origin/epic')
    assert.strictEqual(status.behind, 1)
    assert.strictEqual(status.ahead, 1)
    assert.strictEqual(status.conflictCount, 0)
    assert.deepStrictEqual(status.conflictedFiles, [])
    assert.strictEqual(status.isRecorded, true)

    await writeFile(path.join(localRepo.path, 'clean.txt'), 'dirty working tree\n')
    status = await getBaseBranchStatus(
      localRepo,
      subtaskBranch,
      mainBranch,
      null
    )
    assert.strictEqual(status?.conflictCount, 0)
    await gitOk(['clean', '-fd'], localRepo.path)

    await gitOk(['checkout', 'epic'], localRepo.path)
    await gitOk(['reset', '--hard', 'origin/epic'], localRepo.path)
    await writeFile(path.join(localRepo.path, 'shared.txt'), 'epic conflict\n')
    await gitOk(['add', 'shared.txt'], localRepo.path)
    await gitOk(['commit', '-m', 'Epic conflicting edit'], localRepo.path)
    await gitOk(['push', 'origin', 'epic'], localRepo.path)

    await gitOk(['checkout', 'subtask'], localRepo.path)
    subtaskBranch = await findBranch(localRepo, 'subtask')

    status = await getBaseBranchStatus(
      localRepo,
      subtaskBranch,
      mainBranch,
      null
    )
    assert.ok(status !== null)
    assert.strictEqual(status.baseRefName, 'origin/epic')
    assert.strictEqual(status.behind, 2)
    assert.strictEqual(status.ahead, 1)
    assert.strictEqual(status.conflictCount, 1)
    assert.deepStrictEqual(status.conflictedFiles, ['shared.txt'])
  })

  it('infers intermediate base branch from commit graph without picking child branches', async t => {
    const { localRepo } = await setupRepoWithOrigin(t)

    await gitOk(['checkout', '-b', 'parent-feature'], localRepo.path)
    await writeFile(path.join(localRepo.path, 'parent.txt'), 'p1\n')
    await gitOk(['add', 'parent.txt'], localRepo.path)
    await gitOk(['commit', '-m', 'Parent 1'], localRepo.path)
    await gitOk(['push', '-u', 'origin', 'parent-feature'], localRepo.path)

    await gitOk(['checkout', '-b', 'child-feature'], localRepo.path)
    await writeFile(path.join(localRepo.path, 'shared.txt'), 'child change\n')
    await gitOk(['add', 'shared.txt'], localRepo.path)
    await gitOk(['commit', '-m', 'Child 1'], localRepo.path)

    await gitOk(['checkout', '-b', 'grandchild'], localRepo.path)
    await writeFile(path.join(localRepo.path, 'grandchild.txt'), 'gc\n')
    await gitOk(['add', 'grandchild.txt'], localRepo.path)
    await gitOk(['commit', '-m', 'Grandchild 1'], localRepo.path)
    await gitOk(['push', '-u', 'origin', 'grandchild'], localRepo.path)

    await gitOk(['checkout', 'parent-feature'], localRepo.path)
    await writeFile(path.join(localRepo.path, 'shared.txt'), 'parent conflict\n')
    await gitOk(['add', 'shared.txt'], localRepo.path)
    await gitOk(['commit', '-m', 'Parent 2'], localRepo.path)
    await gitOk(['push', 'origin', 'parent-feature'], localRepo.path)

    await gitOk(['checkout', 'child-feature'], localRepo.path)
    await gitOk(
      ['reflog', 'expire', '--expire=now', '--all'],
      localRepo.path
    )

    const mainBranch = await findBranch(localRepo, 'main')
    const childBranch = await findBranch(localRepo, 'child-feature')

    const status = await getBaseBranchStatus(
      localRepo,
      childBranch,
      mainBranch,
      null
    )
    assert.ok(status !== null)
    assert.strictEqual(status.baseBranchName, 'parent-feature')
    assert.strictEqual(status.baseRefName, 'origin/parent-feature')
    assert.strictEqual(status.behind, 1)
    assert.strictEqual(status.conflictCount, 1)
    assert.deepStrictEqual(status.conflictedFiles, ['shared.txt'])
    assert.strictEqual(status.isRecorded, false)
  })

  it('returns null on default branch unless explicitly overridden', async t => {
    const { localRepo } = await setupRepoWithOrigin(t)

    await gitOk(['checkout', '-b', 'develop'], localRepo.path)
    await writeFile(path.join(localRepo.path, 'dev.txt'), 'dev\n')
    await gitOk(['add', 'dev.txt'], localRepo.path)
    await gitOk(['commit', '-m', 'Dev 1'], localRepo.path)
    await gitOk(['push', '-u', 'origin', 'develop'], localRepo.path)

    await gitOk(['checkout', 'main'], localRepo.path)
    const mainBranch = await findBranch(localRepo, 'main')

    const defaultStatus = await getBaseBranchStatus(
      localRepo,
      mainBranch,
      mainBranch,
      null
    )
    assert.strictEqual(defaultStatus, null)

    await setRecordedBaseBranch(localRepo, 'main', 'develop')
    const overriddenStatus = await getBaseBranchStatus(
      localRepo,
      mainBranch,
      mainBranch,
      null
    )
    assert.ok(overriddenStatus !== null)
    assert.strictEqual(overriddenStatus.baseRefName, 'origin/develop')
    assert.strictEqual(overriddenStatus.behind, 1)
    assert.strictEqual(overriddenStatus.conflictCount, 0)

    await clearRecordedBaseBranch(localRepo, 'main')
    const clearedStatus = await getBaseBranchStatus(
      localRepo,
      mainBranch,
      mainBranch,
      null
    )
    assert.strictEqual(clearedStatus, null)
  })

  it('suppresses base branch detection when explicitly set to none', async t => {
    const { localRepo } = await setupRepoWithOrigin(t)

    await gitOk(['checkout', '-b', '6.3'], localRepo.path)
    await writeFile(path.join(localRepo.path, 'v63.txt'), '6.3\n')
    await gitOk(['add', 'v63.txt'], localRepo.path)
    await gitOk(['commit', '-m', '6.3 commit'], localRepo.path)

    const mainBranch = await findBranch(localRepo, 'main')
    const releaseBranch = await findBranch(localRepo, '6.3')

    const autoResult = await getBaseBranchStatusResult(
      localRepo,
      releaseBranch,
      mainBranch,
      null
    )
    assert.strictEqual(autoResult.isNone, false)
    assert.ok(autoResult.status !== null)
    assert.strictEqual(autoResult.status.baseBranchName, 'main')

    await setNoRecordedBaseBranch(localRepo, '6.3')
    const noneResult = await getBaseBranchStatusResult(
      localRepo,
      releaseBranch,
      mainBranch,
      null
    )
    assert.strictEqual(noneResult.isNone, true)
    assert.strictEqual(noneResult.status, null)
    assert.strictEqual(
      await getBaseBranchStatus(localRepo, releaseBranch, mainBranch, null),
      null
    )

    await clearRecordedBaseBranch(localRepo, '6.3')
    const restoredResult = await getBaseBranchStatusResult(
      localRepo,
      releaseBranch,
      mainBranch,
      null
    )
    assert.strictEqual(restoredResult.isNone, false)
    assert.ok(restoredResult.status !== null)
    assert.strictEqual(restoredResult.status.baseBranchName, 'main')
  })
})
