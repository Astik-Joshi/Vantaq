"use client"

import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/libs/utils"

const cardWrapperVariants = cva(
  "flex flex-col",
  {
    variants: {
      elevation: {
        none: "bg-transparent shadow-none",
        subtle: "bg-background border border-border shadow-sm",
        default: "bg-card border border-border shadow",
        elevated: "bg-card border border-border shadow-lg",
        floated: "bg-card border border-border shadow-xl",
      },
      spacing: {
        none: "",
        sm: "gap-2",
        default: "gap-3",
        lg: "gap-4",
      },
    },
    defaultVariants: {
      elevation: "default",
      spacing: "default",
    },
  }
)

export interface PremiumCardWrapperProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof cardWrapperVariants> {}

const PremiumCardWrapper = React.forwardRef<
  HTMLDivElement,
  PremiumCardWrapperProps
>(({ className, elevation, spacing, children, ...props }, ref) => (
  <div
    ref={ref}
    className={cn(cardWrapperVariants({ elevation, spacing, className }), "rounded-xl")}
    {...props}
  >
    {children}
  </div>
))
PremiumCardWrapper.displayName = "PremiumCardWrapper"

// Header component for card wrappers
interface CardHeaderProps {
  title?: string
  description?: string
  action?: React.ReactNode
  className?: string
  children?: React.ReactNode
}

const CardHeader = React.forwardRef<
  HTMLDivElement,
  CardHeaderProps
>(({ className, title, description, action, children, ...props }, ref) => {
  return (
    <div
      ref={ref}
      className={cn(
        "flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2",
        className!
      )}
      {...props}
    >
      <div className="flex flex-col items-start gap-1">
        {title && <h3 className="text-lg font-semibold tracking-tight text-foreground">{title}</h3>}
        {description && (
          <p className="text-sm text-muted-foreground">{description}</p>
        )}
        {children}
      </div>
      {action && <div className="flex items-center gap-2">{action}</div>}
    </div>
  )
})
CardHeader.displayName = "CardHeader"

// Footer component for card wrappers
const CardFooter = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, children, ...props }, ref) => (
  <div
    ref={ref}
    className={cn("flex items-center justify-between pt-4 border-t border-border", className)}
    {...props}
  >
    {children}
  </div>
))
CardFooter.displayName = "CardFooter"

export { PremiumCardWrapper, CardHeader, CardFooter }