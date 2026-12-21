"use client"

import { useTheme } from "next-themes"
import { Toaster as Sonner, type ToasterProps } from "sonner"
import { CircleCheckIcon, InfoIcon, TriangleAlertIcon, OctagonXIcon, Loader2Icon } from "lucide-react"

const Toaster = ({ ...props }: ToasterProps) => {
  // Follows the app theme (next-themes), light until it resolves.
  const { resolvedTheme } = useTheme()
  const theme = resolvedTheme ?? "light"

  return (
    <Sonner
      theme={theme as ToasterProps["theme"]}
      className="toaster group"
      icons={{
        success: (
          <CircleCheckIcon className="size-4" />
        ),
        info: (
          <InfoIcon className="size-4" />
        ),
        warning: (
          <TriangleAlertIcon className="size-4" />
        ),
        error: (
          <OctagonXIcon className="size-4" />
        ),
        loading: (
          <Loader2Icon className="size-4 animate-spin" />
        ),
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius)",
        } as React.CSSProperties
      }
      toastOptions={{
        classNames: {
          toast: "cn-toast",
          // Use the app's own colours: the toast library's dark-mode greys are unreadable on a light popover.
          title: "!text-popover-foreground",
          description: "!text-muted-foreground",
          icon: "!text-popover-foreground",
        },
      }}
      // Toasts stay clear of the assistant: beside its dock on wide screens, above its input on phones, where it fills the screen.
      offset={props.dir === "rtl" ? { left: "calc(var(--assistant-dock, 0px) + 24px)" } : { right: "calc(var(--assistant-dock, 0px) + 24px)" }}
      mobileOffset={{ bottom: "calc(var(--assistant-cover, 0px) + 16px)" }}
      {...props}
    />
  )
}

export { Toaster }
