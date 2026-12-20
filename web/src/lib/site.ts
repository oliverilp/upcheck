import { type QueryClient, useQuery } from '@tanstack/react-query'

import { statusQuery } from '@/api/queries'

/** Shown until status.json has loaded, and when it can't be read. */
export const DEFAULT_SITE_TITLE = 'upcheck'

/**
 * The site's branding (title, description, logo) from status.json. It comes from the
 * deployment's config.yaml at runtime, so one web build serves every deployment.
 */
export function useSite() {
  return useQuery({ ...statusQuery(), select: (status) => status.site })
}

/** The site title from the cached status.json, for route `head` functions. */
export function cachedSiteTitle(queryClient: QueryClient): string {
  return queryClient.getQueryData(statusQuery().queryKey)?.site.title ?? DEFAULT_SITE_TITLE
}
