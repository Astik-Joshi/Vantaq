"use client"

import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { PremiumCard, PremiumCardHeader, PremiumCardTitle, PremiumCardDescription, PremiumCardContent } from "@/components/ui/premium-card"
import { Table, TableHeader, TableBody, TableRow, TableCell, TableHead } from "@/components/ui/table"
import { Badge } from "@/components/ui/badge"
import { RefreshCw, Play, Eye } from "lucide-react"
import { useWorkflowHistory } from "@/hooks/useWorkflows"
import type { WorkflowExecutionHistoryItem } from "@/libs/workflowTypes"

/**
 * Calculate duration between two timestamps.
 * Used for historical executions where the timestamps are already known.
 * Returns "--" for incomplete/in-progress executions.
 */
function calculateDuration(startedAt: string | undefined, completedAt: string | undefined): string {
  if (!startedAt) return "—"
  if (!completedAt) return "—" // Incomplete - would need live tracking
  const durationMs = new Date(completedAt).getTime() - new Date(startedAt).getTime()
  const durationSec = (durationMs / 1000).toFixed(1)
  return `${durationSec}s`
}

interface WorkflowHistoryProps {
  workflowId: string
  className?: string
}

export default function WorkflowHistory({ workflowId, className }: WorkflowHistoryProps) {
  const router = useRouter()
  const { data: historyData, isLoading, isError, error, refetch } = useWorkflowHistory(workflowId)

  // History data shape: { workflowId: string; executions: WorkflowExecutionHistoryItem[] }
  const history = (historyData?.data?.executions || []) as WorkflowExecutionHistoryItem[]

  const getStatusBadgeVariant = (status: string) => {
    switch (status) {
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

  if (isLoading) {
    return (
      <PremiumCard className={className} elevation="md" hoverable>
        <PremiumCardHeader>
          <PremiumCardTitle>Execution History</PremiumCardTitle>
          <PremiumCardDescription>Previous runs of this workflow</PremiumCardDescription>
        </PremiumCardHeader>
        <PremiumCardContent>
          <div className="space-y-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-12 bg-muted animate-pulse rounded" />
            ))}
          </div>
        </PremiumCardContent>
      </PremiumCard>
    )
  }

  if (isError) {
    return (
      <PremiumCard className={className} elevation="md" hoverable>
        <PremiumCardHeader>
          <PremiumCardTitle>Execution History</PremiumCardTitle>
        </PremiumCardHeader>
        <PremiumCardContent className="text-center py-8 text-destructive">
          <p>Failed to load history: {error?.message}</p>
          <Button onClick={() => refetch()} variant="outline" className="mt-4">
            <RefreshCw className="h-4 w-4 mr-2" />
            Retry
          </Button>
        </PremiumCardContent>
      </PremiumCard>
    )
  }

  return (
    <PremiumCard className={className} elevation="md" hoverable>
      <PremiumCardHeader className="flex flex-row items-center justify-between">
        <div>
          <PremiumCardTitle>Execution History</PremiumCardTitle>
          <PremiumCardDescription>Previous runs of this workflow</PremiumCardDescription>
        </div>
        <Button variant="outline" size="sm" onClick={() => refetch()}>
          <RefreshCw className="h-4 w-4 mr-2" />
          Refresh
        </Button>
      </PremiumCardHeader>
      <PremiumCardContent>
        {history.length === 0 ? (
          <div className="text-center py-12 text-muted-foreground">
            <p className="mb-4">No execution history yet.</p>
            <Button onClick={() => router.push(`/workflows/${workflowId}`)}>
              <Play className="h-4 w-4 mr-2" />
              Run Workflow
            </Button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Execution ID</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Started</TableHead>
                  <TableHead>Completed</TableHead>
                  <TableHead>Duration</TableHead>
                  <TableHead>Error</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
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
                    <TableCell className="text-muted-foreground text-sm font-mono">
                      {calculateDuration(execution.startedAt, execution.completedAt)}
                    </TableCell>
                    <TableCell className="text-muted-foreground text-sm font-mono max-w-xs truncate">
                      {execution.error || "—"}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button variant="ghost" size="sm" onClick={() => router.push(`/workflows/${workflowId}/executions/${execution.executionId}`)}>
                        <Eye className="h-4 w-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </PremiumCardContent>
    </PremiumCard>
  )
}