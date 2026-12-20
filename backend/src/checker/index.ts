// One round of checks, shared by the Lambda handler and the local loop.

export {
  RUN_TIMEOUT_MS,
  runChecker,
  type CheckerDeps,
  type RunReport,
  type RunResult,
} from './run.ts'
export { buildSnapshot } from './snapshot.ts'
