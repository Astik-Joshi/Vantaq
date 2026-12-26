"use client"

import { useMemo } from "react"
import { useWorkflows, useElapsedTime } from "@/hooks/useWorkflows"
import { PremiumCard, PremiumCardHeader, PremiumCardTitle, PremiumCardDescription, PremiumCardContent } from "@/components/ui/premium-card"
import { CheckCircle, XCircle, Loader2, Clock, AlertTriangle } from "lucide-react"

interface WorkflowDAGProps {
  workflowId: string
  className?: string
}

// Task interface - defines the shape of a workflow task with dependencies
// Maps from WorkflowTaskDefinition + runtime execution state
interface Task {
  id: string
  name: string
  status: string
  dependencies: string[]
  startedAt?: string
  completedAt?: string
  error?: string
}

interface Node {
  id: string
  type?: string
  position: { x: number; y: number }
  data: {
    task: Task
    statusColor: string
    statusIcon: React.ReactNode
  }
  style?: { width?: number; height?: number }
}

interface Edge {
  id: string
  source: string
  target: string
  animated?: boolean
  style?: { stroke?: string; strokeWidth?: number }
}

export default function WorkflowDAG({ workflowId, className }: WorkflowDAGProps) {
  const { data: workflowData } = useWorkflows()

  // Find the workflow by ID from the list
  const workflow = workflowData?.data?.find((w) => w.id === workflowId) || workflowData?.data?.[0]

  // Extract tasks from workflow definition and map to Task interface
  // Map from WorkflowTaskDefinition (which has: id, title, description, type, dependsOn, handler, input, outputKey, parallel, timeout, maxAttempts)
  // to Task interface (which has: id, name, status, dependencies, startedAt, completedAt, error)
  const taskDefs = workflow?.definition?.tasks || []
  const tasks = taskDefs.map(def => ({
    id: def.id,
    name: def.title,
    status: "PENDING",  // Default status since WorkflowTaskDefinition doesn't have status field
    dependencies: def.dependsOn || [],
    startedAt: undefined,  // WorkflowTaskDefinition doesn't have startedAt
    completedAt: undefined,  // WorkflowTaskDefinition doesn't have completedAt
    error: undefined,  // WorkflowTaskDefinition doesn't have error field
  })) as Task[]

  const { nodes, edges } = useMemo(() => {
    if (!workflow || tasks.length === 0) return { nodes: [], edges: [] }

    const taskMap = new Map(tasks.map(t => [t.id, t]))
    const nodeMap = new Map<string, Node>()

    // Position nodes in a grid layout based on dependencies
    const levels = new Map<string, number>()
    const visited = new Set<string>()

    function calculateLevel(taskId: string): number {
      if (levels.has(taskId)) return levels.get(taskId)!
      if (visited.has(taskId)) return 0 // circular dependency fallback
      visited.add(taskId)

      const task = taskMap.get(taskId)
      if (!task || task.dependencies.length === 0) {
        levels.set(taskId, 0)
        return 0
      }

      const maxDepLevel = Math.max(...task.dependencies.map((depId: string) => calculateLevel(depId)))
      const level = maxDepLevel + 1
      levels.set(taskId, level)
      return level
    }

    tasks.forEach(task => calculateLevel(task.id))

    const levelGroups = new Map<number, string[]>()
    tasks.forEach(task => {
      const level = levels.get(task.id) || 0
      if (!levelGroups.has(level)) levelGroups.set(level, [])
      levelGroups.get(level)!.push(task.id)
    })

    const NODE_WIDTH = 200
    const NODE_HEIGHT = 80
    const HORIZONTAL_SPACING = 240
    const VERTICAL_SPACING = 100

    levelGroups.forEach((taskIds, level) => {
      const totalWidth = (taskIds.length - 1) * HORIZONTAL_SPACING
      const startX = -totalWidth / 2

      taskIds.forEach((taskId, index) => {
        const task = taskMap.get(taskId)!
        const x = startX + index * HORIZONTAL_SPACING
        const y = level * VERTICAL_SPACING

        const statusColor = getStatusColor(task.status)
        const statusIcon = getStatusIcon(task.status)

        nodeMap.set(taskId, {
          id: taskId,
          type: "custom",
          position: { x, y },
          data: {
            task,
            statusColor,
            statusIcon,
          },
          style: {
            width: NODE_WIDTH,
            height: NODE_HEIGHT,
          },
        })
      })
    })

    const edgesList: Edge[] = []
    tasks.forEach(task => {
      task.dependencies.forEach(depId => {
        if (nodeMap.has(depId) && nodeMap.has(task.id)) {
          edgesList.push({
            id: `${depId}-${task.id}`,
            source: depId,
            target: task.id,
            animated: task.status === "RUNNING",
            style: {
              stroke: task.status === "RUNNING" ? "var(--accent)" : "var(--muted-foreground)",
              strokeWidth: task.status === "RUNNING" ? 2 : 1,
            },
          })
        }
      })
    })

    return { nodes: Array.from(nodeMap.values()), edges: edgesList }
  }, [workflow, tasks])

  if (!workflow) {
    return (
      <PremiumCard elevation="md" hoverable className={className}>
        <PremiumCardContent className="py-12 text-center text-muted-foreground">
          Loading workflow...
        </PremiumCardContent>
      </PremiumCard>
    )
  }

  if (tasks.length === 0) {
    return (
      <PremiumCard elevation="md" hoverable className={className}>
        <PremiumCardHeader>
          <PremiumCardTitle>Workflow DAG</PremiumCardTitle>
          <PremiumCardDescription>Task dependency graph</PremiumCardDescription>
        </PremiumCardHeader>
        <PremiumCardContent className="py-12 text-center text-muted-foreground">
          No tasks defined for this workflow.
        </PremiumCardContent>
      </PremiumCard>
    )
  }

  return (
    <PremiumCard elevation="md" hoverable className={className}>
      <PremiumCardHeader>
        <PremiumCardTitle>Workflow DAG</PremiumCardTitle>
        <PremiumCardDescription>
          Visual representation of task dependencies and execution status
        </PremiumCardDescription>
      </PremiumCardHeader>
      <PremiumCardContent>
        <div className="relative w-full" style={{ height: "250px", minHeight: "250px" }}>
          <svg viewBox="0 0 800 400" preserveAspectRatio="xMidYMid meet" style={{ width: "100%", height: "100%", border: "1px solid var(--border)", borderRadius: "8px", overflow: "hidden" }}>
            <WorkflowCanvas nodes={nodes} edges={edges} />
          </svg>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <div className="flex items-center gap-1">
            <span className="w-3 h-3 rounded bg-success" />
            <span className="text-xs text-muted-foreground">Completed</span>
          </div>
          <div className="flex items-center gap-1">
            <span className="w-3 h-3 rounded bg-accent animate-pulse" />
            <span className="text-xs text-muted-foreground">Running</span>
          </div>
          <div className="flex items-center gap-1">
            <span className="w-3 h-3 rounded bg-destructive" />
            <span className="text-xs text-muted-foreground">Failed</span>
          </div>
          <div className="flex items-center gap-1">
            <span className="w-3 h-3 rounded bg-muted-foreground/40" />
            <span className="text-xs text-muted-foreground">Pending</span>
          </div>
          <div className="flex items-center gap-1">
            <span className="w-3 h-3 rounded bg-warning" />
            <span className="text-xs text-muted-foreground">Paused</span>
          </div>
        </div>
      </PremiumCardContent>
    </PremiumCard>
  )
}

