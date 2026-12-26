"use client"

import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/libs/utils"

const textareaVariants = cva(
  "flex w-full rounded-md border bg-background px-3 py-2 text-sm transition-all duration-150 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 resize-y",
  {
    variants: {
      variant: {
        default:
          "border-border bg-background text-foreground shadow-sm placeholder:text-muted-foreground focus:border-ring focus:shadow-sm",
        destructive:
          "border-destructive bg-destructive/5 text-destructive placeholder:text-destructive/70 focus:border-destructive focus:ring-destructive focus:shadow-sm",
        ghost:
          "border-transparent bg-muted text-foreground shadow-xs placeholder:text-muted-foreground focus:border-ring focus:ring-ring focus:shadow-sm",
      },
      size: {
        sm: "min-h-[80px] px-2.5 py-1.5 text-xs",
        default: "min-h-[100px] px-3 py-2 text-sm",
        lg: "min-h-[150px] px-4 py-3 text-base",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

export interface PremiumTextareaProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement>,
    VariantProps<typeof textareaVariants> {
  label?: string
  description?: string
  error?: string
  required?: boolean
}

const PremiumTextarea = React.forwardRef<
  HTMLTextAreaElement,
  PremiumTextareaProps
>(({ className, variant, size, label, description, error, required, ...props }, ref) => {
  return (
    <div className="flex flex-col gap-1.5">
      {label && (
        <label className="flex items-center gap-1 text-sm font-medium">
          {label}
          {required && <span className="text-destructive">*</span>}
        </label>
      )}
      <textarea
        ref={ref}
        className={cn(
          textareaVariants({ variant, size, className }),
          error && "border-destructive focus:border-destructive focus:ring-destructive"
        )}
        aria-invalid={error ? "true" : undefined}
        aria-describedby={error ? props.id : description ? `${props.id}-description` : undefined}
        {...props}
      />
      {description && !error && (
        <p id={props.id ? `${props.id}-description` : undefined} className="text-xs text-muted-foreground">
          {description}
        </p>
      )}
      {error && (
        <p id={props.id ? `${props.id}-error` : undefined} className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
})
PremiumTextarea.displayName = "PremiumTextarea"

export { PremiumTextarea }