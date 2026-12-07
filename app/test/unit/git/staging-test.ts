import { afterEach, describe, it } from 'node:test'
import assert from 'node:assert'
import * as path from 'path'
import { unlink, writeFile } from 'fs/promises'

import { Repository } from '../../../src/models/repository'
import {
  createCommit,
  getChangedFiles,
  getWorkingDirectoryDiff,
} from '../../../src/lib/git'
import {
  computeStagedDiffSelection,
  stagePartialFileSelection,
  stageWorkingDirectoryFiles,
  unstageWorkingDirectoryFiles,
} from '../../../src/lib/git/staging'
import { setUseGitStagingArea } from '../../../src/lib/fork-actions'
import { updateChangedFiles } from '../../../src/lib/stores/updates/changes-state'
import {
  ChangesSelectionKind,
  IChangesState,
} from '../../../src/lib/app-state'
import {
  DiffSelection,
  DiffSelectionType,
  DiffType,
  ITextDiff,
} from '../../../src/models/diff'
import { AppFileStatusKind } from '../../../src/models/status'
import { DefaultCommitMessage } from '../../../src/models/commit-message'
import { RepoRulesInfo } from '../../../src/models/repo-rules'
import {
  setupEmptyRepository,
  setupFixtureRepository,
} from '../../helpers/repositories'
import { getStatusOrThrow } from '../../helpers/status'
import { exec } from 'dugite'

async function getTextDiff(
  repository: Repository,
  filePath: string
): Promise<{
  readonly diff: ITextDiff
  readonly selectableLines: Set<number>
}> {
  const status = await getStatusOrThrow(repository)
  const file = status.workingDirectory.files.find(f => f.path === filePath)
  assert.ok(file !== undefined, `expected ${filePath} in status`)
  const diff = await getWorkingDirectoryDiff(repository, file)
  assert.strictEqual(diff.kind, DiffType.Text)
  const textDiff = diff as ITextDiff
  const selectableLines = new Set<number>()
  textDiff.hunks.forEach(h => {
    h.lines.forEach((line, index) => {
      if (line.isIncludeableLine()) {
        selectableLines.add(h.unifiedDiffStart + index)
      }
    })
  })
  return { diff: textDiff, selectableLines }
}

