"use client"

import { useRouter } from "next/navigation"
import type { WorkflowExecutionHistoryItem } from "@/libs/workflowTypes"
import { useWorkflow, useWorkflowTasks, useWorkflowHistory, useStartWorkflow, useCancelWorkflow, usePauseWorkflow, useResumeWorkflow } from "@/hooks/useWorkflows"
import { Button } from "@/components/ui/button"
import { PremiumCard, PremiumCardHeader, PremiumCardTitle, PremiumCardDescription, PremiumCardContent } from "@/components/ui/premium-card"
import { Badge } from "@/components/ui/badge"
import { Table, TableHeader, TableBody, TableRow, TableCell, TableHead } from "@/components/ui/table"
import { Play, Square, Pause, RotateCcw, ArrowRight, CheckCircle, XCircle, Loader2, Clock, AlertTriangle } from "lucide-react"
import { formatDistanceToNow } from "date-fns"
import { useState } from "react"

// Helper function to calculate elapsed time
function calculateElapsedTime(startedAt: string | undefined, completedAt: string | undefined): string {
  if (!startedAt) return "—"
  if (completedAt) {
    return `${((new Date(completedAt).getTime() - new Date(startedAt).getTime()) / 1000).toFixed(1)}s`
  }
  const elapsed = ((Date.now() - new Date(startedAt).getTime()) / 1000).toFixed(1)
  return `${elapsed}s`
}

