import test from 'node:test'
import assert from 'node:assert/strict'
import { pushOut, crossed } from './contact.mjs'

test('slide past either post without walking through the beam', () => {
  const a = {x:-1.5,z:0}, b = {x:1.5,z:0}
  for (const x of [-1.5, 0, 1.5]) for (const sign of [-1,1]) {
    let p = {x,z:4*sign}
    for (let i=0; i<60; i++) {
      const q = {x,z:p.z-.19*sign}
      pushOut(q,p,a,b,1.25)
      assert.ok(q.z*sign >= 1.25)
      p=q
    }
  }
  const point = {x:1.8,z:.4}
  assert.ok(pushOut(point,point,a,b,1))
  assert.ok(Math.abs(Math.hypot(point.x-b.x,point.z-b.z)-1)<1e-6)
})

test('centreline correction works on rotated beams and single posts', () => {
  const a={x:0,z:0}, b={x:0,z:2}, p={x:0,z:1}
  pushOut(p,{x:-.1,z:1},a,b,1)
  assert.deepEqual(p,{x:-1,z:1})
  const q={...a}
  pushOut(q,q,a,a,1)
  assert.deepEqual(q,{x:0,z:1})
})

test('a travelling crest reaches close and distant bodies exactly once per cast', () => {
  for (const step of [.25, .5, 2.5]) {
    const contacts = new Map()
    for (let r=0; r<12; r+=step) {
      const tip=Math.min(12,r+step)
      for (const d of [1.5,7,10,12,15]) {
        if (!contacts.has(d) && crossed(r,tip,d,.3)) contacts.set(d,tip)
      }
    }
    assert.deepEqual([...contacts.keys()],[1.5,7,10,12])
    assert.ok(contacts.get(10)>=9.7)
  }
})

test('roundoff on a diagonal centreline keeps the previous side', () => {
  const a={x:0,z:0}, b={x:3,z:1}, p={x:3*.3,z:.3}
  assert.ok(pushOut(p,{x:-.1,z:3.3},a,b,1))
  assert.ok(Math.abs((3*p.z-p.x)/Math.sqrt(10)-1)<1e-9)
})
