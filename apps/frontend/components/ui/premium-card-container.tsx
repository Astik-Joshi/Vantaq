"use client"

import * as React from "react"
import { cn } from "@/libs/utils"

interface PremiumCardContainerProps {
  title?: string
  description?: string
  action?: React.ReactNode
  children: React.ReactNode
  className?: string
  header?: React.ReactNode
  footer?: React.ReactNode
}

const PremiumCardContainer = React.forwardRef<
  HTMLDivElement,
  PremiumCardContainerProps
>(({ className, title, description, action, header, footer, children, ...props }, ref) => {
  return (
    <div
      ref={ref}
      className={cn(
        "flex flex-col gap-4 rounded-xl border bg-card p-6 shadow",
        className
      )}
      {...props}
    >
      {(title || description || action) && (
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
          <div className="flex flex-col gap-1">
            {title && <h2 className="text-2xl font-bold tracking-tight text-foreground">{title}</h2>}
            {description && (
              <p className="text-sm text-muted-foreground">{description}</p>
            )}
          </div>
          {action && <div className="flex items-center gap-2">{action}</div>}
        </div>
      )}
      {header && <header className="flex flex-col gap-2">{header}</header>}
      <main>{children}</main>
      {footer && <footer className="flex items-center justify-between pt-4 border-t border-border">{footer}</footer>}
    </div>
  )
})
PremiumCardContainer.displayName = "PremiumCardContainer"

// Grid container for multiple cards
interface PremiumGridProps {
  children: React.ReactNode
  className?: string
  columns?: 1 | 2 | 3 | 4
  gap?: "sm" | "default" | "lg" | "xl"
}

const PremiumGrid = React.forwardRef<
  HTMLDivElement,
  PremiumGridProps
>(({ className, columns = 1, gap = "default", children, ...props }, ref) => {
  const gapClasses = {
    sm: "gap-3",
    default: "gap-4",
    lg: "gap-6",
    xl: "gap-8",
  }

  const columnClasses = {
    1: "grid-cols-1",
    2: "grid-cols-1 md:grid-cols-2",
    3: "grid-cols-1 md:grid-cols-2 lg:grid-cols-3",
    4: "grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4",
  }

  return (
    <div
      ref={ref}
      className={cn(
        "grid",
        columnClasses[columns],
        gapClasses[gap],
        className
      )}
      {...props}
    >
      {children}
    </div>
  )
})
PremiumGrid.displayName = "PremiumGrid"

// Section container for page sections
interface PremiumSectionProps {
  title?: string
  description?: string
  children: React.ReactNode
  className?: string
  fullWidth?: boolean
}

const PremiumSection = React.forwardRef<
  HTMLDivElement,
  PremiumSectionProps
>(({ className, title, description, fullWidth, children, ...props }, ref) => {
  return (
    <section
      ref={ref}
      className={cn(
        "flex flex-col gap-4",
        !fullWidth && "max-w-7xl mx-auto px-4 sm:px-6 lg:px-8",
        className
      )}
      {...props}
    >
      {(title || description) && (
        <div className="flex flex-col gap-1">
          {title && <h2 className="text-2xl font-bold tracking-tight text-foreground">{title}</h2>}
          {description && <p className="text-sm text-muted-foreground">{description}</p>}
        </div>
      )}
      {children}
    </section>
  )
})
PremiumSection.displayName = "PremiumSection"

export { PremiumCardContainer, PremiumGrid, PremiumSection }
export type { PremiumCardContainerProps, PremiumGridProps, PremiumSectionProps }