export default function WorkflowDetail({ workflowId }: { workflowId: string }) {
  const router = useRouter()

  const { data: workflowData, isLoading, isError, error: queryError, refetch } = useWorkflow(workflowId)
  const { data: tasksData } = useWorkflowTasks(workflowId)
  const { data: historyData } = useWorkflowHistory(workflowId)

  const startWorkflow = useStartWorkflow()
  const cancelWorkflow = useCancelWorkflow()
  const pauseWorkflow = usePauseWorkflow()
  const resumeWorkflow = useResumeWorkflow()

  const workflow = workflowData?.data
  // The API returns tasks with id, status, startedAt, completedAt, error
  // We need to map the definition tasks to the expected shape
  const executionTasks = tasksData?.data?.tasks || []

  // Convert WorkflowExecutionTask[] to the shape the UI expects
  // (UI expects: id, name, status, dependencies, startedAt, completedAt, error)
  const tasks = executionTasks.map(task => ({
    id: task.id,
    name: task.definition?.title || task.id,
    status: task.status as string,
    dependencies: task.definition?.dependsOn || [],
    startedAt: task.startedAt,
    completedAt: task.completedAt,
    error: task.error,
  }))

  // History from useWorkflowHistory
  const history = (historyData?.data?.executions || []) as WorkflowExecutionHistoryItem[]

  const [activeTab, setActiveTab] = useState<"definition" | "tasks" | "history">("definition")

  const getStatusBadgeVariant = (status: string | undefined) => {
    const s = status || ""
    switch (s) {
      case "COMPLETED":
        return "success"
      case "FAILED":
        return "destructive"
      case "RUNNING":
        return "default"
      case "PENDING":
        return "secondary"
      case "PAUSED":
        return "outline"
      case "CANCELLED":
        return "destructive"
      default:
        return "default"
    }
  }

  const getTaskStatusIcon = (status: string) => {
    switch (status) {
      case "COMPLETED":
        return <CheckCircle className="h-4 w-4 text-success" />
      case "FAILED":
        return <XCircle className="h-4 w-4 text-destructive" />
      case "RUNNING":
        return <Loader2 className="h-4 w-4 text-accent animate-spin" />
      case "PENDING":
        return <Clock className="h-4 w-4 text-muted-foreground" />
      case "PAUSED":
        return <AlertTriangle className="h-4 w-4 text-warning" />
      default:
        return <Clock className="h-4 w-4 text-muted-foreground" />
    }
  }

  const handleStart = async () => {
    try {
      await startWorkflow.mutateAsync(workflowId)
      refetch()
    } catch (err) {
      console.error("Failed to start workflow:", err)
    }
  }

  const handleCancel = async () => {
    try {
      await cancelWorkflow.mutateAsync(workflowId)
      refetch()
    } catch (err) {
      console.error("Failed to cancel workflow:", err)
    }
  }

  const handlePause = async () => {
    try {
      await pauseWorkflow.mutateAsync(workflowId)
      refetch()
    } catch (err) {
      console.error("Failed to pause workflow:", err)
    }
  }

  const handleResume = async () => {
    try {
      await resumeWorkflow.mutateAsync(workflowId)
      refetch()
    } catch (err) {
      console.error("Failed to resume workflow:", err)
    }
  }

  const isRunning = workflow?.status === "RUNNING"
  const isPaused = workflow?.status === "PAUSED"
  const isPending = workflow?.status === "PENDING"
  const isFailed = workflow?.status === "FAILED"
  const canStart = isPending || isFailed
  const canPause = isRunning
  const canResume = isPaused
  const canCancel = isRunning || isPaused || isPending

  if (isLoading) {
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <div className="h-6 w-48 bg-muted animate-pulse rounded mb-2" />
            <div className="h-4 w-64 bg-muted animate-pulse rounded" />
          </div>
          <div className="h-10 w-48 bg-muted animate-pulse rounded" />
        </div>
        <PremiumCard>
          <PremiumCardContent className="py-8">
            <div className="h-64 bg-card animate-pulse rounded" />
          </PremiumCardContent>
        </PremiumCard>
      </div>
    )
  }

  if (isError || !workflow) {
    return (
      <div className="text-center py-12 text-destructive">
        <p>Failed to load workflow: {isError ? queryError?.message || "Not found" : "Not found"}</p>
        <Button onClick={() => router.back()} className="mt-4">
          <ArrowRight className="h-4 w-4 mr-2" />
          Go Back
        </Button>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <Button variant="ghost" size="sm" onClick={() => router.back()}>
            <ArrowRight className="h-4 w-4 mr-1 rotate-180" />
            Back to Workflows
          </Button>
          <h1 className="text-2xl font-bold mt-2">{workflow.name}</h1>
          <p className="text-muted-foreground mt-1">{workflow.description || "No description"}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={getStatusBadgeVariant(workflow.status)} className="text-sm">
            {workflow.status}
          </Badge>
          {canStart && (
            <Button onClick={handleStart} disabled={startWorkflow.isPending}>
              <Play className="h-4 w-4 mr-2" />
              {startWorkflow.isPending ? "Starting..." : "Start"}
            </Button>
          )}
          {canPause && (
            <Button onClick={handlePause} variant="outline" disabled={pauseWorkflow.isPending}>
              <Pause className="h-4 w-4 mr-2" />
              {pauseWorkflow.isPending ? "Pausing..." : "Pause"}
            </Button>
          )}
          {canResume && (
            <Button onClick={handleResume} variant="outline" disabled={resumeWorkflow.isPending}>
              <RotateCcw className="h-4 w-4 mr-2" />
              {resumeWorkflow.isPending ? "Resuming..." : "Resume"}
            </Button>
          )}
          {canCancel && (
            <Button onClick={handleCancel} variant="destructive" disabled={cancelWorkflow.isPending}>
              <Square className="h-4 w-4 mr-2" />
              {cancelWorkflow.isPending ? "Cancelling..." : "Cancel"}
            </Button>
          )}
        </div>
      </div>

      {/* Stats Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <PremiumCard elevation="md" hoverable>
          <PremiumCardContent className="p-4">
            <div className="text-sm text-muted-foreground">Total Tasks</div>
            <div className="text-2xl font-bold">{tasks.length}</div>
          </PremiumCardContent>
        </PremiumCard>
        <PremiumCard elevation="md" hoverable>
          <PremiumCardContent className="p-4">
            <div className="text-sm text-muted-foreground">Completed</div>
            <div className="text-2xl font-bold text-success">
              {tasks.filter(t => t.status === "COMPLETED").length}
            </div>
          </PremiumCardContent>
        </PremiumCard>
        <PremiumCard elevation="md" hoverable>
          <PremiumCardContent className="p-4">
            <div className="text-sm text-muted-foreground">Failed</div>
            <div className="text-2xl font-bold text-destructive">
              {tasks.filter(t => t.status === "FAILED").length}
            </div>
          </PremiumCardContent>
        </PremiumCard>
        <PremiumCard elevation="md" hoverable>
          <PremiumCardContent className="p-4">
            <div className="text-sm text-muted-foreground">Running</div>
            <div className="text-2xl font-bold text-accent">
              {tasks.filter(t => t.status === "RUNNING").length}
            </div>
          </PremiumCardContent>
        </PremiumCard>
      </div>

      {/* Tabs */}
      <div className="border-b border-border">
        <nav className="flex gap-4" role="tablist">
          {[
            { id: "definition", label: "Definition", icon: <Play className="h-4 w-4" /> },
            { id: "tasks", label: "Tasks", icon: <Table className="h-4 w-4" /> },
            { id: "history", label: "History", icon: <RotateCcw className="h-4 w-4" /> },
          ].map((tab) => (
            <button
              key={tab.id}
              role="tab"
              aria-selected={activeTab === tab.id}
              onClick={() => setActiveTab(tab.id as typeof activeTab)}
              className={`flex items-center gap-2 px-3 py-2 text-sm font-medium border-b-2 transition-colors ${
                activeTab === tab.id
                  ? "border-accent text-accent"
                  : "border-transparent text-muted-foreground hover:text-accent"
              }`}
            >
              {tab.icon}
              {tab.label}
            </button>
          ))}
        </nav>
      </div>

      {/* Tab Content */}
      {activeTab === "definition" && (
        <PremiumCard elevation="md" hoverable>
          <PremiumCardHeader>
            <PremiumCardTitle>Workflow Definition</PremiumCardTitle>
            <PremiumCardDescription>DAG structure and task dependencies</PremiumCardDescription>
          </PremiumCardHeader>
          <PremiumCardContent>
            <pre className="bg-muted p-4 rounded-lg overflow-x-auto text-sm">
              {JSON.stringify(workflow.definition, null, 2)}
            </pre>
          </PremiumCardContent>
        </PremiumCard>
      )}

      {activeTab === "tasks" && (
        <PremiumCard elevation="md" hoverable>
          <PremiumCardHeader>
            <PremiumCardTitle>Tasks</PremiumCardTitle>
            <PremiumCardDescription>Current execution status of all tasks</PremiumCardDescription>
          </PremiumCardHeader>
          <PremiumCardContent>
            {tasks.length === 0 ? (
              <div className="text-center py-8 text-muted-foreground">
                No tasks defined for this workflow.
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Dependencies</TableHead>
                    <TableHead>Started</TableHead>
                    <TableHead>Completed</TableHead>
                    <TableHead>Duration</TableHead>
                    <TableHead>Error</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {tasks.map((task) => (
                    <TableRow key={task.id}>
                      <TableCell className="font-mono text-sm">{task.name}</TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          {getTaskStatusIcon(task.status)}
                          <Badge variant={getStatusBadgeVariant(task.status)}>{task.status}</Badge>
                        </div>
                      </TableCell>
                      <TableCell className="font-mono text-sm">
                        {(task.dependencies || []).length > 0 ? (
                          <span className="text-muted-foreground">{(task.dependencies || []).join(", ")}</span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell className="text-muted-foreground text-sm">
                        {task.startedAt ? formatDistanceToNow(new Date(task.startedAt)) + " ago" : "—"}
                      </TableCell>
                      <TableCell className="text-muted-foreground text-sm">
                        {task.completedAt ? formatDistanceToNow(new Date(task.completedAt)) + " ago" : "—"}
                      </TableCell>
                      <TableCell className="text-muted-foreground text-sm">
                        {calculateElapsedTime(task.startedAt, task.completedAt)}
                      </TableCell>
                      <TableCell className="text-muted-foreground text-sm font-mono max-w-xs truncate">
                        {task.error || "—"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </PremiumCardContent>
        </PremiumCard>
      )}

      {activeTab === "history" && (
        <PremiumCard elevation="md" hoverable>
          <PremiumCardHeader>
            <PremiumCardTitle>Execution History</PremiumCardTitle>
            <PremiumCardDescription>Previous runs of this workflow</PremiumCardDescription>
          </PremiumCardHeader>
          <PremiumCardContent>
            {history.length === 0 ? (
              <div className="text-center py-8 text-muted-foreground">
                No execution history yet.
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Execution ID</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Started</TableHead>
                    <TableHead>Completed</TableHead>
                    <TableHead>Duration</TableHead>
                    <TableHead>Error</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {history.map((execution) => (
                    <TableRow key={execution.executionId}>
                      <TableCell className="font-mono text-sm">{execution.executionId.slice(0, 12)}...</TableCell>
                      <TableCell>
                        <Badge variant={getStatusBadgeVariant(execution.status)}>{execution.status}</Badge>
                      </TableCell>
                      <TableCell className="text-muted-foreground text-sm">
                        {execution.startedAt ? new Date(execution.startedAt).toLocaleString() : "—"}
                      </TableCell>
                      <TableCell className="text-muted-foreground text-sm">
                        {execution.completedAt ? new Date(execution.completedAt).toLocaleString() : "—"}
                      </TableCell>
                      <TableCell className="text-muted-foreground text-sm">
                        {calculateElapsedTime(execution.startedAt, execution.completedAt)}
                      </TableCell>
                      <TableCell className="text-muted-foreground text-sm font-mono max-w-xs truncate">
                        {execution.error || "—"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </PremiumCardContent>
        </PremiumCard>
      )}
    </div>
  )
}