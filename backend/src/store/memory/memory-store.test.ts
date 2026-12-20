import { describeStoreBehaviour } from '../testing/store-behaviour.suite.ts'
import { MemoryStore } from './memory-store.ts'

describeStoreBehaviour('MemoryStore', () => new MemoryStore())
