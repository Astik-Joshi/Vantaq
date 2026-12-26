"use client"

import dynamic from "next/dynamic"
import { useState } from "react"
import Link from "next/link"
import {
  Users,
  Activity,
  Clock,
  CheckCircle2,
  RefreshCw,
  GitBranch,
  Plus,
  FolderKanban,
} from "lucide-react"
import { useQueryClient } from "@tanstack/react-query"
import ProtectedRoute from "@/components/providers/ProtectedRoute"
import Sidebar from "@/components/ui/sidebar"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { PremiumCard, PremiumCardContent, PremiumCardDescription, PremiumCardHeader, PremiumCardTitle } from "@/components/ui/premium-card"
import { Input } from "@/components/ui/input"
import { useQueueStats } from "@/hooks/useQueues"
import { useWorkerStats } from "@/hooks/useWorkers"
import { useWorkflowProjects, useCreateWorkflowProject } from "@/hooks/useWorkflows"

const WorkerStatsCard = dynamic(
  () => import("@/components/workers/WorkerStatsCard").then((mod) => ({ default: mod.WorkerStatsCard })),
  { ssr: false, loading: () => <div className="h-80 w-full animate-pulse rounded-xl bg-muted" /> }
)
const QueueStatsCard = dynamic(
  () => import("@/components/queues/QueueStatsCard").then((mod) => ({ default: mod.QueueStatsCard })),
  { ssr: false, loading: () => <div className="h-80 w-full animate-pulse rounded-xl bg-muted" /> }
)
const WorkerMonitor = dynamic(
  () => import("@/components/workers/WorkerMonitor"),
  { ssr: false, loading: () => <div className="h-96 w-full animate-pulse rounded-xl bg-muted" /> }
)
const JobExplorer = dynamic(
  () => import("@/components/jobs/JobExplorer"),
  { ssr: false, loading: () => <div className="h-96 w-full animate-pulse rounded-xl bg-muted" /> }
)

