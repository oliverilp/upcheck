import { Module } from '@nestjs/common'

import { HttpProber } from './http-prober.ts'
import { Prober } from './prober.ts'

/** The HTTP checks. */
@Module({
  providers: [{ provide: Prober, useFactory: () => new HttpProber() }],
  exports: [Prober],
})
export class ProbeModule {}
