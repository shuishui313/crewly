import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isBlockedIp } from '../src/tools.ts'

test('blocks private, loopback, and metadata addresses', () => {
  assert.equal(isBlockedIp('127.0.0.1'), true)
  assert.equal(isBlockedIp('10.1.2.3'), true)
  assert.equal(isBlockedIp('172.16.5.5'), true)
  assert.equal(isBlockedIp('192.168.0.10'), true)
  assert.equal(isBlockedIp('169.254.169.254'), true)
  assert.equal(isBlockedIp('::1'), true)
  assert.equal(isBlockedIp('8.8.8.8'), false)
  assert.equal(isBlockedIp('1.1.1.1'), false)
  assert.equal(isBlockedIp('172.32.0.1'), false)
})
