import { useRouter, type ErrorComponentProps } from '@tanstack/react-router'
import { TriangleAlertIcon } from 'lucide-react'

import { Alert, AlertAction, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'

export function RouteError({ error }: ErrorComponentProps) {
  const router = useRouter()
  const message = error instanceof Error ? error.message : 'Unexpected error'

  return (
    <Alert variant="destructive" className="my-6">
      <TriangleAlertIcon aria-hidden="true" />
      <AlertTitle>This page couldn't be shown</AlertTitle>
      <AlertDescription>{message}</AlertDescription>
      <AlertAction>
        <Button variant="outline" size="sm" onClick={() => void router.invalidate()}>
          Retry
        </Button>
      </AlertAction>
    </Alert>
  )
}
