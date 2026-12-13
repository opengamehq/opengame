import {test} from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import {workshop} from './workshop.mjs'
import {createCast} from './figure.mjs'
import {induction} from './pickup.mjs'
import {building,tower,mast,bench,rail,pipe,pump,rack,overhead,lamp} from './street.mjs'
import {climate,foliage,spill} from './climate.mjs'
import {random,pattern} from './weather.mjs'

// This canvas stand-in exercises mesh construction, not rendering quality.
const nothing=()=>{}
function make(){
  const g=new Proxy({
    createImageData:(w,h)=>({data:new Uint8ClampedArray(4*w*h)}),
    createLinearGradient:()=>({addColorStop:nothing}),createRadialGradient:()=>({addColorStop:nothing})
  },{get:(o,key)=>o[key]??nothing})
  return {getContext:()=>g}
}
function finite(root){
  root.updateMatrixWorld(true)
  root.traverse(mesh=>{
    assert.ok(mesh.matrixWorld.elements.every(Number.isFinite))
    const g=mesh.geometry
    if(!g)return
    const n=g.attributes.position.count
    for(const a of Object.values(g.attributes)){
      assert.ok(a.array.every(Number.isFinite))
      assert.equal(a.count,n)
    }
    if(g.index)assert.ok(g.index.array.every(i=>i<n))
  })
}
test('all four workers fit a doorway and hold valid poses',()=>{
  const cast=createCast(T,{map:null})
  for(let i=0;i<4;i++){
    const a=cast.actor({variant:i,hat:0xf6b928})
    finite(a.root)
    const bounds=new T.Box3().setFromObject(a.root)
    assert.ok(bounds.max.y>1.65&&bounds.max.y<1.93)
    assert.ok(Math.abs(bounds.min.y)<.015)
    a.pose({time:1.7,distance:4.5,speed:4,react:.6,turn:.3})
    finite(a.root)
  }
  cast.dispose()
})
test('moving meter keeps both wrists fitted and gauge inside the frame',()=>{
  const kit=workshop(T,{plates:{},make})
  const cast=createCast(T,{map:null}),device=induction(T,kit,cast)
  const {camera,hands}=device
  let clears=0,draws=0
  const renderer={autoClear:true,clearDepth(){clears++},render(scene){
    assert.equal(this.autoClear,false);scene.updateMatrixWorld(true);draws++
  }}
  finite(device.scene)
  for(let i=0;i<90;i++){
    device.draw(renderer,{time:i/60,distance:i*.035,speed:3,load:i%2,kick:i%3/2,react:i%5/4})
    assert.equal(renderer.autoClear,true)
    for(const {forearm,hand,contact} of hands.limbs){
      const cuff=new T.Vector3(0,-.255,0).applyMatrix4(forearm.matrixWorld)
      const target=contact.clone().applyMatrix4(hands.socket.matrixWorld)
      assert.ok(cuff.distanceTo(target)<1e-5)
      assert.ok(hand.position.distanceTo(target)<1e-5)
    }
    const dial=new T.Vector3(0,.12,.019).applyMatrix4(hands.socket.matrixWorld).project(camera)
    assert.ok(dial.x>0&&dial.x<.91&&dial.y<0&&dial.y>-.81)
  }
  assert.equal(clears,90);assert.equal(draws,90)
  kit.dispose();cast.dispose()
})
test('street, terrain and spill sheets share a valid world transform',()=>{
  const scene=new T.Scene(),kit=workshop(T,{plates:{},make}),sky=climate(T,{make})
  sky.set(scene,{dir:[-1,2,1]})
  const falls=spill(T,sky)
  falls.add(scene,-9,3,-5,Math.PI/2)
  const b=kit.batch()
  building(b,2,-8,12,12,'brick',0xb69262)
  mast(b,4,-2);bench(b,3,-5);tower(b,-7,0,-31,5,20,true)
  pipe(b,-4,1,-7,6);rail(b,3,-3,4);pump(b,-2,1,-3,1)
  rack(b,5,4,0,1,'reactor');overhead(b,0,6,3,12);lamp(b,1,4,-7,2)
  const green=foliage(kit);green.tree(b,-4,0,-5);green.grass(b,2,0,-3)
  b.face(0,3,-7,2,.45,kit.sign('SOUTH'))
  const m=b.finish(scene)
  finite(scene)
  assert.ok(m.children.length<23)
  let disposed=0
  m.traverse(o=>o.geometry?.addEventListener('dispose',()=>disposed++))
  kit.clear()
  assert.equal(disposed,m.children.length)
  kit.dispose();sky.dispose();falls.dispose()
})
test('weather generation is deterministic and repeats at plate boundaries',()=>{
  const a=random(9),b=random(9),n=pattern(2)
  for(let i=0;i<20;i++){
    assert.equal(a(),b())
    assert.equal(n(i,2,8,64),n(i+512,2,8,64))
  }
})

import {tubeUV} from './tube.mjs'
test('glass keeps the centre, bows the rim and maps pointers consistently',()=>{
 const [u,v]=tubeUV(.5,.5)
 if(u!==.5||v!==.5)throw Error('optical centre')
 for(let j=0;j<=20;j++){
   let prev=-1
   for(let i=0;i<=20;i++){
     const [x,y]=tubeUV(i/20,j/20),[a,b]=tubeUV(1-i/20,1-j/20)
     if(!(x>prev&&Math.abs(x+a-1)<1e-6&&Math.abs(y+b-1)<1e-6))throw Error('orientation')
     prev=x
   }
 }
 if(tubeUV(.95,.95)[0]<=tubeUV(.95,.5)[0])throw Error('bow')
})
test('default weathered plates use the supplied canvas factory without a DOM',()=>{
  let calls=0
  const kit=workshop(T,{make:()=>{calls++;return make()}})
  assert.ok(calls>0)
  assert.equal(calls,Object.keys(kit.plates).length)
  kit.dispose()
})
