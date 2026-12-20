export const APP_NAME = 'upcheck'

/** "Jellyfin · upcheck", or just "upcheck". */
export function pageTitle(part?: string): string {
  return part ? `${part} · ${APP_NAME}` : APP_NAME
}
