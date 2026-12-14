import test from 'node:test'
import assert from 'node:assert/strict'
import { mouseButtons } from './buttons.mjs'

test('a quick tap survives exactly one tick during focus', () => {
  const b = mouseButtons()
  b.down(2)
  assert.equal(b.read().secondaryPressed, true)
  b.down(0)
  b.up(0)
  assert.deepEqual(b.read(), {primary:false, secondary:true, primaryPressed:true, secondaryPressed:false})
  assert.equal(b.read().primaryPressed, false)
  b.up(2)
  assert.equal(b.read().secondary, false)
})

test('both release orders, unrelated buttons and lost focus', () => {
  for (const first of [0, 2]) {
    const b = mouseButtons()
    b.down(2)
    b.down(0)
    b.down(1)
    b.up(1)
    const both = b.read()
    assert.ok(both.primary && both.secondary && both.primaryPressed && both.secondaryPressed)
    b.up(first)
    const one = b.read()
    assert.equal(one.primary, first === 2)
    assert.equal(one.secondary, first === 0)
    b.down(first)
    b.reset()
    assert.ok(Object.values(b.read()).every(value => !value))
  }
})
