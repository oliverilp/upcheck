import { Link } from '@tanstack/react-router'
import { CompassIcon } from 'lucide-react'
import type { ReactNode } from 'react'

import { buttonVariants } from '@/components/ui/button'
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
} from '@/components/ui/empty'

interface NotFoundProps {
  title?: string
  children?: ReactNode
}

export function NotFound({ title = 'Page not found', children }: NotFoundProps) {
  return (
    <Empty className="py-16">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <CompassIcon aria-hidden="true" />
        </EmptyMedia>
        <h1 className="text-lg font-semibold tracking-tight">{title}</h1>
        <EmptyDescription>
          {children ?? "There's nothing at this address. It may have moved, or never existed."}
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Link to="/" className={buttonVariants({ variant: 'outline' })}>
          Back to overview
        </Link>
      </EmptyContent>
    </Empty>
  )
}
