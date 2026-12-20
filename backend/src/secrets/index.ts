// The notifier credentials: from environment variables locally, from SSM Parameter Store
// SecureStrings in Lambda (read once per cold start).

export {
  createEnvSecrets,
  loadSsmSecrets,
  MissingSecretError,
  secretEnvName,
  secretKeysFor,
  type SecretKey,
  type Secrets,
  type SsmSecretsDeps,
} from './secrets.ts'
