import assert from 'node:assert/strict'
import { test } from 'node:test'
import { evalExpression, formatNumber } from '../src/tools.ts'

test('calculator respects precedence and parentheses', () => {
  assert.equal(formatNumber(evalExpression('12*8')), '96')
  assert.equal(formatNumber(evalExpression('(2+3)*4')), '20')
  assert.equal(formatNumber(evalExpression('10-3-2')), '5')
  assert.throws(() => evalExpression('1/0'), /division by zero/)
  assert.throws(() => evalExpression('2+'), /expected number|trailing/)
})
