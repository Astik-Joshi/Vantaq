"use client"

import type { WorkerDetail } from "@/hooks/useWorkers"
import { useWorkerDetail } from "@/hooks/useWorkers"
import { PremiumCard, PremiumCardHeader, PremiumCardTitle, PremiumCardContent } from "@/components/ui/premium-card"
import { Badge } from "@/components/ui/badge"

interface WorkerDetailProps {
  workerId: string | null
  className?: string
}

export function WorkerDetail({ workerId, className }: WorkerDetailProps) {
  const { data: worker, isLoading, error } = useWorkerDetail(workerId)

  if (isLoading) {
    return (
      <PremiumCard className={className} elevation="md" hoverable>
        <PremiumCardHeader>
          <PremiumCardTitle>Worker Detail</PremiumCardTitle>
        </PremiumCardHeader>
        <PremiumCardContent>
          <p>Loading worker detail...</p>
        </PremiumCardContent>
      </PremiumCard>
    )
  }

  if (error) {
    return (
      <PremiumCard className={className} elevation="md" hoverable>
        <PremiumCardHeader>
          <PremiumCardTitle>Worker Detail</PremiumCardTitle>
        </PremiumCardHeader>
        <PremiumCardContent>
          <p className="text-destructive">Failed to load worker: {error.message}</p>
        </PremiumCardContent>
      </PremiumCard>
    )
  }

  if (!worker) {
    return (
      <PremiumCard className={className} elevation="md" hoverable>
        <PremiumCardHeader>
          <PremiumCardTitle>Worker Detail</PremiumCardTitle>
        </PremiumCardHeader>
        <PremiumCardContent>
          <p>Worker not found</p>
        </PremiumCardContent>
      </PremiumCard>
    )
  }

  const getStatusVariant = (status: string) => {
    switch (status) {
      case "online":
        return "success"
      case "offline":
        return "secondary"
      default:
        return "default"
    }
  }

  return (
    <PremiumCard className={className} elevation="md" hoverable>
      <PremiumCardHeader>
        <PremiumCardTitle>{worker.name}</PremiumCardTitle>
      </PremiumCardHeader>
      <PremiumCardContent className="space-y-4">
        <div className="grid grid-cols-2 gap-4">
          <div>
            <p className="text-sm text-muted-foreground">ID</p>
            <p className="font-mono text-sm">{worker.id}</p>
          </div>
          <div>
            <p className="text-sm text-muted-foreground">Status</p>
            <Badge variant={getStatusVariant(worker.status)}>
              {worker.status}
            </Badge>
          </div>
          <div>
            <p className="text-sm text-muted-foreground">Concurrency</p>
            <p>{worker.concurrency}</p>
          </div>
          <div>
            <p className="text-sm text-muted-foreground">Active Jobs</p>
            <p>{worker.activeJobs}</p>
          </div>
          <div>
            <p className="text-sm text-muted-foreground">Total Processed</p>
            <p>{worker.totalProcessed}</p>
          </div>
          <div>
            <p className="text-sm text-muted-foreground">Started At</p>
            <p>{new Date(worker.startedAt).toLocaleString()}</p>
          </div>
          <div>
            <p className="text-sm text-muted-foreground">Last Heartbeat</p>
            <p>{new Date(worker.lastHeartbeat).toLocaleString()}</p>
          </div>
        </div>

        {worker.currentJobs && worker.currentJobs.length > 0 && (
          <div>
            <h4 className="text-sm font-medium text-foreground mb-2">
              Current Jobs
            </h4>
            <ul className="space-y-1">
              {worker.currentJobs.map((jobId: string) => (
                <li key={jobId} className="font-mono text-sm text-muted-foreground">
                  {jobId}
                </li>
              ))}
            </ul>
          </div>
        )}
      </PremiumCardContent>
    </PremiumCard>
  )
}