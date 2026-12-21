> [!NOTE]
> **AI-Built Personal Fork Disclaimer:** All modifications and added features in this fork (on top of upstream `desktop/desktop`) were designed, written, and maintained **entirely by AI**. It is built and tested **only on macOS (Apple Silicon)** and is not guaranteed to build or work on Windows or Linux. Review the diff and build at your own discretion.

## Fork Features

Everything below is implemented on branch `custom` in isolated modules with minimal hooks into upstream GitHub Desktop so rebasing upstream updates stays clean:

- **Toggleable Bottom Drawer (`Ctrl+` `` ` `` / View → Toggle Terminal)** with 4 tabs:
  - **Git Commands** — live log of every `git` command GitHub Desktop executes (timestamp, repo badge, exit code, duration, expandable stdout/stderr, `Hide background` / `Mutations only` / text filters, one-click Copy).
  - **Terminal** — per-repo persistent interactive shell (`node-pty` + `@xterm/xterm` + `@xterm/addon-fit`) that preserves each repository's cwd, scrollback, and running processes when switching repos, and auto-refreshes repository state after commands run.
  - **Stashes** — multi-stash manager (`git stash list`) supporting named stashes with optional `--include-untracked`, color-coded diff/stat preview, **Apply**, **Pop**, and two-step confirmed **Drop**.
  - **Reflog** — live `git reflog` browser with text filter, expandable commit details (`git show --stat --format=fuller`), Copy SHA, and two-step confirmed **Reset --soft** and **Checkout**.
- **History Commit Search** — search commits directly in the History sidebar using combinable filters: `author:` / `from:` / `by:` / `user:` / `@name`, `path:` / `file:` / `in:`, `code:` (pickaxe `-S`), `since:` / `until:`, SHA lookup, and plain-text message search.
- **Show File History** — right-click any file in **Changes** or **History** → **Show File History** to jump straight to all commits touching that file.
- **File Blame / Annotate Viewer** — right-click any file in **Changes** or **History** → **Blame / Annotate File** for grouped line-by-line blame with search/filter and clickable SHAs that jump to the commit in History.
- **Quick Actions Palette (Double-tap `⇧`)** — double-tap `Shift` anywhere to fuzzy-search and run Git actions (prefix with `>` to filter strictly to actions), switch repositories, checkout branches, copy current branch name, or jump to any bottom drawer tab.
- **Copy / Save / Apply `.patch`** — right-click any commit in **History** → **Copy Patch** / **Save as .patch…**, plus working-tree diff patch export and **Apply .patch file…** in Quick Actions.
- **Copy Commit Name** — right-click any commit in **History** → **Copy Commit Name** (alongside **Copy SHA**) to copy the commit summary line.
- **Reset to This Commit (Soft / Hard)** — right-click any commit in **History** (including pushed or searched commits) → **Reset to This Commit…** to choose between **Soft (`--soft`)** and **Hard (`--hard`)** reset with uncommitted-changes and force-push warnings.
- **Cherry-pick Commit by SHA** — open via **Branch → Cherry-pick Commit by SHA…** or `⇧⇧` Quick Actions to enter any commit SHA/ref, preview its commit message, author, changed files, and diff (with merge-commit and already-in-branch indicators), and cherry-pick it into the current branch using GitHub Desktop's native conflict & undo flow.
- **Stale / `[gone]` Branch Cleanup** — open via `⇧⇧` → **Clean up stale / [gone] branches…** to bulk-delete local branches whose upstream is `[gone]` or already merged into `HEAD` (protects current branch and `main`/`master`/`develop`/`development`).
- **Commit Graph Rails** — colored SVG branch/merge rails rendered alongside commits in the **History** list.
- **Optional 3-Column Graph Workspace Layout** — opt-in layout toggle under **Settings → Appearance** (and `⇧⇧` Quick Actions; classic layout remains default) featuring a resizable left refs tree (`LOCAL`, `REMOTE`, `STASHES`, `TAGS`, `SUBMODULES`), a full-width all-branches SVG commit graph with inline ref pills, top `// WIP` node, and diff overlay (`Esc` returns to graph), and a right inspector with split **Unstaged / Staged** file lists, commit/amend panel, and commit/stash details.
- **Floating & Right-Dockable History File List** — toggle the **History** changed-files panel between fixed mode and floating mode (a narrow 40px icon-only rail that expands on hover as a resizable overlay over the diff and collapses back after a configurable debounce, or immediately on outside click), and optionally dock it on the right side of the diff (defaults to left) via the header buttons, **Settings → Advanced**, or `⇧⇧` Quick Actions.
- **Floating Left Sidebar** — toggle the entire left bar (`Current Repository` toolbar cell + **Changes** / **History** sidebar, via the tab-bar pin button or `⇧⇧` Quick Actions) between fixed mode and floating mode (a narrow 48px rail showing the repo icon, colored commit graph rails, or changed-file status icons that expands smoothly on hover as a unified resizable overlay). Both hover expand delay and collapse debounce are configurable under **Settings → Advanced**.
- **Use Git Staging Area for Changes Checkboxes** — opt-in setting under **Settings → Advanced** (and toggleable via `⇧⇧` Quick Actions) that syncs Changes file and diff-line checkboxes directly with the Git index (`git add` / `git reset`) and commits staged changes as-is; defaults to off (stock visual-only selection).
- **Branch & Switch Defaults** — **Create a Branch** defaults to basing on the current branch instead of the default branch, and the **Switch Branch** uncommitted-changes prompt defaults to bringing changes to the target branch instead of stashing on the current branch.
- **Base Branch Status & Conflict Indicator** — records each branch's base branch on creation (with reflog/PR/graph fallback and right-click **Base Branch** override, including **None** for standalone branches), always displays `· from origin/<base>` with an up-to-date (`✓`), behind (`↓N`), or potential conflict (`↓N ⚠ K` via `git merge-tree --write-tree`) pill inside **Current Branch**, and lists conflicting files on hover.
- **Skip Trash on Discard** — opt-in setting under **Settings → Advanced** (and toggleable via `⇧⇧` Quick Actions) to reset modified files and delete untracked files directly without moving them to the Trash.
- **Copilot & GitHub.com Upsell Stripping** — disables Copilot commit features/menus/Settings tab and hides the "Publish your repository to GitHub" prompt on local repos.
- **Upstream Auto-Updater Disabled** — disables Electron's `autoUpdater` / Squirrel update checks and installs so upstream GitHub Desktop releases never overwrite the custom fork.
- **Telemetry & Error Reporting Disabled** — cuts usage stats submissions (`cafe.github.com`), opt-in/opt-out pings, UI activity tracking, crash/error reports to GitHub Central, and the Settings/Welcome usage-stats prompts.

### Building This Fork Yourself (macOS)

Requires **Node.js >= 22.12** and **npm >= 11.17**.

```bash
git clone -b custom https://github.com/Gallardo994/desktop.git desktop
cd desktop
npm install
npm run build:prod

# Ensure node-pty's macOS spawn-helper is executable:
chmod +x "dist/GitHub Desktop-darwin-arm64/GitHub Desktop.app/Contents/Resources/app/node_modules/node-pty/prebuilds/darwin-arm64/spawn-helper"

# Launch (reads your existing ~/Library/Application Support/GitHub Desktop settings):
open "dist/GitHub Desktop-darwin-arm64/GitHub Desktop.app"
```

---

# [GitHub Desktop](https://desktop.github.com)

[GitHub Desktop](https://desktop.github.com/) is an open-source [Electron](https://www.electronjs.org/)-based
GitHub app. It is written in [TypeScript](https://www.typescriptlang.org) and
uses [React](https://reactjs.org/).

<picture>
  <source
    srcset="https://user-images.githubusercontent.com/634063/202742848-63fa1488-6254-49b5-af7c-96a6b50ea8af.png"
    media="(prefers-color-scheme: dark)"
  />
  <img
    width="1072"
    src="https://user-images.githubusercontent.com/634063/202742985-bb3b3b94-8aca-404a-8d8a-fd6a6f030672.png"
    alt="A screenshot of the GitHub Desktop application showing changes being viewed and committed with two attributed co-authors"
  />
</picture>

## Where can I get it?

Download the official installer for your operating system:

 - [macOS](https://central.github.com/deployments/desktop/desktop/latest/darwin)
 - [macOS (Apple silicon)](https://central.github.com/deployments/desktop/desktop/latest/darwin-arm64)
 - [Windows](https://central.github.com/deployments/desktop/desktop/latest/win32)
 - [Windows machine-wide install](https://central.github.com/deployments/desktop/desktop/latest/win32?format=msi)

Linux is not officially supported; however, you can find installers created for Linux from a fork of GitHub Desktop in the [Community Releases](https://github.com/desktop/desktop#community-releases) section.

### Beta Channel

Want to test out new features and get fixes before everyone else? Install the
beta channel to get access to early builds of Desktop:

 - [macOS](https://central.github.com/deployments/desktop/desktop/latest/darwin?env=beta)
 - [macOS (Apple silicon)](https://central.github.com/deployments/desktop/desktop/latest/darwin-arm64?env=beta)
 - [Windows](https://central.github.com/deployments/desktop/desktop/latest/win32?env=beta)
 - [Windows (ARM64)](https://central.github.com/deployments/desktop/desktop/latest/win32-arm64?env=beta)

The release notes for the latest beta versions are available [here](https://desktop.github.com/release-notes/?env=beta).

### Past Releases
You can find past releases at https://desktop.githubusercontent.com. After installation of a past version, the auto update functionality will attempt to download the latest version. 

### Community Releases

There are several community-supported package managers that can be used to
install GitHub Desktop:
- Windows users can install using [winget](https://docs.microsoft.com/windows/package-manager/winget/) or [Chocolatey](https://chocolatey.org/):

  ```shell
  winget install github-desktop
  ```

  ```shell
  choco install github-desktop
  ```
- macOS users can install using the [Homebrew](https://brew.sh/) package manager:

  ```shell
  brew install --cask github
  ```

Installers for various Linux distributions can be found on the
[`shiftkey/desktop`](https://github.com/shiftkey/desktop) fork.

## Is GitHub Desktop right for me? What are the primary areas of focus?

[This document](https://github.com/desktop/desktop/blob/development/docs/process/what-is-desktop.md) describes the focus of GitHub Desktop and who the product is most useful for.

## I have a problem with GitHub Desktop

Note: The [GitHub Desktop Code of Conduct](https://github.com/desktop/desktop/blob/development/CODE_OF_CONDUCT.md) applies in all interactions relating to the GitHub Desktop project.

First, please search the [open issues](https://github.com/desktop/desktop/issues?q=is%3Aopen)
and [closed issues](https://github.com/desktop/desktop/issues?q=is%3Aclosed)
to see if your issue hasn't already been reported (it may also be fixed).

There is also a list of [known issues](https://github.com/desktop/desktop/blob/development/docs/known-issues.md)
that are being tracked against Desktop, and some of these issues have workarounds.

If you can't find an issue that matches what you're seeing, open a [new issue](https://github.com/desktop/desktop/issues/new/choose),
choose the right template and provide us with enough information to investigate
further.

## The issue I reported isn't fixed yet. What can I do?

If nobody has responded to your issue in a few days, you're welcome to respond to it with a friendly ping in the issue. Please do not respond more than a second time if nobody has responded. The GitHub Desktop maintainers are constrained in time and resources, and diagnosing individual configurations can be difficult and time consuming. While we'll try to at least get you pointed in the right direction, we can't guarantee we'll be able to dig too deeply into any one person's issue.

## How can I contribute to GitHub Desktop?

The [CONTRIBUTING.md](./.github/CONTRIBUTING.md) document will help you get setup and
familiar with the source. The [documentation](docs/) folder also contains more
resources relevant to the project.

If you're looking for something to work on, check out the [help wanted](https://github.com/desktop/desktop/issues?q=is%3Aissue+is%3Aopen+label%3A%22help%20wanted%22) label.

## Building Desktop

To setup your development environment for building Desktop, check out: [`setup.md`](./docs/contributing/setup.md).

## More Resources

See [desktop.github.com](https://desktop.github.com) for more product-oriented
information about GitHub Desktop.

See our [getting started documentation](https://docs.github.com/en/desktop/overview/getting-started-with-github-desktop) for more information on how to set up, authenticate, and configure GitHub Desktop.

## License

**[MIT](LICENSE)**

The MIT license grant is not for GitHub's trademarks, which include the logo
designs. GitHub reserves all trademark and copyright rights in and to all
GitHub trademarks. GitHub's logos include, for instance, the stylized
Invertocat designs that include "logo" in the file title in the following
folder: [logos](app/static/logos).

GitHub® and its stylized versions and the Invertocat mark are GitHub's
Trademarks or registered Trademarks. When using GitHub's logos, be sure to
follow the GitHub [logo guidelines](https://github.com/logos).
