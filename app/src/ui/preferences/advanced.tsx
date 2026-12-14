import * as React from 'react'
import { DialogContent } from '../dialog'
import { Checkbox, CheckboxValue } from '../lib/checkbox'
import { LinkButton } from '../lib/link-button'
import { SamplesURL } from '../../lib/stats'
import { isWindowsOpenSSHAvailable } from '../../lib/ssh/ssh'
import {
  DEFAULT_FLOATING_COLLAPSE_DELAY_MS,
  DEFAULT_FLOATING_EXPAND_DELAY_MS,
  getFloatingCollapseDelayMs,
  getFloatingExpandDelayMs,
  getHistoryFilesPosition,
  getSkipTrashOnDiscard,
  getUseGitStagingArea,
  HistoryFilesPosition,
  MAX_FLOATING_DELAY_MS,
  setFloatingCollapseDelayMs,
  setFloatingExpandDelayMs,
  setHistoryFilesPosition,
  setSkipTrashOnDiscard,
  setUseGitStagingArea,
} from '../../lib/fork-actions'

interface IAdvancedPreferencesProps {
  readonly useWindowsOpenSSH: boolean
  readonly optOutOfUsageTracking: boolean
  readonly useExternalCredentialHelper: boolean
  readonly repositoryIndicatorsEnabled: boolean
  readonly onUseWindowsOpenSSHChanged: (checked: boolean) => void
  readonly onOptOutofReportingChanged: (checked: boolean) => void
  readonly onUseExternalCredentialHelperChanged: (checked: boolean) => void
  readonly onRepositoryIndicatorsEnabledChanged: (enabled: boolean) => void
}

interface IAdvancedPreferencesState {
  readonly optOutOfUsageTracking: boolean
  readonly canUseWindowsSSH: boolean
  readonly useExternalCredentialHelper: boolean
  readonly skipTrashOnDiscard: boolean
  readonly useGitStagingArea: boolean
  readonly historyFilesPosition: HistoryFilesPosition
  readonly floatingExpandDelayMs: number
  readonly floatingCollapseDelayMs: number
}

export class Advanced extends React.Component<
  IAdvancedPreferencesProps,
  IAdvancedPreferencesState
