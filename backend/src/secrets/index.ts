// The notifier credentials: from environment variables locally, from SSM Parameter Store
// SecureStrings in Lambda.

export {
  createEnvSecrets,
  loadSsmSecrets,
  MissingSecretError,
  NOTIFIER_SECRETS,
  secretEnvName,
  secretKeysFor,
  type SecretKey,
  type Secrets,
  type SsmSecretsDeps,
} from './secrets.ts'
