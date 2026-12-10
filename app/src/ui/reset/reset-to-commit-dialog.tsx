import * as React from 'react'
import { Repository } from '../../models/repository'
import { Branch } from '../../models/branch'
import { Commit } from '../../models/commit'
import { GitResetMode } from '../../lib/git/reset'
import { subscribeResetToCommit } from '../../lib/fork-actions'
import {
  Dialog,
  DialogContent,
  DialogError,
  DialogFooter,
  DialogStackContext,
  OkCancelButtonGroup,
} from '../dialog'
import {
  ISegmentedItem,
  VerticalSegmentedControl,
} from '../lib/vertical-segmented-control'
import { Ref } from '../lib/ref'
import { Row } from '../lib/row'
import { Octicon } from '../octicons'
import * as octicons from '../octicons/octicons.generated'

type ResetModeChoice = 'soft' | 'hard'

interface IResetToCommitOverlayProps {
  readonly repository: Repository | null
  readonly currentBranch: Branch | null
  readonly uncommittedChangesCount: number
  readonly localCommitSHAs: ReadonlyArray<string>
  readonly commitLookup: ReadonlyMap<string, Commit> | null
  readonly onResetToCommit: (
    repository: Repository,
    commit: Commit,
    mode: GitResetMode
  ) => Promise<void>
}

interface IResetToCommitOverlayState {
  readonly commit: Commit | null
  readonly mode: ResetModeChoice
  readonly resetting: boolean
  readonly error: string | null
}

const resetModeItems: ReadonlyArray<ISegmentedItem<ResetModeChoice>> = [
  {
    key: 'soft',
    title: 'Soft (--soft)',
    description:
      'Moves HEAD to this commit and keeps all subsequent changes staged in the index and working tree.',
  },
  {
    key: 'hard',
    title: 'Hard (--hard)',
    description:
      'Moves HEAD to this commit and discards all subsequent commits and uncommitted changes to tracked files.',
  },
]

export class ResetToCommitOverlay extends React.Component<
  IResetToCommitOverlayProps,
  IResetToCommitOverlayState
> {
  private unsubscribe: (() => void) | null = null

  public constructor(props: IResetToCommitOverlayProps) {
    super(props)
    this.state = {
      commit: null,
      mode: 'soft',
      resetting: false,
      error: null,
    }
  }

  public componentDidMount(): void {
    this.unsubscribe = subscribeResetToCommit(this.open)
  }

  public componentWillUnmount(): void {
    this.unsubscribe?.()
  }

  private open = (commit: Commit): void => {
    if (!this.props.repository) {
      return
    }
    this.setState({
      commit,
      mode: 'soft',
      resetting: false,
      error: null,
    })
  }

  private close = (): void => {
    if (this.state.resetting) {
      return
    }
    this.setState({ commit: null, error: null })
  }

  private onModeChanged = (mode: ResetModeChoice): void => {
    this.setState({ mode })
  }

  private isRewritingPushedHistory(commit: Commit): boolean {
    const { currentBranch, localCommitSHAs, commitLookup } = this.props
    if (!currentBranch || currentBranch.upstream === null) {
      return false
    }
    if (commit.sha === currentBranch.tip.sha) {
      return false
    }
    if (localCommitSHAs.includes(commit.sha)) {
      return false
    }
    if (localCommitSHAs.length > 0 && commitLookup !== null) {
      const oldestLocal = commitLookup.get(
        localCommitSHAs[localCommitSHAs.length - 1]
      )
      if (oldestLocal && oldestLocal.parentSHAs.includes(commit.sha)) {
        return false
      }
    }
    return true
  }

  private onSubmit = async (): Promise<void> => {
    const { repository, onResetToCommit } = this.props
    const { commit, mode, resetting } = this.state
    if (!repository || !commit || resetting) {
      return
    }

    this.setState({ resetting: true, error: null })
    try {
      const gitMode = mode === 'hard' ? GitResetMode.Hard : GitResetMode.Soft
      await onResetToCommit(repository, commit, gitMode)
      this.setState({ commit: null, resetting: false, error: null })
    } catch (err) {
      this.setState({
        resetting: false,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  public render() {
    const { commit, mode, resetting, error } = this.state
    if (!commit) {
      return null
    }

    const { currentBranch, uncommittedChangesCount } = this.props
    const isHard = mode === 'hard'
    const rewritesPushed = this.isRewritingPushedHistory(commit)

    return (
      <DialogStackContext.Provider value={{ isTopMost: true }}>
        <Dialog
          id="reset-to-commit"
          title={
            __DARWIN__ ? 'Reset to This Commit' : 'Reset to this commit'
          }
          onSubmit={this.onSubmit}
          onDismissed={this.close}
          loading={resetting}
          disabled={resetting}
          dismissDisabled={resetting}
        >
          {error && <DialogError>{error}</DialogError>}

          <DialogContent>
            <Row className="reset-commit-target-row">
              <span>
                Reset{' '}
                {currentBranch ? (
                  <Ref>{currentBranch.name}</Ref>
                ) : (
                  <Ref>HEAD</Ref>
                )}{' '}
                to:
              </span>
            </Row>

            <div className="reset-commit-card">
              <span className="reset-commit-sha">{commit.shortSha}</span>
              <span className="reset-commit-summary" title={commit.summary}>
                {commit.summary}
              </span>
            </div>

            <Row>
              <VerticalSegmentedControl<ResetModeChoice>
                label="Reset mode"
                items={resetModeItems}
                selectedKey={mode}
                onSelectionChanged={this.onModeChanged}
              />
            </Row>

            {isHard && (
              <div className="reset-commit-callout danger">
                <Octicon symbol={octicons.alert} />
                <div>
                  {uncommittedChangesCount > 0 ? (
                    <>
                      This will permanently discard{' '}
                      <strong>
                        {uncommittedChangesCount} uncommitted{' '}
                        {uncommittedChangesCount === 1 ? 'file' : 'files'}
                      </strong>{' '}
                      (tracked changes) and reset the working tree to{' '}
                      <code>{commit.shortSha}</code>. Untracked files are left
                      untouched.
                    </>
                  ) : (
                    <>
                      This will permanently discard all tracked working tree
                      changes and reset the branch to{' '}
                      <code>{commit.shortSha}</code>. Untracked files are left
                      untouched.
                    </>
                  )}
                </div>
              </div>
            )}

            {rewritesPushed && (
              <div className="reset-commit-callout info">
                <Octicon symbol={octicons.info} />
                <div>
                  This commit is already pushed or outside unpushed local
                  commits. Updating the remote branch afterwards will require a
                  force push.
                </div>
              </div>
            )}
          </DialogContent>

          <DialogFooter>
            <OkCancelButtonGroup
              destructive={isHard}
              okButtonText={isHard ? 'Reset Hard' : 'Reset Soft'}
              okButtonDisabled={resetting}
            />
          </DialogFooter>
        </Dialog>
      </DialogStackContext.Provider>
    )
  }
}
