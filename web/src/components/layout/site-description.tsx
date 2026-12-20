import { useEffect } from 'react'

import { useSite } from '@/lib/site'

/**
 * Replaces the generic meta description from index.html with the deployment's, once
 * status.json has loaded. Renders nothing.
 */
export function SiteDescription() {
  const { data: site } = useSite()
  const value = site?.description

  useEffect(() => {
    if (!value) return
    let meta = document.querySelector<HTMLMetaElement>('meta[name="description"]')
    if (!meta) {
      meta = document.createElement('meta')
      meta.name = 'description'
      document.head.append(meta)
    }
    meta.content = value
  }, [value])

  return null
}
