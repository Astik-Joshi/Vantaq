"use client"

import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/libs/utils"

const badgeVariants = cva(
  "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold transition-all duration-150 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2",
  {
    variants: {
      variant: {
        default:
          "border-transparent bg-primary text-primary-foreground hover:bg-primary/90",
        secondary:
          "border-transparent bg-secondary text-secondary-foreground hover:bg-secondary/80",
        destructive:
          "border-transparent bg-destructive text-destructive-foreground hover:bg-destructive/90",
        outline:
          "border border-border bg-background text-foreground hover:bg-accent hover:text-accent-foreground",
        success:
          "border-transparent bg-[var(--color-success)]/10 text-[var(--color-success)] hover:bg-[var(--color-success)]/20",
        warning:
          "border-transparent bg-[var(--color-warning)]/10 text-[var(--color-warning)] hover:bg-[var(--color-warning)]/20",
        info:
          "border-transparent bg-[var(--color-info)]/10 text-[var(--color-info)] hover:bg-[var(--color-info)]/20",
        muted:
          "border-border bg-muted text-muted-foreground",
        ghost:
          "bg-transparent hover:bg-muted hover:text-foreground",
        pending:
          "border-transparent bg-muted text-muted-foreground",
        critical:
          "border-transparent bg-destructive/10 text-destructive hover:bg-destructive/20",
      },
      size: {
        sm: "px-2 py-0.5 text-xs",
        default: "px-2.5 py-0.5 text-xs",
        lg: "px-3 py-1 text-sm font-medium",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

export interface PremiumBadgeProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {}

// Status badge variant type
type BadgeVariant = "default" | "secondary" | "destructive" | "outline" | "success" | "info" | "warning" | "muted" | "critical"

// Trend badge variant type
type TrendBadgeVariant = "up" | "down" | "neutral"

function PremiumBadge({ className, variant, size, ...props }: PremiumBadgeProps) {
  return (
    <div
      className={cn(
        badgeVariants({ variant, size, className }),
        "select-none"
      )}
      {...props}
    />
  )
}
PremiumBadge.displayName = "PremiumBadge"

// Status badge with semantic colors
interface StatusBadgeProps extends PremiumBadgeProps {
  status: "pending" | "active" | "completed" | "failed" | "canceled" | "retrying"
}

type StatusBadgeVariant = "default" | "secondary" | "success" | "critical" | "muted" | "warning" | "pending"

const statusVariantMap: Record<StatusBadgeProps["status"], StatusBadgeVariant> = {
  pending: "pending",
  active: "default",
  completed: "success",
  failed: "critical",
  canceled: "muted",
  retrying: "warning",
}

function StatusBadge({ status, ...props }: StatusBadgeProps) {
  return (
    <PremiumBadge
      variant={statusVariantMap[status]}
      {...props}
    />
  )
}
StatusBadge.displayName = "StatusBadge"

// Trend badge for showing positive/negative/neutral trends
interface TrendBadgeProps extends PremiumBadgeProps {
  trend: "up" | "down" | "neutral"
}

const trendVariants = cva(
  "border-transparent",
  {
    variants: {
      trend: {
        up: "bg-[var(--color-success)]/10 text-[var(--color-success)]",
        down: "bg-[var(--color-danger)]/10 text-[var(--color-danger)]",
        neutral: "bg-muted text-muted-foreground",
      },
    },
    defaultVariants: {
      trend: "neutral",
    },
  }
)

function TrendBadge({ trend, ...props }: TrendBadgeProps) {
  return (
    <PremiumBadge
      className={cn(trendVariants({ trend }), "hover:shadow-xs")}
      {...props}
    />
  )
}
TrendBadge.displayName = "TrendBadge"

export { PremiumBadge, StatusBadge, TrendBadge }
export type { BadgeVariant, TrendBadgeVariant }
export { PremiumBadge as Badge }