> {
  public constructor(props: IAdvancedPreferencesProps) {
    super(props)

    this.state = {
      optOutOfUsageTracking: this.props.optOutOfUsageTracking,
      canUseWindowsSSH: false,
      useExternalCredentialHelper: this.props.useExternalCredentialHelper,
      skipTrashOnDiscard: getSkipTrashOnDiscard(),
      useGitStagingArea: getUseGitStagingArea(),
      historyFilesPosition: getHistoryFilesPosition(),
      floatingExpandDelayMs: getFloatingExpandDelayMs(),
      floatingCollapseDelayMs: getFloatingCollapseDelayMs(),
    }
  }

  public componentDidMount() {
    this.checkSSHAvailability()
  }

  private async checkSSHAvailability() {
    this.setState({ canUseWindowsSSH: await isWindowsOpenSSHAvailable() })
  }

  private onReportingOptOutChanged = (
    event: React.FormEvent<HTMLInputElement>
  ) => {
    const value = !event.currentTarget.checked

    this.setState({ optOutOfUsageTracking: value })
    this.props.onOptOutofReportingChanged(value)
  }

  private onUseExternalCredentialHelperChanged = (
    event: React.FormEvent<HTMLInputElement>
  ) => {
    const value = event.currentTarget.checked

    this.setState({ useExternalCredentialHelper: value })
    this.props.onUseExternalCredentialHelperChanged(value)
  }

  private onRepositoryIndicatorsEnabledChanged = (
    event: React.FormEvent<HTMLInputElement>
  ) => {
    this.props.onRepositoryIndicatorsEnabledChanged(event.currentTarget.checked)
  }

  private onUseWindowsOpenSSHChanged = (
    event: React.FormEvent<HTMLInputElement>
  ) => {
    this.props.onUseWindowsOpenSSHChanged(event.currentTarget.checked)
  }

  private onSkipTrashOnDiscardChanged = (
    event: React.FormEvent<HTMLInputElement>
  ) => {
    const value = event.currentTarget.checked
    setSkipTrashOnDiscard(value)
    this.setState({ skipTrashOnDiscard: value })
  }

  private onUseGitStagingAreaChanged = (
    event: React.FormEvent<HTMLInputElement>
  ) => {
    const value = event.currentTarget.checked
    setUseGitStagingArea(value)
    this.setState({ useGitStagingArea: value })
  }

  private onHistoryFilesPositionChanged = (
    event: React.FormEvent<HTMLInputElement>
  ) => {
    const position: HistoryFilesPosition = event.currentTarget.checked
      ? 'right'
      : 'left'
    setHistoryFilesPosition(position)
    this.setState({ historyFilesPosition: position })
  }

  private onFloatingExpandDelayChanged = (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const parsed = Number(event.currentTarget.value)
    if (!Number.isFinite(parsed)) {
      return
    }
    const clamped = Math.max(0, Math.min(MAX_FLOATING_DELAY_MS, Math.round(parsed)))
    setFloatingExpandDelayMs(clamped)
    this.setState({ floatingExpandDelayMs: clamped })
  }

  private onFloatingCollapseDelayChanged = (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const parsed = Number(event.currentTarget.value)
    if (!Number.isFinite(parsed)) {
      return
    }
    const clamped = Math.max(0, Math.min(MAX_FLOATING_DELAY_MS, Math.round(parsed)))
    setFloatingCollapseDelayMs(clamped)
    this.setState({ floatingCollapseDelayMs: clamped })
  }

  private onResetFloatingDelays = () => {
    setFloatingExpandDelayMs(DEFAULT_FLOATING_EXPAND_DELAY_MS)
    setFloatingCollapseDelayMs(DEFAULT_FLOATING_COLLAPSE_DELAY_MS)
    this.setState({
      floatingExpandDelayMs: DEFAULT_FLOATING_EXPAND_DELAY_MS,
      floatingCollapseDelayMs: DEFAULT_FLOATING_COLLAPSE_DELAY_MS,
    })
  }

  private reportDesktopUsageLabel() {
    return (
      <span>
        Help GitHub Desktop improve by submitting{' '}
        <LinkButton uri={SamplesURL}>usage stats</LinkButton>
      </span>
    )
  }

  public render() {
    return (
      <DialogContent>
        <div className="advanced-section">
          <h2>Background updates</h2>
          <Checkbox
            label="Show status icons in the repository list"
            value={
              this.props.repositoryIndicatorsEnabled
                ? CheckboxValue.On
                : CheckboxValue.Off
            }
            onChange={this.onRepositoryIndicatorsEnabledChanged}
            ariaDescribedBy="periodic-fetch-description"
          />
          <div id="periodic-fetch-description" className="settings-description">
            <p>
              These icons indicate which repositories have local or remote
              changes, and require the periodic fetching of repositories that
              are not currently selected.
            </p>
            <p>
              Turning this off will not stop the periodic fetching of your
              currently selected repository, but may improve overall app
              performance for users with many repositories.
            </p>
          </div>
        </div>
        <div className="advanced-section">
          <h2>Usage</h2>
          <Checkbox
            label={this.reportDesktopUsageLabel()}
            value={
              this.state.optOutOfUsageTracking
                ? CheckboxValue.Off
                : CheckboxValue.On
            }
            onChange={this.onReportingOptOutChanged}
          />
        </div>
        <h2>Network and credentials</h2>
        {this.renderSSHSettings()}
        <div className="advanced-section">
          <Checkbox
            label={'Use Git Credential Manager'}
            value={
              this.state.useExternalCredentialHelper
                ? CheckboxValue.On
                : CheckboxValue.Off
            }
            onChange={this.onUseExternalCredentialHelperChanged}
            ariaDescribedBy="use-external-credential-helper-description"
          />
          <div
            id="use-external-credential-helper-description"
            className="settings-description"
          >
            <p>
              Use{' '}
              <LinkButton uri="https://gh.io/gcm">
                Git Credential Manager{' '}
              </LinkButton>{' '}
              for private repositories outside of GitHub.com. This feature is
              experimental and subject to change.
            </p>
          </div>
        </div>
        <div className="advanced-section">
          <h2>Changes staging</h2>
          <Checkbox
            label="Use Git staging area for Changes checkboxes"
            value={
              this.state.useGitStagingArea
                ? CheckboxValue.On
                : CheckboxValue.Off
            }
            onChange={this.onUseGitStagingAreaChanged}
            ariaDescribedBy="use-git-staging-area-description"
          />
          <div
            id="use-git-staging-area-description"
            className="settings-description"
          >
            <p>
              Ticking or unticking files and diff lines in the Changes tab
              stages or unstages them directly in the Git index instead of
              tracking selection only in memory.
            </p>
          </div>
        </div>
        <div className="advanced-section">
          <h2>History panel</h2>
          <Checkbox
            label="Show changed files list on the right side"
            value={
              this.state.historyFilesPosition === 'right'
                ? CheckboxValue.On
                : CheckboxValue.Off
            }
            onChange={this.onHistoryFilesPositionChanged}
            ariaDescribedBy="history-files-position-description"
          />
          <div
            id="history-files-position-description"
            className="settings-description"
          >
            <p>
              Places the History changed files sidebar on the right edge of the
              diff view instead of the left. Works in both fixed and floating
              modes and can also be toggled from the file list header.
            </p>
          </div>
        </div>
        <div className="advanced-section">
          <h2>Floating panes</h2>
          <div className="floating-delay-settings">
            <label className="floating-delay-row">
              <span className="floating-delay-label">Hover expand delay</span>
              <input
                type="range"
                className="floating-delay-slider"
                min={0}
                max={500}
                step={10}
                value={Math.min(500, this.state.floatingExpandDelayMs)}
                onChange={this.onFloatingExpandDelayChanged}
              />
              <span className="floating-delay-input-wrap">
                <input
                  type="number"
                  className="floating-delay-number"
                  min={0}
                  max={MAX_FLOATING_DELAY_MS}
                  step={10}
                  value={this.state.floatingExpandDelayMs}
                  onChange={this.onFloatingExpandDelayChanged}
                />
                <span className="floating-delay-unit">ms</span>
              </span>
            </label>
            <label className="floating-delay-row">
              <span className="floating-delay-label">
                Hover collapse debounce
              </span>
              <input
                type="range"
                className="floating-delay-slider"
                min={0}
                max={1500}
                step={10}
                value={Math.min(1500, this.state.floatingCollapseDelayMs)}
                onChange={this.onFloatingCollapseDelayChanged}
              />
              <span className="floating-delay-input-wrap">
                <input
                  type="number"
                  className="floating-delay-number"
                  min={0}
                  max={MAX_FLOATING_DELAY_MS}
                  step={10}
                  value={this.state.floatingCollapseDelayMs}
                  onChange={this.onFloatingCollapseDelayChanged}
                />
                <span className="floating-delay-unit">ms</span>
              </span>
            </label>
          </div>
          <div className="settings-description floating-delay-description">
            <p>
              Controls how long floating panes wait before expanding on hover
              and collapsing after the pointer leaves. Clicking outside always
              collapses immediately.
              {(this.state.floatingExpandDelayMs !==
                DEFAULT_FLOATING_EXPAND_DELAY_MS ||
                this.state.floatingCollapseDelayMs !==
                  DEFAULT_FLOATING_COLLAPSE_DELAY_MS) && (
                <>
                  {' '}
                  <LinkButton onClick={this.onResetFloatingDelays}>
                    Reset to defaults
                  </LinkButton>
                </>
              )}
            </p>
          </div>
        </div>
        <div className="advanced-section">
          <h2>Discarding changes</h2>
          <Checkbox
            label="Skip Trash when discarding file changes"
            value={
              this.state.skipTrashOnDiscard
                ? CheckboxValue.On
                : CheckboxValue.Off
            }
            onChange={this.onSkipTrashOnDiscardChanged}
            ariaDescribedBy="skip-trash-on-discard-description"
          />
          <div
            id="skip-trash-on-discard-description"
            className="settings-description"
          >
            <p>
              Reset modified files and delete untracked files directly without
              moving them to the Trash. Faster on large repositories, but
              discarded changes cannot be restored from the Trash.
            </p>
          </div>
        </div>
      </DialogContent>
    )
  }

  private renderSSHSettings() {
    if (!this.state.canUseWindowsSSH) {
      return null
    }

    return (
      <div className="advanced-section">
        <Checkbox
          label="Use system OpenSSH (recommended)"
          value={
            this.props.useWindowsOpenSSH ? CheckboxValue.On : CheckboxValue.Off
          }
          onChange={this.onUseWindowsOpenSSHChanged}
        />
      </div>
    )
  }
}
