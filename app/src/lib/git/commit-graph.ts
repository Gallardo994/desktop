import { Commit } from '../../models/commit'

export interface IGraphEdge {
  readonly fromCol: number
  readonly toCol: number
  readonly color: number
}

export interface ICommitGraphRow {
  readonly nodeCol: number
  readonly nodeColor: number
  readonly isMerge: boolean
  readonly maxCols: number
  readonly incoming: ReadonlyArray<IGraphEdge>
  readonly outgoing: ReadonlyArray<IGraphEdge>
}

interface ILane {
  readonly sha: string
  readonly color: number
}

const MAX_LANES = 7

export function computeCommitGraph(
  commitSHAs: ReadonlyArray<string>,
  commitLookup: Map<string, Commit>
): ReadonlyArray<ICommitGraphRow> {
  const lanes: Array<ILane | null> = []
  let nextColor = 0
  const rows: ICommitGraphRow[] = []

  const allocateLane = (sha: string, color: number): number => {
    const emptyIdx = lanes.findIndex(l => l === null)
    if (emptyIdx !== -1) {
      lanes[emptyIdx] = { sha, color }
      return emptyIdx
    }
    if (lanes.length < MAX_LANES) {
      lanes.push({ sha, color })
      return lanes.length - 1
    }
    lanes[MAX_LANES - 1] = { sha, color }
    return MAX_LANES - 1
  }

  for (const sha of commitSHAs) {
    const commit = commitLookup.get(sha)
    const parents = commit ? commit.parentSHAs : []

    const matchingCols: number[] = []
    for (let c = 0; c < lanes.length; c++) {
      if (lanes[c]?.sha === sha) {
        matchingCols.push(c)
      }
    }

    let nodeCol: number
    let nodeColor: number
    const incoming: IGraphEdge[] = []

    if (matchingCols.length > 0) {
      nodeCol = matchingCols[0]
      nodeColor = lanes[nodeCol]!.color
      for (let c = 0; c < lanes.length; c++) {
        const lane = lanes[c]
        if (!lane) {
          continue
        }
        if (lane.sha === sha) {
          incoming.push({ fromCol: c, toCol: nodeCol, color: lane.color })
          if (c !== nodeCol) {
            lanes[c] = null
          }
        } else {
          incoming.push({ fromCol: c, toCol: c, color: lane.color })
        }
      }
    } else {
      nodeColor = nextColor++
      nodeCol = allocateLane(sha, nodeColor)
      for (let c = 0; c < lanes.length; c++) {
        const lane = lanes[c]
        if (lane && c !== nodeCol) {
          incoming.push({ fromCol: c, toCol: c, color: lane.color })
        }
      }
    }

    const outgoing: IGraphEdge[] = []
    lanes[nodeCol] = null

    for (let c = 0; c < lanes.length; c++) {
      const lane = lanes[c]
      if (lane) {
        outgoing.push({ fromCol: c, toCol: c, color: lane.color })
      }
    }

    if (parents.length > 0) {
      const firstParent = parents[0]
      const existingFirstCol = lanes.findIndex(l => l?.sha === firstParent)
      if (existingFirstCol !== -1) {
        outgoing.push({
          fromCol: nodeCol,
          toCol: existingFirstCol,
          color: nodeColor,
        })
      } else {
        lanes[nodeCol] = { sha: firstParent, color: nodeColor }
        outgoing.push({ fromCol: nodeCol, toCol: nodeCol, color: nodeColor })
      }

      for (let p = 1; p < parents.length; p++) {
        const parentSha = parents[p]
        const existingCol = lanes.findIndex(l => l?.sha === parentSha)
        if (existingCol !== -1) {
          outgoing.push({
            fromCol: nodeCol,
            toCol: existingCol,
            color: lanes[existingCol]!.color,
          })
        } else {
          const branchColor = nextColor++
          const newCol = allocateLane(parentSha, branchColor)
          outgoing.push({
            fromCol: nodeCol,
            toCol: newCol,
            color: branchColor,
          })
        }
      }
    }

    while (lanes.length > 0 && lanes[lanes.length - 1] === null) {
      lanes.pop()
    }

    let maxCol = nodeCol
    for (const e of incoming) {
      maxCol = Math.max(maxCol, e.fromCol, e.toCol)
    }
    for (const e of outgoing) {
      maxCol = Math.max(maxCol, e.fromCol, e.toCol)
    }

    rows.push({
      nodeCol,
      nodeColor,
      isMerge: parents.length > 1,
      maxCols: maxCol + 1,
      incoming,
      outgoing,
    })
  }

  return rows
}
