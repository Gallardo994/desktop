import * as Fs from 'fs/promises'
import { git } from './core'
import {
  showOpenDialog,
  showSaveDialog,
  writeClipboardText,
} from '../../ui/main-process-proxy'

function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'commit'
  )
}

export async function getCommitPatch(
  repositoryPath: string,
  sha: string
): Promise<string> {
  const result = await git(
    ['format-patch', '-1', '--stdout', sha],
    repositoryPath,
    'formatCommitPatch'
  )
  return result.stdout
}

export async function copyCommitPatch(
  repositoryPath: string,
  sha: string
): Promise<void> {
  const patch = await getCommitPatch(repositoryPath, sha)
  await writeClipboardText(patch)
}

export async function saveCommitPatch(
  repositoryPath: string,
  sha: string,
  summary: string
): Promise<boolean> {
  const defaultPath = `${sha.slice(0, 7)}-${slugify(summary)}.patch`
  const target = await showSaveDialog({
    title: 'Save Commit as Patch',
    defaultPath,
    filters: [{ name: 'Patch Files', extensions: ['patch', 'diff'] }],
  })
  if (!target) {
    return false
  }
  const patch = await getCommitPatch(repositoryPath, sha)
  await Fs.writeFile(target, patch, 'utf8')
  return true
}

export async function getWorkingTreePatch(
  repositoryPath: string
): Promise<string> {
  const result = await git(['diff', 'HEAD'], repositoryPath, 'diffHeadPatch', {
    successExitCodes: new Set([0, 128]),
  })
  if (result.exitCode === 0) {
    return result.stdout
  }
  const fallback = await git(['diff'], repositoryPath, 'diffWorkingTreePatch')
  return fallback.stdout
}

export async function copyWorkingTreePatch(
  repositoryPath: string
): Promise<void> {
  const patch = await getWorkingTreePatch(repositoryPath)
  await writeClipboardText(patch)
}

export async function saveWorkingTreePatch(
  repositoryPath: string,
  repoName: string
): Promise<boolean> {
  const target = await showSaveDialog({
    title: 'Save Working Tree Diff as Patch',
    defaultPath: `${slugify(repoName)}.patch`,
    filters: [{ name: 'Patch Files', extensions: ['patch', 'diff'] }],
  })
  if (!target) {
    return false
  }
  const patch = await getWorkingTreePatch(repositoryPath)
  await Fs.writeFile(target, patch, 'utf8')
  return true
}

export async function applyPatchFromFile(
  repositoryPath: string
): Promise<boolean> {
  const filePath = await showOpenDialog({
    title: 'Apply Patch File',
    properties: ['openFile'],
    filters: [
      { name: 'Patch Files', extensions: ['patch', 'diff'] },
      { name: 'All Files', extensions: ['*'] },
    ],
  })
  if (!filePath) {
    return false
  }
  await git(['apply', '--3way', filePath], repositoryPath, 'applyPatch')
  return true
}
