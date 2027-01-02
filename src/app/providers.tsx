import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ThemeProvider } from 'next-themes'
import { BrandAccent } from '@/app/brand-accent'
import { Toaster } from '@/components/ui/sonner'
import { UndoStack } from '@/components/undo-stack'
import { AuthProvider } from '@/features/auth/auth-provider'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
})

export function Providers({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider
        attribute="class"
        defaultTheme="system"
        enableSystem
        disableTransitionOnChange
        storageKey="lscroster-theme"
      >
        <AuthProvider>
          <BrandAccent />
          {children}
          <UndoStack />
          {/* Above the Undo messages, which share the corner. */}
          <Toaster
            offset={{ bottom: 'calc(var(--undo-height, 0px) + 24px)' }}
            mobileOffset={{ bottom: 'calc(var(--undo-height, 0px) + 16px)' }}
          />
        </AuthProvider>
      </ThemeProvider>
    </QueryClientProvider>
  )
}
