// Modules that the build creates (see build/embedded-config.plugin.ts).

declare module 'virtual:upcheck-config' {
  /** The text of app/config.yaml at build time, or null when the file didn't exist. */
  const configYaml: string | null
  export default configYaml
}
