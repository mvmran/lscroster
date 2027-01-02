import { assertEquals } from 'jsr:@std/assert@1'
import { retryMinutes } from './removals.ts'

Deno.test('a failed cancellation waits longer each time, up to six hours', () => {
  assertEquals([1, 2, 3, 7, 20].map(retryMinutes), [5, 10, 20, 320, 360])
})