describe('git/staging (Use Git staging area for Changes checkboxes)', () => {
  afterEach(() => {
    setUseGitStagingArea(false)
  })

  it('keeps default visual-only selection when setting is off', async t => {
    setUseGitStagingArea(false)
    const testRepoPath = await setupFixtureRepository(t, 'test-repo')
    const repository = new Repository(testRepoPath, -1, null, false)

    await writeFile(path.join(repository.path, 'README.md'), 'modified\n')
    await writeFile(path.join(repository.path, 'new.txt'), 'untracked\n')

    const status = await getStatusOrThrow(repository)
    for (const file of status.workingDirectory.files) {
      assert.strictEqual(
        file.selection.getSelectionType(),
        DiffSelectionType.All
      )
    }
  })

  it('maps staged, unstaged, and untracked files from Git index when enabled', async t => {
    setUseGitStagingArea(true)
    const testRepoPath = await setupFixtureRepository(t, 'test-repo')
    const repository = new Repository(testRepoPath, -1, null, false)

    await writeFile(path.join(repository.path, 'README.md'), 'modified\n')
    await writeFile(path.join(repository.path, 'staged-new.txt'), 'hello\n')
    await writeFile(path.join(repository.path, 'untracked.txt'), 'world\n')

    let status = await getStatusOrThrow(repository)
    const byPath = () =>
      new Map(status.workingDirectory.files.map(f => [f.path, f]))

    assert.strictEqual(
      byPath().get('README.md')?.selection.getSelectionType(),
      DiffSelectionType.None
    )
    assert.strictEqual(
      byPath().get('staged-new.txt')?.selection.getSelectionType(),
      DiffSelectionType.None
    )
    assert.strictEqual(
      byPath().get('untracked.txt')?.selection.getSelectionType(),
      DiffSelectionType.None
    )

    await stageWorkingDirectoryFiles(repository, [
      byPath().get('README.md')!,
      byPath().get('staged-new.txt')!,
    ])

    status = await getStatusOrThrow(repository)
    assert.strictEqual(
      byPath().get('README.md')?.selection.getSelectionType(),
      DiffSelectionType.All
    )
    assert.strictEqual(
      byPath().get('staged-new.txt')?.selection.getSelectionType(),
      DiffSelectionType.All
    )
    assert.strictEqual(
      byPath().get('staged-new.txt')?.status.kind,
      AppFileStatusKind.New
    )
    assert.strictEqual(
      byPath().get('untracked.txt')?.selection.getSelectionType(),
      DiffSelectionType.None
    )

    await unstageWorkingDirectoryFiles(repository, [
      byPath().get('README.md')!,
      byPath().get('staged-new.txt')!,
      byPath().get('untracked.txt')!,
    ])

    status = await getStatusOrThrow(repository)
    assert.strictEqual(
      byPath().get('README.md')?.selection.getSelectionType(),
      DiffSelectionType.None
    )
    assert.strictEqual(
      byPath().get('staged-new.txt')?.selection.getSelectionType(),
      DiffSelectionType.None
    )
    assert.strictEqual(
      byPath().get('staged-new.txt')?.status.kind,
      AppFileStatusKind.Untracked
    )
  })

  it('stages and unstages deleted files and works on unborn HEAD', async t => {
    setUseGitStagingArea(true)

    const emptyRepo = await setupEmptyRepository(t)
    await writeFile(path.join(emptyRepo.path, 'first.txt'), 'init\n')
    let status = await getStatusOrThrow(emptyRepo)
    await stageWorkingDirectoryFiles(emptyRepo, status.workingDirectory.files)

    status = await getStatusOrThrow(emptyRepo)
    assert.strictEqual(
      status.workingDirectory.files[0].selection.getSelectionType(),
      DiffSelectionType.All
    )

    await unstageWorkingDirectoryFiles(emptyRepo, status.workingDirectory.files)
    status = await getStatusOrThrow(emptyRepo)
    assert.strictEqual(
      status.workingDirectory.files[0].selection.getSelectionType(),
      DiffSelectionType.None
    )
    assert.strictEqual(
      status.workingDirectory.files[0].status.kind,
      AppFileStatusKind.Untracked
    )

    const fixturePath = await setupFixtureRepository(t, 'test-repo')
    const fixtureRepo = new Repository(fixturePath, -1, null, false)
    await unlink(path.join(fixtureRepo.path, 'README.md'))

    status = await getStatusOrThrow(fixtureRepo)
    const deleted = status.workingDirectory.files.find(
      f => f.path === 'README.md'
    )!
    assert.strictEqual(deleted.status.kind, AppFileStatusKind.Deleted)
    assert.strictEqual(
      deleted.selection.getSelectionType(),
      DiffSelectionType.None
    )

    await stageWorkingDirectoryFiles(fixtureRepo, [deleted])
    status = await getStatusOrThrow(fixtureRepo)
    assert.strictEqual(
      status.workingDirectory.files
        .find(f => f.path === 'README.md')!
        .selection.getSelectionType(),
      DiffSelectionType.All
    )

    await unstageWorkingDirectoryFiles(fixtureRepo, status.workingDirectory.files)
    status = await getStatusOrThrow(fixtureRepo)
    assert.strictEqual(
      status.workingDirectory.files
        .find(f => f.path === 'README.md')!
        .selection.getSelectionType(),
      DiffSelectionType.None
    )
  })

  it('supports partial line staging and reconstructs staged diff line selection', async t => {
    setUseGitStagingArea(true)
    const testRepoPath = await setupFixtureRepository(t, 'test-repo')
    const repository = new Repository(testRepoPath, -1, null, false)

    const filePath = path.join(repository.path, 'multi.txt')
    await writeFile(
      filePath,
      'line1\nline2\nline3\nline4\nline5\nline6\nline7\nline8\nline9\nline10\n'
    )
    await exec(['add', 'multi.txt'], repository.path)
    await exec(['commit', '-m', 'add multi'], repository.path)

    await writeFile(
      filePath,
      'LINE1\nline2\nline3\nline4\nline5\nline6\nline7\nline8\nline9\nLINE10\n'
    )

    const { diff, selectableLines } = await getTextDiff(repository, 'multi.txt')
    assert.strictEqual(diff.hunks.length, 2)

    const firstHunkIndices: number[] = []
    const secondHunkIndices: number[] = []
    diff.hunks[0].lines.forEach((line, idx) => {
      if (line.isIncludeableLine()) {
        firstHunkIndices.push(diff.hunks[0].unifiedDiffStart + idx)
      }
    })
    diff.hunks[1].lines.forEach((line, idx) => {
      if (line.isIncludeableLine()) {
        secondHunkIndices.push(diff.hunks[1].unifiedDiffStart + idx)
      }
    })

    let partial = DiffSelection.fromInitialSelection(
      DiffSelectionType.None
    ).withSelectableLines(selectableLines)
    for (const idx of firstHunkIndices) {
      partial = partial.withLineSelection(idx, true)
    }

    let status = await getStatusOrThrow(repository)
    const file = status.workingDirectory.files.find(f => f.path === 'multi.txt')!
    await stagePartialFileSelection(repository, file, partial)

    status = await getStatusOrThrow(repository)
    const afterPartial = status.workingDirectory.files.find(
      f => f.path === 'multi.txt'
    )!
    assert.strictEqual(
      afterPartial.selection.getSelectionType(),
      DiffSelectionType.Partial
    )

    const reconstructed = await computeStagedDiffSelection(
      repository,
      afterPartial,
      diff,
      selectableLines,
      false
    )
    assert.strictEqual(reconstructed.getSelectionType(), DiffSelectionType.Partial)
    for (const idx of firstHunkIndices) {
      assert.strictEqual(reconstructed.isSelected(idx), true)
    }
    for (const idx of secondHunkIndices) {
      assert.strictEqual(reconstructed.isSelected(idx), false)
    }

    const sha = await createCommit(repository, 'Partial staged commit', [afterPartial], {
      useIndexAsIs: true,
    })
    assert.ok(sha.length > 0)

    const committed = await getChangedFiles(repository, sha)
    assert.deepStrictEqual(
      committed.files.map(f => f.path),
      ['multi.txt']
    )

    status = await getStatusOrThrow(repository)
    const remaining = status.workingDirectory.files.find(
      f => f.path === 'multi.txt'
    )!
    assert.strictEqual(
      remaining.selection.getSelectionType(),
      DiffSelectionType.None
    )
  })

  it('commits only index-staged files with useIndexAsIs and preserves selected file across Untracked/New transition', async t => {
    setUseGitStagingArea(true)
    const testRepoPath = await setupFixtureRepository(t, 'test-repo')
    const repository = new Repository(testRepoPath, -1, null, false)

    await writeFile(path.join(repository.path, 'a.txt'), 'alpha\n')
    await writeFile(path.join(repository.path, 'b.txt'), 'beta\n')

    const initialStatus = await getStatusOrThrow(repository)
    const fileA = initialStatus.workingDirectory.files.find(
      f => f.path === 'a.txt'
    )!
    assert.strictEqual(fileA.id, 'Untracked+a.txt')

    const changesState: IChangesState = {
      workingDirectory: initialStatus.workingDirectory,
      selection: {
        kind: ChangesSelectionKind.WorkingDirectory,
        selectedFileIDs: [fileA.id],
        diff: null,
      },
      commitMessage: DefaultCommitMessage,
      commitMode: 'manual',
      assistedCommit: { kind: 'idle' },
      assistedCommitAvailable: false,
      pushAfterCommit: false,
      showCoAuthoredBy: false,
      coAuthors: [],
      conflictState: null,
      stashEntry: null,
      currentBranchProtected: false,
      currentRepoRulesInfo: new RepoRulesInfo(),
      fileListFilter: {
        filterText: '',
        isIncludedInCommit: false,
        isExcludedFromCommit: false,
        isNewFile: false,
        isModifiedFile: false,
        isDeletedFile: false,
      },
    }

    await stageWorkingDirectoryFiles(repository, [fileA])
    const afterStageStatus = await getStatusOrThrow(repository)
    const updated = updateChangedFiles(changesState, afterStageStatus, false)

    assert.strictEqual(updated.selection.kind, ChangesSelectionKind.WorkingDirectory)
    assert.deepStrictEqual(updated.selection.selectedFileIDs, ['New+a.txt'])
    assert.strictEqual(
      updated.workingDirectory
        .findFileWithID('New+a.txt')
        ?.selection.getSelectionType(),
      DiffSelectionType.All
    )
    assert.strictEqual(
      updated.workingDirectory
        .findFileWithID('Untracked+b.txt')
        ?.selection.getSelectionType(),
      DiffSelectionType.None
    )

    const sha = await createCommit(
      repository,
      'Commit staged a.txt only',
      updated.workingDirectory.files.filter(
        f => f.selection.getSelectionType() !== DiffSelectionType.None
      ),
      { useIndexAsIs: true }
    )
    const committed = await getChangedFiles(repository, sha)
    assert.deepStrictEqual(
      committed.files.map(f => f.path),
      ['a.txt']
    )

    const afterCommit = await getStatusOrThrow(repository)
    assert.deepStrictEqual(
      afterCommit.workingDirectory.files.map(f => f.path),
      ['b.txt']
    )
    assert.strictEqual(
      afterCommit.workingDirectory.files[0].selection.getSelectionType(),
      DiffSelectionType.None
    )
  })
})
