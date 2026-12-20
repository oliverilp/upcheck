import { chmod, mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { randomBytes } from 'node:crypto'

import { wrapError } from '../common/errors.ts'
import type { Publisher } from './publisher.ts'

/**
 * Writes status.json to a local file that Vite serves in development. It writes a temporary file
 * and renames it over the old one, so a reader never sees half a file.
 */
export class FilePublisher implements Publisher {
  constructor(private readonly path: string) {}

  async publish(statusJson: string): Promise<void> {
    const dir = dirname(this.path)
    await mkdir(dir, { recursive: true }).catch((error: unknown) => {
      throw wrapError(`create ${dir}`, error)
    })
    const temp = join(
      dir,
      `.${basename(this.path, '.json')}-${randomBytes(6).toString('hex')}.json`,
    )
    try {
      await writeFile(temp, statusJson).catch((error: unknown) => {
        throw wrapError(`write ${temp}`, error)
      })
      await chmod(temp, 0o644).catch((error: unknown) => {
        throw wrapError(`chmod ${temp}`, error)
      })
      await rename(temp, this.path).catch((error: unknown) => {
        throw wrapError(`replace ${this.path}`, error)
      })
    } finally {
      await rm(temp, { force: true }) // nothing left after a successful rename
    }
  }
}
