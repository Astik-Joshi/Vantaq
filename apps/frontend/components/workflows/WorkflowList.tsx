"use client"

import { useState } from "react"
import { useWorkflows, useCreateWorkflow, useWorkflowProjects, useCreateWorkflowProject } from "@/hooks/useWorkflows"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Table, TableHeader, TableBody, TableRow, TableCell, TableHead } from "@/components/ui/table"
import { Badge } from "@/components/ui/badge"
import { Plus, Search, RefreshCw } from "lucide-react"
import { useDebounce } from "@/hooks/use-debounce"
import type { Workflow } from "@/libs/workflowTypes"

interface WorkflowListProps {
  onWorkflowSelect: (workflowId: string) => void
}

export default function WorkflowList({ onWorkflowSelect }: WorkflowListProps) {
  const [searchTerm, setSearchTerm] = useState("")
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [newWorkflowName, setNewWorkflowName] = useState("")
  const [newWorkflowDesc, setNewWorkflowDesc] = useState("")
  const [newProjectName, setNewProjectName] = useState("")
  const [projectId, setProjectId] = useState("")
  const [taskTitle, setTaskTitle] = useState("")
  const [taskHandler, setTaskHandler] = useState("")
  const [creationError, setCreationError] = useState<string | null>(null)

  const debouncedSearch = useDebounce(searchTerm, 300)

  const { data: workflowsData, isLoading, isError, refetch, error } = useWorkflows()
  const { data: projectResponse, isLoading: projectsLoading, error: projectsError } = useWorkflowProjects()
  const createProject = useCreateWorkflowProject()
  const createWorkflow = useCreateWorkflow()

  const workflows: Workflow[] = workflowsData?.data || []
  const projects = projectResponse?.data.projects ?? []

  const filteredWorkflows = workflows.filter((w) =>
    w.name.toLowerCase().includes(debouncedSearch.toLowerCase()) ||
    w.id.toLowerCase().includes(debouncedSearch.toLowerCase())
  )

  const handleCreateProject = async () => {
    try {
      setCreationError(null)
      const result = await createProject.mutateAsync(newProjectName.trim())
      setProjectId(result.data.project.id)
      setNewProjectName("")
    } catch (err) {
      setCreationError(err instanceof Error ? err.message : "Failed to create project")
    }
  }

  const handleCreateWorkflow = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newWorkflowName.trim()) return

    try {
      const result = await createWorkflow.mutateAsync({
        name: newWorkflowName,
        description: newWorkflowDesc || undefined,
        projectId,
        definition: {
          name: newWorkflowName,
          description: newWorkflowDesc || undefined,
          tasks: [{
            id: "task-1",
            title: taskTitle,
            handler: taskHandler,
            type: "sequential",
          }],
        },
      })
      if (result.data) {
        onWorkflowSelect(result.data.id)
      }
      setShowCreateModal(false)
      setNewWorkflowName("")
      setNewWorkflowDesc("")
      setProjectId("")
      setTaskTitle("")
      setTaskHandler("")
      setCreationError(null)
    } catch (err) {
      setCreationError(err instanceof Error ? err.message : "Failed to create workflow")
    }
  }

  const getStatusBadgeVariant = (status: string) => {
    switch (status) {
      case "COMPLETED":
        return "success"
      case "FAILED":
        return "destructive"
      case "RUNNING":
      case "PENDING":
        return "default"
      case "PAUSED":
        return "secondary"
      case "CANCELLED":
        return "outline"
      default:
        return "default"
    }
  }

  if (isLoading) {
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-semibold">Workflows</h2>
          <Button disabled>Loading...</Button>
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Created</TableHead>
              <TableHead>Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {Array.from({ length: 5 }).map((_, i) => (
              <TableRow key={i}>
                <TableCell>
                  <div className="h-4 w-48 bg-muted animate-pulse rounded" />
                </TableCell>
                <TableCell>
                  <div className="h-4 w-24 bg-muted animate-pulse rounded" />
                </TableCell>
                <TableCell>
                  <div className="h-4 w-32 bg-muted animate-pulse rounded" />
                </TableCell>
                <TableCell>
                  <div className="h-4 w-24 bg-muted animate-pulse rounded" />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    )
  }

  if (isError) {
    return (
      <div className="text-center py-8 text-destructive">
        <p>Failed to load workflows: {error?.message}</p>
        <Button onClick={() => refetch()} className="mt-4">
          <RefreshCw className="h-4 w-4 mr-2" />
          Retry
        </Button>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-border pb-5">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground">Workflows</h1>
            <Badge variant="secondary" className="font-mono text-xs">{workflows.length}</Badge>
          </div>
          <p className="text-sm text-muted-foreground mt-1">
            Orchestrate multi-step DAG pipelines with sequential and parallel tasks.
          </p>
        </div>
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
            <Input
              placeholder="Search workflows..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="pl-9 w-full sm:w-64"
            />
          </div>
          <div className="flex items-center gap-2">
            <Button onClick={() => refetch()} variant="outline" size="sm" className="flex-1 sm:flex-none">
              <RefreshCw className="h-4 w-4 mr-1.5" />
              Refresh
            </Button>
            <Button onClick={() => setShowCreateModal(true)} size="sm" className="flex-1 sm:flex-none">
              <Plus className="h-4 w-4 mr-1.5" />
              New Workflow
            </Button>
          </div>
        </div>
      </div>

      {filteredWorkflows.length === 0 ? (
        <div className="text-center py-12 text-muted-foreground">
          {searchTerm ? "No workflows match your search." : "No workflows yet. Create your first workflow!"}
          {searchTerm && (
            <Button variant="outline" onClick={() => setSearchTerm("")} className="mt-2">
              Clear search
            </Button>
          )}
        </div>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Created</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filteredWorkflows.map((workflow) => (
              <TableRow key={workflow.id}>
                <TableCell className="font-mono text-sm">{workflow.name}</TableCell>
                <TableCell>
                  <Badge variant={getStatusBadgeVariant(workflow.status)}>{workflow.status}</Badge>
                </TableCell>
                <TableCell className="text-muted-foreground text-sm">
                  {new Date(workflow.createdAt).toLocaleDateString()}
                </TableCell>
                <TableCell className="text-right">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => onWorkflowSelect(workflow.id)}
                  >
                    View
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      {/* Create Workflow Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-card border border-border rounded-xl shadow-lg p-6 w-full max-w-md max-h-[90vh] overflow-y-auto">
            <h3 className="text-lg font-semibold mb-4">Create New Workflow</h3>
            <form onSubmit={handleCreateWorkflow} className="space-y-4">
              {creationError && <p role="alert" className="text-sm text-destructive">{creationError}</p>}
              {projectsError && <p role="alert" className="text-sm text-destructive">Failed to load projects: {projectsError.message}</p>}
              <div>
                <label className="block text-sm font-medium mb-1">Name</label>
                <Input
                  value={newWorkflowName}
                  onChange={(e) => setNewWorkflowName(e.target.value)}
                  placeholder="Enter workflow name"
                  required
                />
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">Description (optional)</label>
                <Input
                  value={newWorkflowDesc}
                  onChange={(e) => setNewWorkflowDesc(e.target.value)}
                  placeholder="Enter description"
                />
              </div>
              <div>
                <label htmlFor="workflow-project" className="block text-sm font-medium mb-1">Project</label>
                <select
                  id="workflow-project"
                  value={projectId}
                  onChange={(e) => setProjectId(e.target.value)}
                  required
                  disabled={projectsLoading || projects.length === 0}
                  className="h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                >
                  <option value="" disabled>
                    {projectsLoading ? "Loading projects..." : "Select a project"}
                  </option>
                  {projects.map((project) => (
                    <option key={project.id} value={project.id}>{project.name}</option>
                  ))}
                </select>
                {!projectsLoading && projects.length === 0 && !projectsError && (
                  <div className="mt-2 space-y-2">
                    <p className="text-sm text-muted-foreground">Create a project to use for this workflow.</p>
                    <div className="flex gap-2">
                      <Input
                        value={newProjectName}
                        onChange={(e) => setNewProjectName(e.target.value)}
                        placeholder="New project name"
                        aria-label="New project name"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        disabled={!newProjectName.trim() || createProject.isPending}
                        onClick={handleCreateProject}
                      >
                        {createProject.isPending ? "Creating..." : "Create project"}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
              <div>
                <label htmlFor="workflow-task-title" className="block text-sm font-medium mb-1">First task</label>
                <Input
                  id="workflow-task-title"
                  value={taskTitle}
                  onChange={(e) => setTaskTitle(e.target.value)}
                  placeholder="Task title"
                  required
                />
              </div>
              <div>
                <label htmlFor="workflow-task-handler" className="block text-sm font-medium mb-1">Task handler</label>
                <Input
                  id="workflow-task-handler"
                  value={taskHandler}
                  onChange={(e) => setTaskHandler(e.target.value)}
                  placeholder="Registered worker handler name"
                  required
                />
                <p className="mt-1 text-sm text-muted-foreground">Must match a handler registered by a worker.</p>
              </div>
              <div className="flex justify-end gap-2 pt-4">
                <Button type="button" variant="outline" onClick={() => setShowCreateModal(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={createWorkflow.isPending || projectsLoading || projects.length === 0}>
                  {createWorkflow.isPending ? "Creating..." : "Create"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}