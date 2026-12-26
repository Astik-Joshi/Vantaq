"use client"

import { useMemo } from "react"
import {
  PremiumCard,
  PremiumCardHeader,
  PremiumCardTitle,
  PremiumCardDescription,
  PremiumCardContent,
} from "@/components/ui/premium-card"
import {
  PieChart,
  Pie,
  Cell,
  ResponsiveContainer,
  Tooltip,
  Legend,
} from "recharts"
import { useQueueStats } from "@/hooks/useQueues"

interface QueueStatsCardProps {
  className?: string
}

export function QueueStatsCard({ className }: QueueStatsCardProps) {
  const { data: queueStats, isLoading, error } = useQueueStats()

  const waiting = queueStats?.waiting || 0
  const active = queueStats?.active || 0
  const completed = queueStats?.completed || 0
  const failed = queueStats?.failed || 0
  const cancelled = queueStats?.cancelled || 0
  const total = queueStats?.total || 0
  const priorityBreakdown = queueStats?.priorityBreakdown || {}

  const chartData = useMemo(
    () =>
      [
        { name: "Waiting", uv: waiting, color: "var(--chart-waiting)" },
        { name: "Active", uv: active, color: "var(--chart-active)" },
        { name: "Completed", uv: completed, color: "var(--chart-completed)" },
        { name: "Failed", uv: failed, color: "var(--chart-failed)" },
        { name: "Cancelled", uv: cancelled, color: "var(--chart-default)" },
      ].filter((d) => d.uv > 0),
    [waiting, active, completed, failed, cancelled]
  )

  return (
    <PremiumCard className={className}>
      <PremiumCardHeader className="pb-2">
        <div className="flex items-center justify-between gap-2">
          <div>
            <PremiumCardTitle>Queue Distribution</PremiumCardTitle>
            <PremiumCardDescription className="mt-1">
              Job counts by lifecycle state ({total} total)
            </PremiumCardDescription>
          </div>
          <span className="text-xs font-mono text-muted-foreground tabular-nums">
            {waiting} queued
          </span>
        </div>
      </PremiumCardHeader>
      <PremiumCardContent>
        {isLoading ? (
          <div className="h-[260px] flex items-center justify-center text-sm text-muted-foreground">
            Loading queue metrics...
          </div>
        ) : error ? (
          <div className="h-[260px] flex items-center justify-center text-sm text-destructive">
            Failed to load queue stats: {error.message}
          </div>
        ) : chartData.length === 0 ? (
          <div className="h-[260px] flex flex-col items-center justify-center text-center rounded-lg border border-dashed border-border">
            <p className="text-sm font-medium text-foreground">No jobs in queue yet</p>
            <p className="text-xs text-muted-foreground mt-1">
              Submit a job in the Job Explorer below to see live distribution.
            </p>
          </div>
        ) : (
          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={chartData}
                  dataKey="uv"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  innerRadius={58}
                  outerRadius={82}
                  paddingAngle={4}
                  stroke="none"
                >
                  {chartData.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={{
                    backgroundColor: "var(--card)",
                    borderColor: "var(--card-border)",
                    borderRadius: "8px",
                    color: "var(--foreground)",
                    fontSize: "12px",
                  }}
                />
                <Legend wrapperStyle={{ fontSize: "12px" }} />
              </PieChart>
            </ResponsiveContainer>
          </div>
        )}

        {Object.keys(priorityBreakdown).length > 0 && (
          <div className="mt-4 pt-4 border-t border-border grid grid-cols-2 sm:grid-cols-4 gap-3">
            {Object.entries(priorityBreakdown).map(([priority, count]) => (
              <div key={priority} className="rounded-lg bg-muted/50 px-3 py-2">
                <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                  {priority}
                </div>
                <div className="text-sm font-semibold text-foreground tabular-nums mt-0.5">
                  {count}
                </div>
              </div>
            ))}
          </div>
        )}
      </PremiumCardContent>
    </PremiumCard>
  )
}