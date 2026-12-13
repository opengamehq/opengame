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

test('a ferry cannot slide a stationary rider through a wall on either axis',()=>{
  for(const axis of ['x','d'])for(const sign of [-1,1]){
    const cross=axis==='x'?'d':'x'
    const wall={x:0,d:0,y:0,h:3,w:8,l:8,[axis]:sign,[axis==='x'?'w':'l']:.06}
    const deck={...ground,['d'+axis]:4*sign,['d'+cross]:.5}
    const rider=body(0,0)
    advance(rider,dt,[wall],[deck])
    carry(rider)
    const hits=[]
    advance(rider,dt,[wall],[deck],{hit:(b,v,k)=>{hits.push([b,v,k])}})
    assert.ok(Math.abs(rider[axis]-sign*.64)<1e-6)
    assert.ok(Math.abs(rider[cross]-.5)<1e-6)
    assert.deepEqual(hits,[[wall,4/dt,axis]])
    assert.equal(rider['v'+axis],0)
    advance(rider,dt,[],[deck])
    assert.ok(Math.abs(rider[axis]-sign*.64)<1e-6)
  }
})

test('an open gate or a pass-through callback allows deck motion',()=>{
  for(const open of [true,false]){
    const rider=body(0,0),deck={...ground,dd:5}
    advance(rider,dt,[],[deck])
    carry(rider)
    advance(rider,dt,[{...box,open}],[deck],{hit:()=>!open})
    assert.ok(Math.abs(rider.d-5)<1e-6)
  }
})

test('a lift cannot push a rider into a low ceiling or snap it back up',()=>{
  const rider=body(0,0),deck={...ground,dy:.1}
  const roof={...ground,y:1.82,h:.2}
  advance(rider,dt,[roof],[deck])
  deck.y+=deck.dy
  carry(rider)
  advance(rider,dt,[roof],[deck])
  assert.ok(rider.y+rider.h<=roof.y+1e-6)
})

test('a rider can step away after contact and a descending lift leaves cargo on a floor',()=>{
  const rider=body(0,0),deck={...ground,dd:4}
  advance(rider,dt,[],[deck])
  rider.vd=-3
  carry(rider)
  advance(rider,dt,[box],[deck])
  assert.ok(Math.abs(rider.d-(3-.06-rider.r-3*dt))<1e-6)
  assert.equal(rider.vd,-3)
  const cargo=body(0,0,3,.3,.5),lift={...ground,y:3,dy:-5}
  advance(cargo,dt,[],[lift,ground])
  lift.y+=lift.dy
  carry(cargo)
  advance(cargo,dt,[],[lift,ground])
  assert.equal(cargo.ride,ground)
  assert.equal(cargo.y,0)
})
