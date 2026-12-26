"use client"

import { useState } from "react"
import { Loader2, RefreshCw } from "lucide-react"
import { formatDistanceToNow } from "date-fns"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import {
  PremiumCard,
  PremiumCardHeader,
  PremiumCardTitle,
  PremiumCardDescription,
  PremiumCardContent,
} from "@/components/ui/premium-card"
import { Table, TableHeader, TableBody, TableRow, TableCell, TableHead } from "@/components/ui/table"
import { useWorkerListing, useWorkerStats } from "@/hooks/useWorkers"
import { WorkerDetail } from "@/components/workers/WorkerDetail"

interface WorkerMonitorProps {
  className?: string
}

const WORKER_BADGE: Record<string, "success" | "default" | "warning" | "destructive" | "secondary"> = {
  online: "success",
  idle: "secondary",
  busy: "default",
  unhealthy: "warning",
  offline: "destructive",
}

export default function WorkerMonitor({ className }: WorkerMonitorProps) {
  const [selectedWorkerId, setSelectedWorkerId] = useState<string | null>(null)
  const stats = useWorkerStats()
  const listing = useWorkerListing({ page: 1, limit: 10 })
  const isLoading = stats.isLoading || listing.isLoading
  const error = stats.error || listing.error

  if (isLoading) {
    return (
      <PremiumCard className={className} elevation="md" hoverable>
        <PremiumCardContent className="py-12 text-center">
          <Loader2 className="h-6 w-6 mx-auto mb-3 animate-spin text-muted-foreground" />
          <p className="text-sm text-muted-foreground">Loading worker status...</p>
        </PremiumCardContent>
      </PremiumCard>
    )
  }

  if (error) {
    return (
      <PremiumCard className={className} elevation="md" hoverable>
        <PremiumCardContent className="text-center py-10">
          <p className="text-sm text-destructive">Failed to load worker status: {error.message}</p>
          <Button
            onClick={() => {
              void stats.refetch()
              void listing.refetch()
            }}
            variant="outline"
            size="sm"
            className="mt-3"
          >
            <RefreshCw className="h-4 w-4 mr-2" />
            Retry
          </Button>
        </PremiumCardContent>
      </PremiumCard>
    )
  }

  const data = stats.data
  const workers = listing.data?.workers ?? []

  return (
    <PremiumCard className={className} elevation="md" hoverable>
      <PremiumCardHeader className="pb-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <PremiumCardTitle>Worker Monitoring</PremiumCardTitle>
            <PremiumCardDescription className="mt-1">
              Persisted worker registration, concurrency capacity, and live heartbeat telemetry.
            </PremiumCardDescription>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              void stats.refetch()
              void listing.refetch()
            }}
          >
            <RefreshCw className="h-4 w-4 mr-1.5" />
            Refresh
          </Button>
        </div>
      </PremiumCardHeader>
      <PremiumCardContent className="space-y-5">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {[
            ["Total", data?.total ?? 0],
            ["Idle", data?.idle ?? 0],
            ["Busy", data?.busy ?? 0],
            ["Offline", data?.offline ?? 0],
            ["Unhealthy", data?.unhealthy ?? 0],
          ].map(([label, value]) => (
            <div key={String(label)} className="rounded-lg border border-border bg-muted/30 p-3">
              <div className="text-xs font-medium text-muted-foreground">{String(label)}</div>
              <div className="text-2xl font-bold text-foreground tabular-nums mt-1">{String(value)}</div>
            </div>
          ))}
        </div>

        <div className="rounded-lg border border-border overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/40">
                <TableHead>Worker</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Concurrency</TableHead>
                <TableHead>Active Jobs</TableHead>
                <TableHead>Processed</TableHead>
                <TableHead>Succeeded</TableHead>
                <TableHead>Failed</TableHead>
                <TableHead>Last Heartbeat</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {workers.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="text-center py-8 text-muted-foreground">
                    No workers registered yet.
                  </TableCell>
                </TableRow>
              ) : (
                workers.map((worker) => (
                  <TableRow
                    key={worker.id}
                    className="cursor-pointer"
                    onClick={() =>
                      setSelectedWorkerId(selectedWorkerId === worker.id ? null : worker.id)
                    }
                  >
                    <TableCell className="font-mono text-xs font-medium">
                      {worker.name || worker.id}
                    </TableCell>
                    <TableCell>
                      <Badge variant={WORKER_BADGE[worker.status.toLowerCase()] || "secondary"}>
                        {worker.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="tabular-nums">{worker.concurrency}</TableCell>
                    <TableCell className="tabular-nums">{worker.activeJobs}</TableCell>
                    <TableCell className="tabular-nums">{worker.totalProcessed}</TableCell>
                    <TableCell className="tabular-nums text-success">{worker.succeededJobs}</TableCell>
                    <TableCell className="tabular-nums text-destructive">{worker.failedJobs}</TableCell>
                    <TableCell className="text-muted-foreground text-xs whitespace-nowrap">
                      {worker.lastHeartbeat
                        ? formatDistanceToNow(new Date(worker.lastHeartbeat), { addSuffix: true })
                        : "Never"}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>

        {selectedWorkerId && <WorkerDetail workerId={selectedWorkerId} />}
      </PremiumCardContent>
    </PremiumCard>
  )
}
