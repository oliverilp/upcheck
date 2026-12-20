import { Logger } from '@nestjs/common'

// Tests don't print Nest's log lines (state changes, alerts, start-up messages). A test that is
// about logging spies on Logger.prototype.
Logger.overrideLogger(false)
