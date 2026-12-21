import * as React from 'react'
import classNames from 'classnames'
import {
  IGraphWorkspaceRefTreeData,
  ILocalBranchRef,
  IRemoteBranchGroup,
  IRemoteBranchRef,
  IStashRef,
  ISubmoduleRef,
  ITagRef,
} from '../../lib/git/graph-workspace'
import { IMenuItem, showContextualMenu } from '../../lib/menu-item'
import { writeClipboardText } from '../main-process-proxy'
import { Octicon } from '../octicons'
import * as octicons from '../octicons/octicons.generated'

type SectionKey = 'local' | 'remote' | 'stashes' | 'tags' | 'submodules'

interface IBranchTreeFolder<T> {
  readonly kind: 'folder'
  readonly name: string
  readonly path: string
  readonly children: ReadonlyArray<BranchTreeNode<T>>
}

interface IBranchTreeLeaf<T> {
  readonly kind: 'leaf'
  readonly label: string
  readonly item: T
}

type BranchTreeNode<T> = IBranchTreeFolder<T> | IBranchTreeLeaf<T>

function buildBranchTree<T>(
  items: ReadonlyArray<T>,
  getName: (item: T) => string,
  prefixPath: string
): ReadonlyArray<BranchTreeNode<T>> {
  interface MutableFolder {
    readonly name: string
    readonly path: string
    readonly folders: Map<string, MutableFolder>
    readonly leaves: Array<IBranchTreeLeaf<T>>
  }

  const root: MutableFolder = {
    name: '',
    path: prefixPath,
    folders: new Map(),
    leaves: [],
  }

  for (const item of items) {
    const fullName = getName(item)
    const parts = fullName.split('/')
    let current = root
    for (let i = 0; i < parts.length - 1; i++) {
      const part = parts[i]
      const folderPath = `${current.path}/${part}`
      let next = current.folders.get(part)
      if (!next) {
        next = {
          name: part,
          path: folderPath,
          folders: new Map(),
          leaves: [],
        }
        current.folders.set(part, next)
      }
      current = next
    }
    current.leaves.push({
      kind: 'leaf',
      label: parts[parts.length - 1],
      item,
    })
  }

  const finalize = (folder: MutableFolder): ReadonlyArray<BranchTreeNode<T>> => {
    const folderNodes: IBranchTreeFolder<T>[] = Array.from(
      folder.folders.values()
    )
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(child => ({
        kind: 'folder',
        name: child.name,
        path: child.path,
        children: finalize(child),
      }))
    return [...folderNodes, ...folder.leaves]
  }

  return finalize(root)
}

export interface ILeftRefsPanelProps {
  readonly refTree: IGraphWorkspaceRefTreeData | null
  readonly width: number
  readonly activeCommitSha: string | null
  readonly activeStashRef: string | null
  readonly hasWipChanges: boolean
  readonly onSelectSha: (sha: string) => void
  readonly onSelectStash: (stash: IStashRef) => void
  readonly onCheckoutLocalBranch: (branch: ILocalBranchRef) => void
  readonly onCheckoutRemoteBranch: (branch: IRemoteBranchRef) => void
  readonly onMergeRef: (refName: string) => void
  readonly onRebaseOntoRef: (refName: string) => void
  readonly onCreateBranchFromSha: (sha: string) => void
  readonly onDeleteLocalBranch: (branch: ILocalBranchRef) => void
  readonly onDeleteRemoteBranch: (branch: IRemoteBranchRef) => void
  readonly onDeleteTag: (tag: ITagRef) => void
  readonly onStashAction: (
    stash: IStashRef,
    mode: 'apply' | 'pop' | 'drop'
  ) => void
  readonly onCreateStash: () => void
  readonly onOpenSubmodule: (submodulePath: string) => void
  readonly onResize: (width: number) => void
}

interface ILeftRefsPanelState {
  readonly filter: string
  readonly collapsedSections: Readonly<Record<SectionKey, boolean>>
  readonly collapsedFolders: ReadonlySet<string>
  readonly collapsedRemotes: ReadonlySet<string>
}

export class LeftRefsPanel extends React.Component<
  ILeftRefsPanelProps,
  ILeftRefsPanelState
