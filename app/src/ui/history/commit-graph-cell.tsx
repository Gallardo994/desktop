import * as React from 'react'
import { ICommitGraphRow } from '../../lib/git/commit-graph'

const LANE_COLORS = [
  '#58a6ff',
  '#3fb950',
  '#d2a8ff',
  '#f78166',
  '#e3b341',
  '#39c5cf',
  '#ff7b72',
]

const LANE_WIDTH = 12
const ROW_HEIGHT = 50
const MID_Y = ROW_HEIGHT / 2

function laneX(col: number): number {
  return col * LANE_WIDTH + LANE_WIDTH / 2 + 2
}

function colorFor(index: number): string {
  return LANE_COLORS[index % LANE_COLORS.length]
}

interface ICommitGraphCellProps {
  readonly row: ICommitGraphRow
}

export const CommitGraphCell: React.FC<ICommitGraphCellProps> = ({ row }) => {
  const width = Math.max(18, row.maxCols * LANE_WIDTH + 6)
  const cx = laneX(row.nodeCol)
  const nodeColor = colorFor(row.nodeColor)

  return (
    <svg
      className="commit-graph-cell"
      width={width}
      height={ROW_HEIGHT}
      viewBox={`0 0 ${width} ${ROW_HEIGHT}`}
    >
      {row.incoming.map((edge, idx) => {
        const x1 = laneX(edge.fromCol)
        const x2 = laneX(edge.toCol)
        const d =
          x1 === x2
            ? `M ${x1} 0 L ${x2} ${MID_Y}`
            : `M ${x1} 0 C ${x1} ${MID_Y * 0.65}, ${x2} ${MID_Y * 0.35}, ${x2} ${MID_Y}`
        return (
          <path
            key={`in-${idx}`}
            d={d}
            stroke={colorFor(edge.color)}
            strokeWidth={1.75}
            fill="none"
          />
        )
      })}
      {row.outgoing.map((edge, idx) => {
        const x1 = laneX(edge.fromCol)
        const x2 = laneX(edge.toCol)
        const d =
          x1 === x2
            ? `M ${x1} ${MID_Y} L ${x2} ${ROW_HEIGHT}`
            : `M ${x1} ${MID_Y} C ${x1} ${MID_Y + MID_Y * 0.65}, ${x2} ${MID_Y + MID_Y * 0.35}, ${x2} ${ROW_HEIGHT}`
        return (
          <path
            key={`out-${idx}`}
            d={d}
            stroke={colorFor(edge.color)}
            strokeWidth={1.75}
            fill="none"
          />
        )
      })}
      {row.isMerge ? (
        <circle
          cx={cx}
          cy={MID_Y}
          r={4}
          fill="var(--background-color)"
          stroke={nodeColor}
          strokeWidth={2}
        />
      ) : (
        <circle cx={cx} cy={MID_Y} r={3.25} fill={nodeColor} />
      )}
    </svg>
  )
}