export default function DashboardPage() {
  const queryClient = useQueryClient()
  const { data: workerStats, isLoading: workersLoading } = useWorkerStats()
  const { data: queueStats, isLoading: queuesLoading } = useQueueStats()
  const { data: projectsRes } = useWorkflowProjects()
  const createProject = useCreateWorkflowProject()

  const projects = projectsRes?.data?.projects ?? []
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null)
  const [showProjectForm, setShowProjectForm] = useState(false)
  const [projectName, setProjectName] = useState("")
  const [projectError, setProjectError] = useState<string | null>(null)

  const selectedProject = projects.find((p) => p.id === selectedProjectId) || projects[0] || null

  const completed = queueStats?.completed ?? 0
  const failed = queueStats?.failed ?? 0
  const finishedTotal = completed + failed
  const successRate = finishedTotal > 0 ? `${((completed / finishedTotal) * 100).toFixed(1)}%` : "—"

  const metrics = [
    {
      title: "Online Workers",
      value: workersLoading ? "—" : `${workerStats?.online ?? 0}`,
      subtext: workersLoading ? "Loading..." : `${workerStats?.total ?? 0} registered (${workerStats?.busy ?? 0} busy)`,
      icon: Users,
      tone: "text-primary bg-primary/10",
    },
    {
      title: "Active Jobs",
      value: queuesLoading ? "—" : `${queueStats?.active ?? 0}`,
      subtext: queuesLoading ? "Loading..." : `${queueStats?.total ?? 0} total jobs tracked`,
      icon: Activity,
      tone: "text-info bg-info/10",
    },
    {
      title: "Waiting Queue",
      value: queuesLoading ? "—" : `${queueStats?.waiting ?? 0}`,
      subtext: queuesLoading ? "Loading..." : `${queueStats?.cancelled ?? 0} cancelled`,
      icon: Clock,
      tone: "text-warning bg-warning/10",
    },
    {
      title: "Success Rate",
      value: queuesLoading ? "—" : successRate,
      subtext: queuesLoading ? "Loading..." : `${completed} completed · ${failed} failed`,
      icon: CheckCircle2,
      tone: "text-success bg-success/10",
    },
  ]

  const handleRefreshAll = () => {
    void queryClient.invalidateQueries({ queryKey: ["/api/v1/queues"] })
    void queryClient.invalidateQueries({ queryKey: ["/api/v1/workers"] })
    void queryClient.invalidateQueries({ queryKey: ["/api/v1/projects"] })
  }

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = projectName.trim()
    if (!trimmed) {
      setProjectError("Project name is required")
      return
    }
    setProjectError(null)
    try {
      const res = await createProject.mutateAsync(trimmed)
      setSelectedProjectId(res.data.project.id)
      setProjectName("")
      setShowProjectForm(false)
    } catch (err) {
      setProjectError(err instanceof Error ? err.message : "Failed to create project")
    }
  }

  return (
    <ProtectedRoute>
      <div className="min-h-screen bg-background flex flex-col md:flex-row">
        <Sidebar
          projects={projects}
          selectedProject={selectedProject}
          onProjectSelect={({ projectId }) => setSelectedProjectId(projectId)}
        />

        <main className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8">
          <div className="max-w-7xl mx-auto space-y-8">
            {/* Page Header */}
            <header className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between border-b border-border pb-6">
              <div>
                <div className="flex items-center gap-2.5 flex-wrap">
                  <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground">
                    Operations Dashboard
                  </h1>
                  <Badge variant="success" className="font-mono text-[11px]">
                    Live
                  </Badge>
                </div>
                <p className="text-sm text-muted-foreground mt-1">
                  Monitor distributed workers, priority queues, job execution, and project namespaces.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setShowProjectForm((prev) => !prev)}
                >
                  <Plus className="h-4 w-4 mr-1.5" />
                  New Project
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={handleRefreshAll}>
                  <RefreshCw className="h-4 w-4 mr-1.5" />
                  Refresh
                </Button>
                <Button asChild size="sm">
                  <Link href="/workflows">
                    <GitBranch className="h-4 w-4 mr-1.5" />
                    Workflows
                  </Link>
                </Button>
              </div>
            </header>

            {/* Quick Project Creation Drawer */}
            {showProjectForm && (
              <PremiumCard className="border-primary/30" elevation="md" hoverable>
                <PremiumCardHeader className="pb-3">
                  <PremiumCardTitle className="flex items-center gap-2 text-base">
                    <FolderKanban className="h-4 w-4 text-primary" />
                    Create Project
                  </PremiumCardTitle>
                  <PremiumCardDescription>
                    Group workflows and API keys under a dedicated project namespace.
                  </PremiumCardDescription>
                </PremiumCardHeader>
                <PremiumCardContent>
                  <form onSubmit={handleCreateProject} className="flex flex-col sm:flex-row gap-3">
                    <div className="flex-1">
                      <Input
                        value={projectName}
                        onChange={(e) => setProjectName(e.target.value)}
                        placeholder="e.g. billing-pipelines"
                        aria-label="Project name"
                        disabled={createProject.isPending}
                      />
                      {projectError && <p className="form-error">{projectError}</p>}
                    </div>
                    <div className="flex items-center gap-2">
                      <Button type="submit" disabled={createProject.isPending}>
                        {createProject.isPending ? "Creating..." : "Create Project"}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => {
                          setShowProjectForm(false)
                          setProjectError(null)
                        }}
                      >
                        Cancel
                      </Button>
                    </div>
                  </form>
                </PremiumCardContent>
              </PremiumCard>
            )}

            {/* Live KPI Metrics */}
            <section aria-label="Key infrastructure metrics" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {metrics.map((metric) => {
                const Icon = metric.icon
                return (
                  <PremiumCard key={metric.title} elevation="md" hoverable className="transition-colors hover:border-foreground/20">
                    <PremiumCardContent className="p-5">
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                          {metric.title}
                        </span>
                        <span className={`flex h-8 w-8 items-center justify-center rounded-lg ${metric.tone}`}>
                          <Icon className="h-4 w-4" />
                        </span>
                      </div>
                      <div className="mt-3 text-2xl sm:text-3xl font-bold tracking-tight text-foreground tabular-nums">
                        {metric.value}
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground truncate">{metric.subtext}</p>
                    </PremiumCardContent>
                  </PremiumCard>
                )
              })}
            </section>

            {/* Distribution Charts */}
            <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <WorkerStatsCard />
              <QueueStatsCard />
            </section>

            {/* Distributed Worker Monitor */}
            <section>
              <WorkerMonitor />
            </section>

            {/* Job Explorer */}
            <section>
              <JobExplorer />
            </section>
          </div>
        </main>
      </div>
    </ProtectedRoute>
  )
}
