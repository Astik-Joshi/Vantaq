"use client"

import { useState } from "react"
import { useQueueListing, useRecoverStalledJobs, useReconcileQueues, useQueueStats, JobRecord } from "@/hooks/useQueues"
import {
  Table,
  TableHeader,
  TableRow,
  TableCell,
  TableBody,
  TableHead,
} from "@/components/ui/table"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Input } from "@/components/ui/input"
import { Zap, Clock, TrendingUp, XCircle } from "lucide-react"

const priorityLabels: Record<string, string> = {
  CRITICAL: "Critical",
  HIGH: "High",
  NORMAL: "Normal",
  LOW: "Low",
}

interface QueueListingProps {
  className?: string
}

export function QueueListing({ className }: QueueListingProps) {
  const [currentPage, setCurrentPage] = useState(1)
  const [selectedStatus, setSelectedStatus] = useState<string>("")
  const [selectedPriority, setSelectedPriority] = useState<string>("")
  const [searchTerm, setSearchTerm] = useState("")
  const limit = 20

  const { data: queueStats, isLoading: statsLoading } = useQueueStats()

  const { data: queueListing, isLoading, error, refetch } = useQueueListing({
    page: currentPage,
    limit,
    status: selectedStatus || undefined,
    priority: selectedPriority || undefined,
    search: searchTerm || undefined,
  })
  const recoverMutation = useRecoverStalledJobs()
  const reconcileMutation = useReconcileQueues()

  if (isLoading || statsLoading) {
    return (
      <div className={className}>
        <div className="flex min-h-[200px] items-center justify-center py-8 text-muted-foreground">
          <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" className="animate-spin">
            <circle cx="12" cy="12" r="10" opacity="0.25"/>
            <path
              d="M4 12a8 8 0 0 1 8-8v8z"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
            />
          </svg>
          <span className="ml-3">Loading queue...</span>
        </div>
      </div>
    )
  }

  if (error) {
    return (
      <div className={className}>
        <div className="p-6 rounded-xl border border-border bg-background text-error">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" className="mb-3 flex-shrink-0">
            <circle cx="12" cy="12" r="10"/>
            <path d="M15 9l-6 6l6 6" />
          </svg>
          <h3 className="text-lg font-medium text-foreground mb-1">Failed to load queue</h3>
          <p className="text-sm text-text-secondary">{error.message}</p>
          <Button onClick={() => refetch()} className="mt-3">
            Retry
          </Button>
        </div>
      </div>
    )
  }

  const jobs = queueListing?.jobs || []
  const totalPages = queueListing?.totalPages || 1

  const statusOptions = [
    { value: "", label: "All Statuses" },
    { value: "WAITING", label: "Waiting" },
    { value: "ACTIVE", label: "Active" },
    { value: "COMPLETED", label: "Completed" },
    { value: "FAILED", label: "Failed" },
    { value: "CANCELLED", label: "Cancelled" },
    { value: "DELAYED", label: "Delayed" },
  ]

  const priorityOptions = [
    { value: "", label: "All Priorities" },
    { value: "CRITICAL", label: "Critical" },
    { value: "HIGH", label: "High" },
    { value: "NORMAL", label: "Normal" },
    { value: "LOW", label: "Low" },
  ]

  const statusLabels: Record<string, string> = {
    WAITING: "Waiting",
    ACTIVE: "Active",
    COMPLETED: "Completed",
    FAILED: "Failed",
    CANCELLED: "Cancelled",
    DELAYED: "Delayed",
  }

  const priorityLabels: Record<string, string> = {
    CRITICAL: "Critical",
    HIGH: "High",
    NORMAL: "Normal",
    LOW: "Low",
  }

  return (
    <div className={className}>
      {/* Queue Stats Summary */}
      {queueStats && !statsLoading && (
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-8">
          <StatsCard
            title="Total"
            count={queueStats.total}
            subtitle="Total jobs in the system"
            Icon={Zap}
          />
          <StatsCard
            title="Waiting"
            count={queueStats.waiting || 0}
            subtitle="Jobs waiting to be processed"
            Icon={Clock}
            variant="default"
          />
          <StatsCard
            title="Active"
            count={queueStats.active || 0}
            subtitle="Jobs currently being processed"
            Icon={TrendingUp}
            variant="accent"
          />
          <StatsCard
            title="Failed"
            count={queueStats.failed || 0}
            subtitle="Jobs that failed"
            Icon={XCircle}
            variant="destructive"
          />
        </div>
      )}

      {/* Filters Section */}
      <section className="mb-8">
        <div className="flex flex-wrap gap-4 mb-4">
          <Select value={selectedStatus} onValueChange={setSelectedStatus}>
            <SelectTrigger className="w-[200px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {statusOptions.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={selectedPriority} onValueChange={setSelectedPriority}>
            <SelectTrigger className="w-[160px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {priorityOptions.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Input
            placeholder="Search jobs..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="flex-1 min-w-[220px] py-2.5 px-3 rounded-lg border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          />

          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => recoverMutation.mutate()}
              disabled={recoverMutation.isPending}
            >
              {recoverMutation.isPending ? "Recovering..." : "Recover Stalled"}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => reconcileMutation.mutate()}
              disabled={reconcileMutation.isPending}
            >
              {reconcileMutation.isPending ? "Reconciling..." : "Reconcile"}
            </Button>
          </div>
        </div>

        {/* Priority breakdown below filters */}
        {queueStats && priorityBreakdownRender(queueStats.priorityBreakdown)}
      </section>

      {/* Table */}
      <section className="rounded-xl border border-border bg-background">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>ID</TableHead>
              <TableHead>Type</TableHead>
              <TableHead>Priority</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Attempts</TableHead>
              <TableHead>Created</TableHead>
              <TableHead>Error</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {jobs.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="text-center py-12 text-muted-foreground">
                  No jobs found
                </TableCell>
              </TableRow>
            ) : (
              jobs.map((job: JobRecord) => (
                <TableRow key={job.id} className="hover:bg-muted/50 transition-colors">
                  <TableCell className="font-mono text-xs">
                    {job.id.slice(0, 8)}...
                  </TableCell>
                  <TableCell>{job.type}</TableCell>
                  <TableCell>
                    <Badge variant="default" className="px-2.5 py-1.5 text-xs">
                      {priorityLabels[job.priority] || job.priority}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <Badge
                      className={badgeStatusClass(job.status)}
                      variant="default"
                    >
                      {statusLabels[job.status] || job.status}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    {job.currentAttempt}/{job.maxAttempts}
                  </TableCell>
                  <TableCell>
                    {new Date(job.createdAt).toLocaleString()}
                  </TableCell>
                  <TableCell>
                    {job.errorMessage ? (
                      <span className="text-destructive text-sm truncate" title={job.errorMessage}>
                        {truncateError(job.errorMessage)}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </section>

      {/* Pagination */}
      {totalPages > 1 && (
        <nav className="mt-6">
          <div className="flex items-center justify-between">
            <p className="text-sm text-muted-foreground">
              Page {currentPage} of {totalPages} ({queueListing?.total} total)
            </p>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                disabled={currentPage === 1}
                className="peer"
              >
                Previous
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                disabled={currentPage === totalPages}
                className="peer"
              >
                Next
              </Button>
            </div>
          </div>
        </nav>
      )}
    </div>
  )
}

function priorityBreakdownRender(priorityBreakdown: Record<string, number>) {
  if (!priorityBreakdown || Object.keys(priorityBreakdown).length === 0) {
    return null
  }
  const sorted = Object.entries(priorityBreakdown)
    .filter(([, count]: [string, number]) => count > 0)
    .sort((a, b) => b[1] - a[1])
  return (
    <div className="mt-3 pt-3 border-t border-border">
      <p className="text-xs text-muted-foreground mb-2">Priority Breakdown</p>
      <div className="flex flex-wrap gap-2">
        {sorted.map(([priority, count]) => {
          const label = priorityLabels[priority] || priority
          return (
            <span
              key={priority}
              className="flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium"
              style={{ backgroundColor: priorityColor(priority), color: "white" }}
            >
              {label}: {count}
            </span>
          )
        })}
      </div>
    </div>
  )
}

function badgeStatusClass(status: string) {
  const mapping: Record<string, string> = {
    WAITING: "default",
    ACTIVE: "accent",
    COMPLETED: "success",
    FAILED: "destructive",
    CANCELLED: "outline",
    DELAYED: "default",
  }
  return mapping[status] || "default"
}

function truncateError(message: string) {
  if (message.length <= 50) return message
  return message.slice(0, 50) + "..."
}

function priorityColor(priority: string) {
  const mapping: Record<string, string> = {
    CRITICAL: "#f87171",
    HIGH: "#f6ad55",
    NORMAL: "#60a5fa",
    LOW: "#a78bfa",
  }
  return mapping[priority] || "#6b7280"
}

interface StatsCardProps {
  title: string
  count: number
  subtitle: string
  Icon: React.ComponentType<{ className?: string }>
  variant?: "default" | "accent" | "destructive"
}

function StatsCard({ title, count, subtitle, Icon: IconComponent, variant = "default" }: StatsCardProps) {
  const variantStyles: Record<string, string> = {
    default: "border-border bg-card",
    accent: "border-primary bg-primary/5 text-primary",
    destructive: "border-destructive bg-destructive/10 text-destructive",
  }

  return (
    <div className={variantStyles[variant]}>
      <div className="h-12 w-12 rounded-lg flex items-center justify-center mb-3">
        <IconComponent className="h-6 w-6" />
      </div>
      <div className="text-3xl font-bold text-foreground mb-1">{count}</div>
      <p className="text-xs text-text-secondary">{subtitle}</p>
      <p className="text-xs font-medium">{title}</p>
    </div>
  )
}