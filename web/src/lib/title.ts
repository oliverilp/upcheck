import { DEFAULT_SITE_TITLE } from '@/lib/site'

/** "Website · Example Status", or just the site title. */
export function pageTitle(part?: string, siteTitle: string = DEFAULT_SITE_TITLE): string {
  return part ? `${part} · ${siteTitle}` : siteTitle
}
