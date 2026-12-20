// The validated config.yaml, embedded by build/embed-config.ts at build time: whole for the
// checker, only the endpoint ids for the API.
declare module 'virtual:upcheck-config' {
  const config: import('../config/index.ts').Config
  export default config
}

declare module 'virtual:upcheck-endpoint-ids' {
  const endpointIds: readonly string[]
  export default endpointIds
}