function getStatusColor(status: string): string {
  switch (status) {
    case "COMPLETED": return "var(--success)"
    case "RUNNING": return "var(--accent)"
    case "FAILED": return "var(--destructive)"
    case "PAUSED": return "var(--warning)"
    case "PENDING": return "var(--muted-foreground)"
    default: return "var(--muted-foreground)"
  }
}

function getStatusIcon(status: string) {
  switch (status) {
    case "COMPLETED": return <CheckCircle className="h-4 w-4 text-success" />
    case "FAILED": return <XCircle className="h-4 w-4 text-destructive" />
    case "RUNNING": return <Loader2 className="h-4 w-4 text-accent animate-spin" />
    case "PAUSED": return <AlertTriangle className="h-4 w-4 text-warning" />
    default: return <Clock className="h-4 w-4 text-muted-foreground" />
  }
}

function TaskNode({ data }: { data: { task: Task; statusColor: string; statusIcon: React.ReactNode } }) {
  const { task, statusColor, statusIcon } = data
  const duration = useElapsedTime(task.startedAt, task.completedAt)

  return (
    <div
      className="p-3 rounded-lg border transition-all"
      style={{
        borderColor: statusColor,
        backgroundColor: `${statusColor}15`,
        boxShadow: `0 0 0 1px ${statusColor}40`,
      }}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            {statusIcon}
            <span className="font-mono text-sm font-medium truncate">{task.name}</span>
          </div>
          {task.dependencies.length > 0 && (
            <div className="mt-1 text-xs text-muted-foreground">
              Depends on: {task.dependencies.join(", ")}
            </div>
          )}
        </div>
        <div className="text-right">
          <div className="text-xs text-muted-foreground">Duration</div>
          <div className="font-mono text-sm">{duration}</div>
        </div>
      </div>
      {task.error && (
        <div className="mt-2 p-2 text-xs text-destructive bg-destructive/10 rounded font-mono truncate">
          {task.error}
        </div>
      )}
    </div>
  )
}

