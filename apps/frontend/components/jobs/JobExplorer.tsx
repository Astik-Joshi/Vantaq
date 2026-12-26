"use client"

import { useState, useMemo } from "react"
import { RefreshCw, X, Plus, Search, Eye, Check, AlertCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { PremiumCard, PremiumCardHeader, PremiumCardTitle, PremiumCardDescription, PremiumCardContent } from "@/components/ui/premium-card"
import { Input } from "@/components/ui/input"
import { Select, SelectItem, SelectTrigger, SelectValue, SelectContent } from "@/components/ui/select"
import { useQueueListing, useSubmitJob, useRetryJob, useCancelJob, type JobRecord } from "@/hooks/useQueues"
import { Table, TableHeader, TableBody, TableRow, TableCell, TableHead } from "@/components/ui/table"

interface JobExplorerProps {
  className?: string
}

const STATUS_VARIANTS: Record<string, "default" | "secondary" | "success" | "destructive" | "outline" | "warning"> = {
  WAITING: "warning",
  ACTIVE: "default",
  COMPLETED: "success",
  FAILED: "destructive",
  CANCELLED: "outline",
  DELAYED: "secondary",
}

const PRIORITY_VARIANTS: Record<string, "default" | "secondary" | "destructive" | "outline"> = {
  CRITICAL: "destructive",
  HIGH: "default",
  NORMAL: "secondary",
  LOW: "outline",
}

export default function JobExplorer({ className }: JobExplorerProps) {
  const [searchQuery, setSearchQuery] = useState("")
  const [statusFilter, setStatusFilter] = useState<string>("")
  const [priorityFilter, setPriorityFilter] = useState<string>("")
  const [showSubmit, setShowSubmit] = useState(false)
  const [jobType, setJobType] = useState("demo")
  const [jobPriority, setJobPriority] = useState<"CRITICAL" | "HIGH" | "NORMAL" | "LOW">("NORMAL")
  const [jobPayloadText, setJobPayloadText] = useState('{"task":"health-check"}')
  const [jobError, setJobError] = useState<string | null>(null)
  const [actionFeedback, setActionFeedback] = useState<string | null>(null)
  const [confirmCancelId, setConfirmCancelId] = useState<string | null>(null)
  const [selectedJob, setSelectedJob] = useState<JobRecord | null>(null)

  const { data, isLoading, error: apiError, refetch, isFetching } = useQueueListing({
    search: searchQuery || undefined,
    status: statusFilter && statusFilter !== "ALL" ? statusFilter : undefined,
    priority: priorityFilter && priorityFilter !== "ALL" ? priorityFilter : undefined,
  })
  const submitJob = useSubmitJob()
  const retryJob = useRetryJob()
  const cancelJob = useCancelJob()

  const jobs: JobRecord[] = useMemo(() => {
    if (!data) return []
    if (Array.isArray(data.jobs)) return data.jobs
    if (Array.isArray(data)) return data as unknown as JobRecord[]
    return []
  }, [data])

  const handleSubmitJob = async (event: React.FormEvent) => {
    event.preventDefault()
    setJobError(null)
    setActionFeedback(null)

    let parsedPayload: Record<string, unknown>
    try {
      const raw = JSON.parse(jobPayloadText)
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        setJobError("Payload must be a valid JSON object")
        return
      }
      parsedPayload = raw as Record<string, unknown>
    } catch {
      setJobError("Payload must be valid JSON (e.g. {\"task\":\"sync\"})")
      return
    }

    try {
      await submitJob.mutateAsync({
        type: jobType.trim() || "demo",
        priority: jobPriority,
        payload: parsedPayload,
      })
      setShowSubmit(false)
      setActionFeedback("Job submitted to queue.")
      await refetch()
    } catch (err) {
      setJobError(err instanceof Error ? err.message : "Failed to submit job")
    }
  }

  const handleRetry = async (jobId: string) => {
    setActionFeedback(null)
    try {
      await retryJob.mutateAsync(jobId)
      setActionFeedback(`Job ${jobId.slice(0, 8)} queued for retry.`)
      await refetch()
    } catch (err) {
      setJobError(err instanceof Error ? err.message : "Failed to retry job")
    }
  }

  const handleCancel = async (jobId: string) => {
    setActionFeedback(null)
    try {
      await cancelJob.mutateAsync(jobId)
      setConfirmCancelId(null)
      setActionFeedback(`Job ${jobId.slice(0, 8)} cancelled.`)
      await refetch()
    } catch (err) {
      setJobError(err instanceof Error ? err.message : "Failed to cancel job")
    }
  }

  return (
    <PremiumCard className={className} elevation="md" hoverable>
      <PremiumCardHeader className="pb-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <PremiumCardTitle>Job Explorer</PremiumCardTitle>
            <PremiumCardDescription className="mt-1">
              Search, filter, submit, and inspect distributed queue jobs.
            </PremiumCardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant={showSubmit ? "secondary" : "default"}
              size="sm"
              onClick={() => {
                setShowSubmit((v) => !v)
                setJobError(null)
              }}
            >
              {showSubmit ? <X className="h-4 w-4 mr-1.5" /> : <Plus className="h-4 w-4 mr-1.5" />}
              {showSubmit ? "Close Form" : "Submit Job"}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isFetching}
              onClick={() => {
                void refetch()
              }}
            >
              <RefreshCw className={`h-4 w-4 mr-1.5 ${isFetching ? "animate-spin" : ""}`} />
              Refresh
            </Button>
          </div>
        </div>
      </PremiumCardHeader>

      <PremiumCardContent className="space-y-4">
        {/* Submit Job Form */}
        {showSubmit && (
          <form
            className="rounded-xl border border-border bg-muted/30 p-4 space-y-3"
            onSubmit={handleSubmitJob}
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="form-label" htmlFor="job-type">Job Type</label>
                <Input
                  id="job-type"
                  value={jobType}
                  onChange={(e) => setJobType(e.target.value)}
                  placeholder="demo"
                  required
                />
              </div>
              <div>
                <label className="form-label" htmlFor="job-priority">Priority</label>
                <select
                  id="job-priority"
                  value={jobPriority}
                  onChange={(e) => setJobPriority(e.target.value as "CRITICAL" | "HIGH" | "NORMAL" | "LOW")}
                  className="form-select w-full h-10"
                >
                  <option value="CRITICAL">Critical</option>
                  <option value="HIGH">High</option>
                  <option value="NORMAL">Normal</option>
                  <option value="LOW">Low</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="form-label" htmlFor="job-payload">JSON Payload</label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <Input
                    id="job-payload"
                    value={jobPayloadText}
                    onChange={(e) => setJobPayloadText(e.target.value)}
                    placeholder='{"task":"health-check"}'
                    className="font-mono text-xs flex-1"
                    required
                  />
                  <Button type="submit" disabled={submitJob.isPending}>
                    {submitJob.isPending ? "Submitting..." : "Enqueue Job"}
                  </Button>
                </div>
              </div>
            </div>
            {jobError && (
              <p role="alert" className="text-xs text-destructive flex items-center gap-1.5">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                {jobError}
              </p>
            )}
          </form>
        )}

        {actionFeedback && (
          <div className="rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-xs text-success flex items-center gap-2">
            <Check className="h-3.5 w-3.5 shrink-0" />
            <span>{actionFeedback}</span>
          </div>
        )}

        {/* Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="relative sm:col-span-2">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
            <Input
              placeholder="Search by job type or ID..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-9"
              aria-label="Search jobs"
            />
          </div>
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger aria-label="Filter by status">
              <SelectValue placeholder="All Statuses" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All Statuses</SelectItem>
              <SelectItem value="WAITING">Waiting</SelectItem>
              <SelectItem value="ACTIVE">Active</SelectItem>
              <SelectItem value="COMPLETED">Completed</SelectItem>
              <SelectItem value="FAILED">Failed</SelectItem>
              <SelectItem value="CANCELLED">Cancelled</SelectItem>
              <SelectItem value="DELAYED">Delayed</SelectItem>
            </SelectContent>
          </Select>
          <Select value={priorityFilter} onValueChange={setPriorityFilter}>
            <SelectTrigger aria-label="Filter by priority">
              <SelectValue placeholder="All Priorities" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All Priorities</SelectItem>
              <SelectItem value="CRITICAL">Critical</SelectItem>
              <SelectItem value="HIGH">High</SelectItem>
              <SelectItem value="NORMAL">Normal</SelectItem>
              <SelectItem value="LOW">Low</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {(searchQuery || (statusFilter && statusFilter !== "ALL") || (priorityFilter && priorityFilter !== "ALL")) && (
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Showing {jobs.length} filtered job(s)</span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setSearchQuery("")
                setStatusFilter("")
                setPriorityFilter("")
              }}
            >
              Clear filters
            </Button>
          </div>
        )}

        {/* Jobs Table */}
        <div className="rounded-lg border border-border overflow-x-auto">
          {isLoading ? (
            <div className="h-48 flex items-center justify-center text-sm text-muted-foreground">
              Loading jobs...
            </div>
          ) : apiError ? (
            <div className="h-48 flex flex-col items-center justify-center text-center p-4">
              <p className="text-sm text-destructive">Failed to load jobs: {apiError.message}</p>
              <Button variant="outline" size="sm" className="mt-3" onClick={() => void refetch()}>
                Retry
              </Button>
            </div>
          ) : jobs.length === 0 ? (
            <div className="h-48 flex flex-col items-center justify-center text-center p-4">
              <p className="text-sm font-medium text-foreground">No jobs found</p>
              <p className="text-xs text-muted-foreground mt-1">
                Submit a new job or adjust your active filters.
              </p>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40">
                  <TableHead>Job ID</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Priority</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Attempts</TableHead>
                  <TableHead>Created</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {jobs.map((job) => {
                  const statusUpper = job.status.toUpperCase()
                  const priorityUpper = job.priority.toUpperCase()
                  const canCancel = ["WAITING", "DELAYED", "ACTIVE"].includes(statusUpper)
                  const canRetry = statusUpper === "FAILED"
                  const isConfirmingCancel = confirmCancelId === job.id

                  return (
                    <TableRow key={job.id}>
                      <TableCell className="font-mono text-xs text-muted-foreground">
                        {job.id.substring(0, 8)}...
                      </TableCell>
                      <TableCell className="font-medium">{job.type}</TableCell>
                      <TableCell>
                        <Badge variant={PRIORITY_VARIANTS[priorityUpper] || "secondary"}>
                          {job.priority}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Badge variant={STATUS_VARIANTS[statusUpper] || "default"}>
                          {job.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="tabular-nums text-xs">
                        {job.currentAttempt}/{job.maxAttempts}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                        {new Date(job.createdAt).toLocaleString()}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            aria-label={`Inspect job ${job.id}`}
                            onClick={() => setSelectedJob(selectedJob?.id === job.id ? null : job)}
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </Button>
                          {canRetry && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={retryJob.isPending}
                              onClick={() => void handleRetry(job.id)}
                            >
                              <RefreshCw className="h-3.5 w-3.5 mr-1" />
                              Retry
                            </Button>
                          )}
                          {canCancel && !isConfirmingCancel && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => setConfirmCancelId(job.id)}
                            >
                              Cancel
                            </Button>
                          )}
                          {isConfirmingCancel && (
                            <div className="flex items-center gap-1">
                              <Button
                                type="button"
                                size="sm"
                                variant="destructive"
                                disabled={cancelJob.isPending}
                                onClick={() => void handleCancel(job.id)}
                              >
                                Confirm
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() => setConfirmCancelId(null)}
                              >
                                Keep
                              </Button>
                            </div>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          )}
        </div>

        {/* Selected Job Details Panel */}
        {selectedJob && (
          <div className="rounded-xl border border-border bg-muted/20 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 flex-wrap">
                <h4 className="text-sm font-semibold text-foreground">Job Details</h4>
                <span className="font-mono text-xs text-muted-foreground">{selectedJob.id}</span>
              </div>
              <Button type="button" size="sm" variant="ghost" onClick={() => setSelectedJob(null)}>
                <X className="h-4 w-4" />
              </Button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div>
                <p className="text-muted-foreground mb-1 font-medium">Payload</p>
                <pre className="rounded-lg border border-border bg-card p-3 overflow-x-auto font-mono text-[11px]">
                  {JSON.stringify(selectedJob.payload ?? {}, null, 2)}
                </pre>
              </div>
              <div>
                <p className="text-muted-foreground mb-1 font-medium">
                  {selectedJob.errorMessage ? "Error" : "Result"}
                </p>
                <pre className="rounded-lg border border-border bg-card p-3 overflow-x-auto font-mono text-[11px]">
                  {selectedJob.errorMessage
                    ? selectedJob.errorMessage
                    : JSON.stringify(selectedJob.result ?? { status: selectedJob.status }, null, 2)}
                </pre>
              </div>
            </div>
          </div>
        )}
    </PremiumCardContent>
  </PremiumCard>
)
}
