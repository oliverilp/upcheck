import type { SVGProps } from 'react'

/** Placeholder mark: a pulse line in a rounded square. Same drawing as public/favicon.svg. */
export function LogoMark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 32 32" fill="none" aria-hidden="true" focusable="false" {...props}>
      <rect width="32" height="32" rx="8" className="fill-foreground" />
      <path
        d="M5 17h5l3-7 5 13 3-6h6"
        className="stroke-background"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
