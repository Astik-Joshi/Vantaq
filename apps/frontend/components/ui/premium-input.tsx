"use client"

import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/libs/utils"

const inputVariants = cva(
  "flex w-full rounded-lg border bg-background px-3 py-2 text-sm transition-all duration-200 ease-in-out file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50",
  {
    variants: {
      variant: {
        default: "border-border bg-card hover:border-accent",
        elevated: "border-border bg-card shadow-sm hover:shadow-md",
        outline: "border-2 border-border bg-transparent hover:border-accent/50",
        filled: "border-border bg-accent/20 hover:bg-accent/30",
      },
      size: {
        default: "h-10",
        sm: "h-9 px-2.5",
        lg: "h-12",
        xl: "h-14 px-4 text-base",
      },
      state: {
        default: "",
        error: "border-destructive focus-visible:ring-destructive",
        success: "border-green-500 focus-visible:ring-green-500",
        warning: "border-amber-500 focus-visible:ring-amber-500",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
      state: "default",
    },
  }
)

export interface InputProps
  extends VariantProps<typeof inputVariants> {
  label?: string
  error?: string
  helpText?: string
  className?: string
  id?: string
}

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, variant, size, state, label, error, helpText, id, ...props }, ref) => {
    const inputId = id || `input-${Math.random().toString(36).substring(2, 9)}`
    const hasError = !!error

    return (
      <div className="flex flex-col gap-1.5">
        {label && (
          <label
            htmlFor={inputId}
            className={cn(
              "text-sm font-medium leading-none",
              hasError ? "text-destructive" : "text-foreground"
            )}
          >
            {label}
          </label>
        )}
        <input
          ref={ref}
          id={inputId}
          className={cn(inputVariants({ variant, size, state: hasError ? "error" : state }), className)}
          aria-invalid={hasError}
          aria-describedby={hasError ? inputId : undefined}
          {...props}
        />
        {helpText && !hasError && (
          <p className="text-xs text-muted-foreground leading-tight">{helpText}</p>
        )}
        {hasError && (
          <p className="text-xs text-destructive leading-tight" id={`${inputId}-error`}>
            {error}
          </p>
        )}
      </div>
    )
  }
)
Input.displayName = "Input"

export { Input, inputVariants }