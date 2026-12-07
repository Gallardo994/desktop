import assert from 'node:assert'
import { it } from 'node:test'
import * as React from 'react'

import { Branch, BranchType } from '../../../src/models/branch'
import { Repository } from '../../../src/models/repository'
import { TipState } from '../../../src/models/tip'
import { UncommittedChangesStrategy } from '../../../src/models/uncommitted-changes-strategy'
import { CreateBranch } from '../../../src/ui/create-branch/create-branch-dialog'
import { Dispatcher } from '../../../src/ui/dispatcher'
import { StashAndSwitchBranch } from '../../../src/ui/stash-changes/stash-and-switch-branch-dialog'
import { fireEvent, render, screen } from '../../helpers/ui/render'

const repository = new Repository('/repo', 1, null, false)
const currentBranch = new Branch(
  'main',
  null,
  { sha: 'abc123' },
  BranchType.Local,
  'refs/heads/main'
)
const branchToCheckout = new Branch(
  'feature',
  null,
  { sha: 'def456' },
  BranchType.Local,
  'refs/heads/feature'
)

it('disables the switch button after clicking it', async t => {
  const electron = await import('electron')
  const previousSend = electron.ipcRenderer.send
  electron.ipcRenderer.send = () => {}
  t.after(() => {
    electron.ipcRenderer.send = previousSend
  })

  const strategies: Array<UncommittedChangesStrategy | undefined> = []
  const dispatcher = {
    checkoutBranch: (
      _repo: Repository,
      _branch: Branch,
      strategy?: UncommittedChangesStrategy
    ) => {
      strategies.push(strategy)
      return new Promise<Repository>(() => {})
    },
  } as unknown as Dispatcher

  render(
    <StashAndSwitchBranch
      repository={repository}
      dispatcher={dispatcher}
      currentBranch={currentBranch}
      branchToCheckout={branchToCheckout}
      hasAssociatedStash={false}
      onDismissed={() => {}}
    />
  )

  const button = screen.getByRole('button', {
    name: /Switch branch/i,
    hidden: true,
  })

  assert.equal(button.getAttribute('aria-disabled'), null)
  fireEvent.click(button)
  assert.equal(button.getAttribute('aria-disabled'), 'true')
  assert.deepStrictEqual(strategies, [
    UncommittedChangesStrategy.MoveToNewBranch,
  ])
})

it('defaults CreateBranch to current branch while still showing default branch option', async t => {
  const electron = await import('electron')
  const previousSend = electron.ipcRenderer.send
  electron.ipcRenderer.send = () => {}
  t.after(() => {
    electron.ipcRenderer.send = previousSend
  })

  const created: Array<{
    readonly name: string
    readonly startPoint: string | null
  }> = []

  render(
    <CreateBranch
      repository={repository}
      dispatcher={{} as Dispatcher}
      onDismissed={() => {}}
      tip={{ kind: TipState.Valid, branch: branchToCheckout }}
      defaultBranch={currentBranch}
      upstreamDefaultBranch={null}
      upstreamGitHubRepository={null}
      allBranches={[currentBranch, branchToCheckout]}
      initialName="next-branch"
      accounts={[]}
      cachedRepoRulesets={new Map()}
      createBranch={(name, startPoint) => {
        created.push({ name, startPoint })
      }}
    />
  )

  assert.ok(screen.getByText('main'))
  assert.ok(screen.getByText('feature'))

  const button = screen.getByRole('button', {
    name: /Create branch/i,
    hidden: true,
  })
  fireEvent.click(button)

  assert.deepStrictEqual(created, [{ name: 'next-branch', startPoint: null }])
})
