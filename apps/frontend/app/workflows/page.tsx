"use client"

import dynamic from "next/dynamic"
import { useState } from "react"

import Sidebar from "@/components/ui/sidebar"
import ProtectedRoute from "@/components/providers/ProtectedRoute"

// Dynamically import workflow components to avoid SSR issues with TanStack Query
const WorkflowList = dynamic(() => import("@/components/workflows/WorkflowList"), { ssr: false })
const WorkflowDetail = dynamic(() => import("@/components/workflows/WorkflowDetail"), { ssr: false })

export default function WorkflowsPage() {
  const [selectedWorkflowId, setSelectedWorkflowId] = useState<string | null>(null)

  const handleWorkflowSelect = (workflowId: string) => {
    setSelectedWorkflowId(workflowId)
  }

  const handleBackToList = () => {
    setSelectedWorkflowId(null)
  }

  return (
    <ProtectedRoute>
    <div className="min-h-screen bg-background font-sans flex flex-col md:flex-row">
      <Sidebar
        projects={[]}
        onProjectSelect={() => {}}
        selectedProject={null}
      />

      <main className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8 overflow-auto">
        <div className="max-w-7xl mx-auto">
          {selectedWorkflowId ? (
            <div className="mb-6">
              <button
                onClick={handleBackToList}
                className="text-sm text-muted-foreground hover:text-foreground flex items-center gap-1 mb-4"
              >
                <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                </svg>
                Back to Workflows
              </button>
              <WorkflowDetail workflowId={selectedWorkflowId} />
            </div>
          ) : (
            <WorkflowList onWorkflowSelect={handleWorkflowSelect} />
          )}
        </div>
      </main>
    </div>
    </ProtectedRoute>
  )
}