function WorkflowCanvas({ nodes, edges }: { nodes: Node[]; edges: Edge[] }) {
  // Simple SVG-based DAG rendering to avoid reactflow dependency
  const nodeElements = useMemo(() => nodes.map(node => (
    <g key={node.id} transform={`translate(${node.position.x + 400}, ${node.position.y + 200})`}>
      <foreignObject width={node.style?.width || 200} height={node.style?.height || 80}>
        <TaskNode data={node.data} />
      </foreignObject>
    </g>
  )), [nodes])

  const edgePaths = useMemo(() => edges.map(edge => {
    const source = nodes.find(n => n.id === edge.source)
    const target = nodes.find(n => n.id === edge.target)
    if (!source || !target) return null

    const sx = source.position.x + 400 + (source.style?.width || 200)
    const sy = source.position.y + 200 + (source.style?.height || 80) / 2
    const tx = target.position.x + 400
    const ty = target.position.y + 200 + (target.style?.height || 80) / 2

    const cx = (sx + tx) / 2
    return (
      <path
        key={edge.id}
        d={`M${sx} ${sy} C${cx} ${sy}, ${cx} ${ty}, ${tx} ${ty}`}
        stroke={edge.style?.stroke || "var(--muted-foreground)"}
        strokeWidth={edge.style?.strokeWidth || 1}
        fill="none"
        strokeDasharray={edge.animated ? "5,5" : "none"}
        style={{ animation: edge.animated ? "dash 1s linear infinite" : "none" }}
        markerEnd="url(#arrowhead)"
      />
    )
  }).filter(Boolean), [edges, nodes])

  return (
    <svg viewBox="0 0 800 400" preserveAspectRatio="xMidYMid meet" style={{ width: "100%", height: "100%" }}>
      <defs>
        <marker id="arrowhead" markerWidth="10" markerHeight="7" refX="9" refY="3.5" orient="auto">
          <polygon points="0 0, 10 3.5, 0 7" fill="var(--muted-foreground)" />
        </marker>
        <style>{`
          @keyframes dash {
            to { stroke-dashoffset: -10; }
          }
        `}</style>
      </defs>
      <g>{edgePaths}</g>
      <g>{nodeElements}</g>
    </svg>
  )
}