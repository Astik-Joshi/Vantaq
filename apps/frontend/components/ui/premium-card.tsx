"use client"

import * as React from "react"
import { cn } from "@/libs/utils"

interface PremiumCardProps extends React.HTMLAttributes<HTMLDivElement> {
  elevation?: "default" | "sm" | "md" | "lg" | "xl"
  hoverable?: boolean
}

const PremiumCard = React.forwardRef<HTMLDivElement, PremiumCardProps>(
  ({ className, elevation = "default", hoverable = false, ...props }, ref) => {
    const elevationClasses = {
      default: "border border-card-border shadow-sm",
      sm: "border border-card-border shadow-sm hover:shadow-md transition-shadow duration-200",
      md: "border border-card-border shadow-md hover:shadow-lg transition-shadow duration-200",
      lg: "border border-card-border shadow-lg hover:shadow-xl transition-shadow duration-200",
      xl: "border border-card-border shadow-xl hover:shadow-2xl transition-shadow duration-200",
    }

    return (
      <div
        ref={ref}
        className={cn(
          "flex flex-col rounded-xl bg-card text-card-foreground",
          "focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2",
          "overflow-hidden",
          elevationClasses[elevation],
          hoverable && "hover:shadow-md transition-shadow duration-200",
          className
        )}
        {...props}
      />
    )
  }
)
PremiumCard.displayName = "PremiumCard"

const PremiumCardHeader = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn("flex flex-col space-y-1.5 p-6 pb-0 [&:last-child]:pb-0", className)}
    {...props}
  />
))
PremiumCardHeader.displayName = "PremiumCardHeader"

const PremiumCardTitle = React.forwardRef<
  HTMLParagraphElement,
  React.HTMLAttributes<HTMLHeadingElement>
>(({ className, ...props }, ref) => (
  <h3
    ref={ref}
    className={cn(
      "text-2xl font-bold leading-none tracking-tight text-foreground",
      className
    )}
    {...props}
  />
))
PremiumCardTitle.displayName = "PremiumCardTitle"

const PremiumCardDescription = React.forwardRef<
  HTMLParagraphElement,
  React.HTMLAttributes<HTMLParagraphElement>
>(({ className, ...props }, ref) => (
  <p
    ref={ref}
    className={cn("text-sm text-muted-foreground", className)}
    {...props}
  />
))
PremiumCardDescription.displayName = "PremiumCardDescription"

const PremiumCardContent = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div ref={ref} className={cn("p-6 pt-0", className)} {...props} />
))
PremiumCardContent.displayName = "PremiumCardContent"

const PremiumCardFooter = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn("flex items-center p-6 pt-0", className)}
    {...props}
  />
))
PremiumCardFooter.displayName = "PremiumCardFooter"

export {
  PremiumCard,
  PremiumCardHeader,
  PremiumCardTitle,
  PremiumCardDescription,
  PremiumCardContent,
  PremiumCardFooter,
}