import {test} from 'node:test'
import assert from 'node:assert/strict'
import {body,steer,advance,tether,visible,carry} from './motion.mjs'
const dt=1/60
const ground={x:0,d:0,y:0,w:20,l:20}
const box={x:0,d:3,y:0,h:3,w:8,l:.12}
test('thin obstacles stop a fast throw and block grabs until removed',()=>{
  const q=body(0,0,1,.12,.34)
  q.vd=470
  const events=[]
  advance(q,dt,[box],[ground],{hit:(_,v,axis)=>{events.push([v,axis])}})
  assert.ok(Math.abs(q.d-2.82)<1e-5)
  assert.deepEqual(events,[[470,'d']])
  const a={x:0,d:1,y:1},b={x:0,d:5,y:2}
  assert.equal(visible(a,b,[box]),false)
  assert.equal(visible(a,b,[{...box,open:true}]),true)
  assert.equal(visible(a,{x:0,d:1,y:3},[box]),true)
  assert.equal(visible({x:0,d:1,y:3.2},{x:0,d:5,y:3.2},[box]),true)
})
test('support motion carries a standing passenger and stops after takeoff',()=>{
  const a=Object.assign(body(0,0),{yaw:0})
  const deck={...ground,dx:.05,dd:.082,dy:.02}
  advance(a,dt,[],[deck])
  for(let i=0;i<40;i++){
    deck.x+=deck.dx;deck.d+=deck.dd;deck.y+=deck.dy
    carry(a)
    advance(a,dt,[],[deck])
    assert.equal(a.y,deck.y)
    assert.equal(a.d,deck.d)
    assert.equal(a.x,deck.x)
  }
  assert.ok(steer(a,dt,{x:0,y:0,hit:{jump:true}},4))
  advance(a,dt,[],[deck])
  const before=a.d
  carry(a)
  assert.equal(a.d,before)
  assert.ok(a.y>deck.y)
})
test('cargo settles smoothly and responds to an opposing force',()=>{
  const light=body(0,1,.5),heavy={...light,mass:4}
  for(let i=0;i<130;i++){
    for(const q of [light,heavy]){
      tether(q,{x:.4,d:4,y:1},dt)
      advance(q,dt,[],[ground],{gravity:0})
    }
    if(i===10)assert.ok(light.d>heavy.d)
  }
  for(const q of [light,heavy]){
    assert.ok(Math.abs(q.d-4)<.002)
    for(let i=0;i<60;i++)advance(q,dt,[],[ground])
    assert.equal(q.y,0)
    assert.equal(q.grounded,true)
  }
})
test('diagonal movement does not gain energy and floor contacts remain stable',()=>{
  const p=Object.assign(body(0,0),{yaw:.31})
  for(let i=0;i<50;i++){
    steer(p,dt,{x:1,y:1,hit:{}},4)
    advance(p,dt,[],[ground])
    assert.ok(Math.hypot(p.vx,p.vd)<=4.00001)
    assert.equal(p.y,0)
  }
})