> {
  private dragStartX: number | null = null
  private dragStartWidth: number | null = null

  public constructor(props: ILeftRefsPanelProps) {
    super(props)
    this.state = {
      filter: '',
      collapsedSections: {
        local: false,
        remote: false,
        stashes: false,
        tags: true,
        submodules: true,
      },
      collapsedFolders: new Set(),
      collapsedRemotes: new Set(),
    }
  }

  public componentWillUnmount(): void {
    window.removeEventListener('mousemove', this.onResizeMove)
    window.removeEventListener('mouseup', this.onResizeEnd)
  }

  private onResizeStart = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault()
    this.dragStartX = e.clientX
    this.dragStartWidth = this.props.width
    window.addEventListener('mousemove', this.onResizeMove)
    window.addEventListener('mouseup', this.onResizeEnd)
  }

  private onResizeMove = (e: MouseEvent) => {
    if (this.dragStartX === null || this.dragStartWidth === null) {
      return
    }
    const next = Math.max(
      170,
      Math.min(420, this.dragStartWidth + (e.clientX - this.dragStartX))
    )
    this.props.onResize(next)
  }

  private onResizeEnd = () => {
    this.dragStartX = null
    this.dragStartWidth = null
    window.removeEventListener('mousemove', this.onResizeMove)
    window.removeEventListener('mouseup', this.onResizeEnd)
  }

  private toggleSection(section: SectionKey) {
    this.setState(prev => ({
      collapsedSections: {
        ...prev.collapsedSections,
        [section]: !prev.collapsedSections[section],
      },
    }))
  }

  private toggleFolder(path: string) {
    this.setState(prev => {
      const next = new Set(prev.collapsedFolders)
      if (next.has(path)) {
        next.delete(path)
      } else {
        next.add(path)
      }
      return { collapsedFolders: next }
    })
  }

  private toggleRemote(remoteName: string) {
    this.setState(prev => {
      const next = new Set(prev.collapsedRemotes)
      if (next.has(remoteName)) {
        next.delete(remoteName)
      } else {
        next.add(remoteName)
      }
      return { collapsedRemotes: next }
    })
  }

  private onLocalBranchContextMenu(
    branch: ILocalBranchRef,
    e: React.MouseEvent
  ) {
    e.preventDefault()
    const headBranch = this.props.refTree?.headBranch
    const items: IMenuItem[] = [
      {
        label: `Checkout ${branch.name}`,
        enabled: !branch.isHead,
        action: () => this.props.onCheckoutLocalBranch(branch),
      },
      { type: 'separator' },
      {
        label: headBranch
          ? `Merge ${branch.name} into ${headBranch}`
          : `Merge ${branch.name}`,
        enabled: !branch.isHead && headBranch !== null,
        action: () => this.props.onMergeRef(branch.name),
      },
      {
        label: headBranch
          ? `Rebase ${headBranch} onto ${branch.name}`
          : `Rebase onto ${branch.name}`,
        enabled: !branch.isHead && headBranch !== null,
        action: () => this.props.onRebaseOntoRef(branch.name),
      },
      { type: 'separator' },
      {
        label: 'Create Branch Here...',
        action: () => this.props.onCreateBranchFromSha(branch.sha),
      },
      {
        label: 'Copy Branch Name',
        action: () => writeClipboardText(branch.name),
      },
      { type: 'separator' },
      {
        label: `Delete ${branch.name}...`,
        enabled: !branch.isHead,
        action: () => this.props.onDeleteLocalBranch(branch),
      },
    ]
    showContextualMenu(items)
  }

  private onRemoteBranchContextMenu(
    branch: IRemoteBranchRef,
    e: React.MouseEvent
  ) {
    e.preventDefault()
    const headBranch = this.props.refTree?.headBranch
    const items: IMenuItem[] = [
      {
        label: `Checkout ${branch.name}`,
        action: () => this.props.onCheckoutRemoteBranch(branch),
      },
      { type: 'separator' },
      {
        label: headBranch
          ? `Merge ${branch.name} into ${headBranch}`
          : `Merge ${branch.name}`,
        enabled: headBranch !== null,
        action: () => this.props.onMergeRef(branch.name),
      },
      {
        label: headBranch
          ? `Rebase ${headBranch} onto ${branch.name}`
          : `Rebase onto ${branch.name}`,
        enabled: headBranch !== null,
        action: () => this.props.onRebaseOntoRef(branch.name),
      },
      { type: 'separator' },
      {
        label: 'Create Branch Here...',
        action: () => this.props.onCreateBranchFromSha(branch.sha),
      },
      {
        label: 'Copy Branch Name',
        action: () => writeClipboardText(branch.name),
      },
      { type: 'separator' },
      {
        label: `Delete ${branch.name}...`,
        action: () => this.props.onDeleteRemoteBranch(branch),
      },
    ]
    showContextualMenu(items)
  }

  private onStashContextMenu(stash: IStashRef, e: React.MouseEvent) {
    e.preventDefault()
    const items: IMenuItem[] = [
      {
        label: `Apply ${stash.ref}`,
        action: () => this.props.onStashAction(stash, 'apply'),
      },
      {
        label: `Pop ${stash.ref}`,
        action: () => this.props.onStashAction(stash, 'pop'),
      },
      { type: 'separator' },
      {
        label: `Drop ${stash.ref}`,
        action: () => this.props.onStashAction(stash, 'drop'),
      },
    ]
    showContextualMenu(items)
  }

  private onTagContextMenu(tag: ITagRef, e: React.MouseEvent) {
    e.preventDefault()
    const items: IMenuItem[] = [
      {
        label: 'Create Branch Here...',
        action: () => this.props.onCreateBranchFromSha(tag.sha),
      },
      {
        label: 'Copy Tag Name',
        action: () => writeClipboardText(tag.name),
      },
      { type: 'separator' },
      {
        label: `Delete Tag ${tag.name}...`,
        action: () => this.props.onDeleteTag(tag),
      },
    ]
    showContextualMenu(items)
  }

  private renderLocalTreeNodes(
    nodes: ReadonlyArray<BranchTreeNode<ILocalBranchRef>>,
    depth: number
  ): React.ReactNode {
    const queryActive = this.state.filter.trim().length > 0
    return nodes.map(node => {
      if (node.kind === 'folder') {
        const isCollapsed =
          !queryActive && this.state.collapsedFolders.has(node.path)
        return (
          <div key={node.path} className="gw-tree-folder">
            <div
              className="gw-ref-row gw-folder-row"
              style={{ paddingLeft: 10 + depth * 12 }}
              onClick={() => this.toggleFolder(node.path)}
            >
              <Octicon
                className="gw-tree-chevron"
                symbol={
                  isCollapsed ? octicons.chevronRight : octicons.chevronDown
                }
              />
              <Octicon
                className="gw-ref-icon"
                symbol={octicons.fileDirectory}
              />
              <span className="gw-ref-label">{node.name}</span>
            </div>
            {!isCollapsed && this.renderLocalTreeNodes(node.children, depth + 1)}
          </div>
        )
      }

      const branch = node.item
      const isSelected = this.props.activeCommitSha === branch.sha
      return (
        <div
          key={branch.fullRef}
          className={classNames('gw-ref-row', {
            'is-head': branch.isHead,
            'is-selected': isSelected,
          })}
          style={{ paddingLeft: 12 + depth * 12 }}
          title={`${branch.name}${branch.upstream ? ` -> ${branch.upstream}` : ''}`}
          onClick={() => this.props.onSelectSha(branch.sha)}
          onDoubleClick={() => {
            if (!branch.isHead) {
              this.props.onCheckoutLocalBranch(branch)
            }
          }}
          onContextMenu={e => this.onLocalBranchContextMenu(branch, e)}
        >
          <Octicon
            className="gw-ref-icon"
            symbol={branch.isHead ? octicons.check : octicons.gitBranch}
          />
          <span className="gw-ref-label">{node.label}</span>
          {(branch.ahead > 0 || branch.behind > 0) && (
            <span className="gw-ahead-behind">
              {branch.ahead > 0 && (
                <span className="gw-ahead">↑{branch.ahead}</span>
              )}
              {branch.behind > 0 && (
                <span className="gw-behind">↓{branch.behind}</span>
              )}
            </span>
          )}
        </div>
      )
    })
  }

  private renderRemoteTreeNodes(
    nodes: ReadonlyArray<BranchTreeNode<IRemoteBranchRef>>,
    depth: number
  ): React.ReactNode {
    const queryActive = this.state.filter.trim().length > 0
    return nodes.map(node => {
      if (node.kind === 'folder') {
        const isCollapsed =
          !queryActive && this.state.collapsedFolders.has(node.path)
        return (
          <div key={node.path} className="gw-tree-folder">
            <div
              className="gw-ref-row gw-folder-row"
              style={{ paddingLeft: 10 + depth * 12 }}
              onClick={() => this.toggleFolder(node.path)}
            >
              <Octicon
                className="gw-tree-chevron"
                symbol={
                  isCollapsed ? octicons.chevronRight : octicons.chevronDown
                }
              />
              <Octicon
                className="gw-ref-icon"
                symbol={octicons.fileDirectory}
              />
              <span className="gw-ref-label">{node.name}</span>
            </div>
            {!isCollapsed &&
              this.renderRemoteTreeNodes(node.children, depth + 1)}
          </div>
        )
      }

      const branch = node.item
      const isSelected = this.props.activeCommitSha === branch.sha
      return (
        <div
          key={branch.fullRef}
          className={classNames('gw-ref-row', { 'is-selected': isSelected })}
          style={{ paddingLeft: 12 + depth * 12 }}
          title={branch.name}
          onClick={() => this.props.onSelectSha(branch.sha)}
          onDoubleClick={() => this.props.onCheckoutRemoteBranch(branch)}
          onContextMenu={e => this.onRemoteBranchContextMenu(branch, e)}
        >
          <Octicon className="gw-ref-icon" symbol={octicons.gitBranch} />
          <span className="gw-ref-label">{node.label}</span>
        </div>
      )
    })
  }

  private renderRemoteGroups(
    groups: ReadonlyArray<IRemoteBranchGroup>
  ): React.ReactNode {
    const queryActive = this.state.filter.trim().length > 0
    return groups.map(group => {
      const isCollapsed =
        !queryActive && this.state.collapsedRemotes.has(group.remoteName)
      const tree = buildBranchTree(
        group.branches,
        b => b.shortName,
        `remote:${group.remoteName}`
      )
      return (
        <div key={group.remoteName} className="gw-remote-group">
          <div
            className="gw-ref-row gw-remote-header"
            onClick={() => this.toggleRemote(group.remoteName)}
          >
            <Octicon
              className="gw-tree-chevron"
              symbol={
                isCollapsed ? octicons.chevronRight : octicons.chevronDown
              }
            />
            <Octicon className="gw-ref-icon" symbol={octicons.cloud} />
            <span className="gw-ref-label">{group.remoteName}</span>
            <span className="gw-section-count">{group.branches.length}</span>
          </div>
          {!isCollapsed && this.renderRemoteTreeNodes(tree, 1)}
        </div>
      )
    })
  }

  public render(): JSX.Element {
    const { refTree, width, hasWipChanges } = this.props
    const query = this.state.filter.trim().toLowerCase()

    const localBranches = (refTree?.localBranches ?? []).filter(
      b => query.length === 0 || b.name.toLowerCase().includes(query)
    )
    const remoteGroups = (refTree?.remoteGroups ?? [])
      .map(g => ({
        ...g,
        branches: g.branches.filter(
          b => query.length === 0 || b.name.toLowerCase().includes(query)
        ),
      }))
      .filter(g => g.branches.length > 0)
    const remoteCount = remoteGroups.reduce(
      (sum, g) => sum + g.branches.length,
      0
    )
    const stashes = (refTree?.stashes ?? []).filter(
      s =>
        query.length === 0 ||
        s.message.toLowerCase().includes(query) ||
        s.ref.toLowerCase().includes(query)
    )
    const tags = (refTree?.tags ?? []).filter(
      t => query.length === 0 || t.name.toLowerCase().includes(query)
    )
    const submodules: ReadonlyArray<ISubmoduleRef> = (
      refTree?.submodules ?? []
    ).filter(s => query.length === 0 || s.path.toLowerCase().includes(query))

    const isOpen = (key: SectionKey) =>
      query.length > 0 || !this.state.collapsedSections[key]

    const localTree = buildBranchTree(localBranches, b => b.name, 'local')

    return (
      <div className="gw-left-panel" style={{ width }}>
        <div className="gw-panel-filter">
          <Octicon className="gw-filter-icon" symbol={octicons.search} />
          <input
            type="text"
            className="gw-filter-input"
            placeholder="Filter refs..."
            value={this.state.filter}
            onChange={e => this.setState({ filter: e.target.value })}
          />
          {this.state.filter.length > 0 && (
            <button
              type="button"
              className="gw-filter-clear"
              onClick={() => this.setState({ filter: '' })}
              title="Clear filter"
            >
              <Octicon symbol={octicons.x} />
            </button>
          )}
        </div>

        <div className="gw-refs-scroll">
          <div className="gw-ref-section">
            <div
              className="gw-section-header"
              onClick={() => this.toggleSection('local')}
            >
              <Octicon
                className="gw-section-chevron"
                symbol={
                  isOpen('local') ? octicons.chevronDown : octicons.chevronRight
                }
              />
              <Octicon
                className="gw-section-icon"
                symbol={octicons.deviceDesktop}
              />
              <span className="gw-section-title">LOCAL</span>
              <span className="gw-section-count">{localBranches.length}</span>
            </div>
            {isOpen('local') && (
              <div className="gw-section-body">
                {this.renderLocalTreeNodes(localTree, 0)}
              </div>
            )}
          </div>

          <div className="gw-ref-section">
            <div
              className="gw-section-header"
              onClick={() => this.toggleSection('remote')}
            >
              <Octicon
                className="gw-section-chevron"
                symbol={
                  isOpen('remote')
                    ? octicons.chevronDown
                    : octicons.chevronRight
                }
              />
              <Octicon className="gw-section-icon" symbol={octicons.cloud} />
              <span className="gw-section-title">REMOTE</span>
              <span className="gw-section-count">{remoteCount}</span>
            </div>
            {isOpen('remote') && (
              <div className="gw-section-body">
                {remoteGroups.length === 0 ? (
                  <div className="gw-section-empty">No remote branches</div>
                ) : (
                  this.renderRemoteGroups(remoteGroups)
                )}
              </div>
            )}
          </div>

          <div className="gw-ref-section">
            <div
              className="gw-section-header"
              onClick={() => this.toggleSection('stashes')}
            >
              <Octicon
                className="gw-section-chevron"
                symbol={
                  isOpen('stashes')
                    ? octicons.chevronDown
                    : octicons.chevronRight
                }
              />
              <Octicon className="gw-section-icon" symbol={octicons.archive} />
              <span className="gw-section-title">STASHES</span>
              <span className="gw-section-count">{stashes.length}</span>
              {hasWipChanges && (
                <button
                  type="button"
                  className="gw-section-action"
                  title="Stash uncommitted changes"
                  onClick={e => {
                    e.stopPropagation()
                    this.props.onCreateStash()
                  }}
                >
                  <Octicon symbol={octicons.plus} />
                </button>
              )}
            </div>
            {isOpen('stashes') && (
              <div className="gw-section-body">
                {stashes.length === 0 ? (
                  <div className="gw-section-empty">No stashes</div>
                ) : (
                  stashes.map(stash => (
                    <div
                      key={stash.ref}
                      className={classNames('gw-ref-row', {
                        'is-selected': this.props.activeStashRef === stash.ref,
                      })}
                      title={`${stash.ref}: ${stash.message} (${stash.relativeTime})`}
                      onClick={() => this.props.onSelectStash(stash)}
                      onContextMenu={e => this.onStashContextMenu(stash, e)}
                    >
                      <Octicon
                        className="gw-ref-icon"
                        symbol={octicons.archive}
                      />
                      <span className="gw-ref-label">{stash.message}</span>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>

          <div className="gw-ref-section">
            <div
              className="gw-section-header"
              onClick={() => this.toggleSection('tags')}
            >
              <Octicon
                className="gw-section-chevron"
                symbol={
                  isOpen('tags') ? octicons.chevronDown : octicons.chevronRight
                }
              />
              <Octicon className="gw-section-icon" symbol={octicons.tag} />
              <span className="gw-section-title">TAGS</span>
              <span className="gw-section-count">{tags.length}</span>
            </div>
            {isOpen('tags') && (
              <div className="gw-section-body">
                {tags.length === 0 ? (
                  <div className="gw-section-empty">No tags</div>
                ) : (
                  tags.map(tag => (
                    <div
                      key={tag.fullRef}
                      className={classNames('gw-ref-row', {
                        'is-selected': this.props.activeCommitSha === tag.sha,
                      })}
                      title={tag.name}
                      onClick={() => this.props.onSelectSha(tag.sha)}
                      onContextMenu={e => this.onTagContextMenu(tag, e)}
                    >
                      <Octicon className="gw-ref-icon" symbol={octicons.tag} />
                      <span className="gw-ref-label">{tag.name}</span>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>

          {(refTree?.submodules.length ?? 0) > 0 && (
            <div className="gw-ref-section">
              <div
                className="gw-section-header"
                onClick={() => this.toggleSection('submodules')}
              >
                <Octicon
                  className="gw-section-chevron"
                  symbol={
                    isOpen('submodules')
                      ? octicons.chevronDown
                      : octicons.chevronRight
                  }
                />
                <Octicon
                  className="gw-section-icon"
                  symbol={octicons.fileSubmodule}
                />
                <span className="gw-section-title">SUBMODULES</span>
                <span className="gw-section-count">{submodules.length}</span>
              </div>
              {isOpen('submodules') && (
                <div className="gw-section-body">
                  {submodules.map(sub => (
                    <div
                      key={sub.path}
                      className="gw-ref-row"
                      title={sub.path}
                      onClick={() => this.props.onOpenSubmodule(sub.path)}
                    >
                      <Octicon
                        className="gw-ref-icon"
                        symbol={octicons.fileSubmodule}
                      />
                      <span className="gw-ref-label">{sub.path}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <div
          className="gw-resize-handle gw-resize-handle-right"
          onMouseDown={this.onResizeStart}
        />
      </div>
    )
  }
}
