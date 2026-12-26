"use client"

import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/libs/utils"
import { TrendingUp, TrendingDown } from "lucide-react"

const statTileVariants = cva(
  "flex flex-col gap-2 rounded-xl border bg-card p-4 shadow transition-all duration-150 hover:shadow-md",
  {
    variants: {
      variant: {
        default:
          "border-border hover:border-accent",
        elevated:
          "border-border shadow-md hover:shadow-lg",
        clickable:
          "border-border cursor-pointer hover:shadow-lg hover:-translate-y-0.5",
      },
      size: {
        sm: "p-3 text-sm",
        default: "p-4",
        lg: "p-6 text-lg",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

export interface PremiumStatTileProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof statTileVariants> {
  title: string
  value: string | number
  icon?: React.ReactNode
  trend?: "up" | "down" | "neutral"
  change?: number | string
  onClick?: () => void
}

const PremiumStatTile = React.forwardRef<
  HTMLDivElement,
  PremiumStatTileProps
>(({ className, variant, size, title, value, icon, trend, change, onClick, children, ...props }, ref) => {
  return (
    <div
      ref={ref}
      className={cn(statTileVariants({ variant, size }), className, "group")}
      onClick={onClick}
      {...props}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="space-y-1">
          <h3 className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
            {title}
          </h3>
          <div className="text-2xl font-bold text-foreground">
            {value}
          </div>
        </div>
        {icon && (
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-muted/50 text-muted-foreground group-hover:text-foreground transition-colors">
            {icon}
          </div>
        )}
      </div>
      {change && (
        <div className="flex items-center gap-1 text-xs">
          {trend === "up" && (
            <>
              <TrendingUp className="h-3 w-3 text-success" />
              <span className="text-success">{change}</span>
            </>
          )}
          {trend === "down" && (
            <>
              <TrendingDown className="h-3 w-3 text-danger" />
              <span className="text-danger">{change}</span>
            </>
          )}
          {trend === "neutral" && <span className="text-muted-foreground">{change}</span>}
        </div>
      )}
      {children}
    </div>
  )
})
PremiumStatTile.displayName = "PremiumStatTile"

// Progress tile for visual metrics
interface PremiumProgressTileProps extends PremiumStatTileProps {
  progress: number
  max?: number
  showProgress?: boolean
}

const PremiumProgressTile = React.forwardRef<
  HTMLDivElement,
  PremiumProgressTileProps
>(({
  className,
  variant,
  size,
  title,
  value,
  icon,
  trend,
  change,
  progress: progressValue,
  max = 100,
  showProgress = true,
  onClick,
  children,
  ...props
}: PremiumProgressTileProps, ref) => {
  const percentage = Math.min(100, (progressValue / max) * 100)

  return (
    <div
      ref={ref}
      className={cn(statTileVariants({ variant, size }), className, "group")}
      onClick={onClick}
      {...props}
    >
      <div className="space-y-2">
        <div className="flex items-start justify-between gap-2">
          <h3 className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
            {title}
          </h3>
          {icon && (
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-muted/50 text-muted-foreground group-hover:text-foreground transition-colors">
              {icon}
            </div>
          )}
        </div>
        <div className="text-2xl font-bold text-foreground">
          {value}
        </div>
        {showProgress && (
          <div className="relative h-2 w-full overflow-hidden rounded-full bg-muted">
            <div
              className="h-full transition-all duration-300"
              style={{
                width: `${percentage}%`,
                backgroundColor: percentage < 50 ? 'hsl(222.2 84% 95.1%)' : percentage < 80 ? 'hsl(142 71% 45%)' : 'hsl(222.2 84% 95.1%)'
              }}
            />
          </div>
        )}
        {change && (
          <div className="flex items-center gap-1 text-xs">
            {trend === "up" && (
              <>
                <TrendingUp className="h-3 w-3 text-success" />
                <span className="text-success">{change}</span>
              </>
            )}
            {trend === "down" && (
              <>
                <TrendingDown className="h-3 w-3 text-danger" />
                <span className="text-danger">{change}</span>
              </>
            )}
            {trend === "neutral" && <span className="text-muted-foreground">{change}</span>}
          </div>
        )}
      </div>
      {children}
    </div>
  )
})
PremiumProgressTile.displayName = "PremiumProgressTile"

export { PremiumStatTile, PremiumProgressTile }
export type { PremiumProgressTileProps }