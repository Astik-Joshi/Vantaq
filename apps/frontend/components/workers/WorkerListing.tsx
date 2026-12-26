"use client"

import { useState } from "react"
import { useWorkerListing, Worker } from "@/hooks/useWorkers"
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableCell,
  TableHead,
} from "@/components/ui/table"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"

interface WorkerListingProps {
  className?: string
}

export function WorkerListing({ className }: WorkerListingProps) {
  const [currentPage, setCurrentPage] = useState(1)
  const limit = 10

  const { data: workerListing, isLoading, error, refetch } = useWorkerListing({
    page: currentPage,
    limit,
  })

  if (isLoading) {
    return (
      <div className={className}>
        <p>Loading workers...</p>
      </div>
    )
  }

  if (error) {
    return (
      <div className={className}>
        <p className="text-destructive">Failed to load workers: {error.message}</p>
        <Button onClick={() => refetch()}>Retry</Button>
      </div>
    )
  }

  const workers = workerListing?.workers || []
  const totalPages = workerListing?.totalPages || 1

  return (
    <div className={className}>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Concurrency</TableHead>
            <TableHead>Active Jobs</TableHead>
            <TableHead>Total Processed</TableHead>
            <TableHead>Last Heartbeat</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {workers.length === 0 ? (
            <TableRow>
              <TableCell colSpan={6} className="text-center py-8">
                No workers found
              </TableCell>
            </TableRow>
          ) : (
            workers.map((worker: Worker) => (
              <TableRow key={worker.id}>
                <TableCell>{worker.name}</TableCell>
                <TableCell>
                  <Badge
                    variant={
                      worker.status === "online"
                        ? "success"
                        : worker.status === "offline"
                        ? "secondary"
                        : "default"
                    }
                  >
                    {worker.status}
                  </Badge>
                </TableCell>
                <TableCell>{worker.concurrency}</TableCell>
                <TableCell>{worker.activeJobs}</TableCell>
                <TableCell>{worker.totalProcessed}</TableCell>
                <TableCell>
                  {worker.lastHeartbeat ? new Date(worker.lastHeartbeat).toLocaleString() : "Never"}
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>

      {totalPages > 1 && (
        <div className="flex items-center justify-between mt-4">
          <p className="text-sm text-muted-foreground">
            Page {currentPage} of {totalPages}
          </p>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              disabled={currentPage === 1}
            >
              Previous
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              disabled={currentPage === totalPages}
            >
              Next
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}