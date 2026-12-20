import { Module } from '@nestjs/common'

import { ConfigModule } from '../config/config.module.ts'
import { DynamoDbModule } from '../aws/dynamodb.module.ts'
import { StoreModule } from '../store/store.module.ts'
import { DevSetupService } from './dev-setup.service.ts'

/** Local development only: creates the DynamoDB Local table and seeds fake history. */
@Module({
  imports: [ConfigModule, DynamoDbModule, StoreModule],
  providers: [DevSetupService],
})
export class DevSeedModule {}
