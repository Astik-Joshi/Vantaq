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
  Legend,
  ResponsiveContainer,
  Tooltip,
} from "recharts"
import { useWorkerStats } from "@/hooks/useWorkers"

interface WorkerStatsCardProps {
  className?: string
}

export function WorkerStatsCard({ className }: WorkerStatsCardProps) {
  const { data: workerStats, isLoading, error } = useWorkerStats()

  const total = workerStats?.total ?? 0
  const online = workerStats?.online ?? 0
  const offline = workerStats?.offline ?? 0
  const unhealthy = workerStats?.unhealthy ?? 0
  const busy = workerStats?.busy ?? 0
  const idle = workerStats?.idle ?? 0

  const statusData = useMemo(
    () =>
      [
        { name: "Online", uv: online, fill: "var(--chart-completed)" },
        { name: "Busy", uv: busy, fill: "var(--chart-active)" },
        { name: "Idle", uv: idle, fill: "var(--chart-default)" },
        { name: "Unhealthy", uv: unhealthy, fill: "var(--chart-waiting)" },
        { name: "Offline", uv: offline, fill: "var(--chart-failed)" },
      ].filter((d) => d.uv > 0),
    [online, busy, idle, unhealthy, offline]
  )

  return (
    <PremiumCard className={className}>
      <PremiumCardHeader className="pb-2">
        <div className="flex items-center justify-between gap-2">
          <div>
            <PremiumCardTitle>Worker Fleet Health</PremiumCardTitle>
            <PremiumCardDescription className="mt-1">
              Registered worker nodes and execution state ({total} total)
            </PremiumCardDescription>
          </div>
          <span className="text-xs font-mono text-muted-foreground tabular-nums">
            {online} online
          </span>
        </div>
      </PremiumCardHeader>
      <PremiumCardContent>
        {isLoading ? (
          <div className="h-[260px] flex items-center justify-center text-sm text-muted-foreground">
            Loading worker metrics...
          </div>
        ) : error ? (
          <div className="h-[260px] flex items-center justify-center text-sm text-destructive">
            Failed to load worker stats: {error.message}
          </div>
        ) : statusData.length === 0 ? (
          <div className="h-[260px] flex flex-col items-center justify-center text-center rounded-lg border border-dashed border-border">
            <p className="text-sm font-medium text-foreground">No workers registered</p>
            <p className="text-xs text-muted-foreground mt-1">
              Start a worker process to begin claiming and executing queued jobs.
            </p>
          </div>
        ) : (
          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={statusData}
                  dataKey="uv"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  innerRadius={58}
                  outerRadius={82}
                  paddingAngle={4}
                  stroke="none"
                >
                  {statusData.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={entry.fill} />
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

        <div className="mt-4 pt-4 border-t border-border grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="rounded-lg bg-muted/50 px-3 py-2">
            <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Online</div>
            <div className="text-sm font-semibold text-foreground tabular-nums mt-0.5">{online}</div>
          </div>
          <div className="rounded-lg bg-muted/50 px-3 py-2">
            <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Busy</div>
            <div className="text-sm font-semibold text-foreground tabular-nums mt-0.5">{busy}</div>
          </div>
          <div className="rounded-lg bg-muted/50 px-3 py-2">
            <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Unhealthy</div>
            <div className="text-sm font-semibold text-foreground tabular-nums mt-0.5">{unhealthy}</div>
          </div>
          <div className="rounded-lg bg-muted/50 px-3 py-2">
            <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Offline</div>
            <div className="text-sm font-semibold text-foreground tabular-nums mt-0.5">{offline}</div>
          </div>
        </div>
      </PremiumCardContent>
    </PremiumCard>
  )
}
