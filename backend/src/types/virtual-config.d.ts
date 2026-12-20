// The validated config.yaml, embedded by build/embed-config.ts at build time.
declare module 'virtual:upcheck-config' {
  const config: import('../config/index.ts').Config
  export default config
}
