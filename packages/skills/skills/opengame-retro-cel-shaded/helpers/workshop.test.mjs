import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { celStudio } from './ink.mjs'
import { courier, wingmate } from './cast.mjs'
import { coast, hours, lightFor, seeded, surf } from './coast.mjs'
import { cottage, crag, mill, palm, skiff } from './harbor.mjs'
import { measure, ppm } from './proof.mjs'

// CPU-only layout tests. GPU captures remain necessary for the drawing and light.
function canvas(){
 const ctx=new Proxy({}, {get:()=>()=>{}})
 return {getContext:()=>ctx}
}
function validate(root){
 root.updateMatrixWorld(true)
 let geometries=0
 root.traverse(o=>{
  assert.ok(o.matrixWorld.elements.every(Number.isFinite))
  if(!o.geometry)return
  geometries++
  const g=o.geometry
  for(const attr of Object.values(g.attributes))assert.ok(attr.array.every(Number.isFinite))
  const n=g.attributes.position.count
  if(g.index)assert.ok(g.index.array.every(i=>i<n))
  if(g.attributes.normal)assert.equal(g.attributes.normal.count,n)
  if(g.attributes.color)assert.equal(g.attributes.color.count,n)
 })
 assert.ok(geometries>0)
}

test('editable silhouette batches survive tangent changes, flat normals and taper',()=>{
 const s=celStudio(T),b=s.batch()
 b.sweep([[0,0,0,.2],[1,0,0,.08],[1,1,0,.35],[1,2,1,.06]],0x237799)
 b.rod([1,1,1],[0,-.5,1],.024,.016,0xf4c981)
 b.sphere([0,0,0],[.8,.3,.2],0x1588aa,13,9,[.3,0,.2])
 b.block([.4,.2,-.7],[1,1.2,.6],0xeff5de)
 b.hoop([.5,.5,0],.3,.022,0xff6542,[1,0,0])
 const item=b.bake(null,true)
 assert.equal(item.children[0].geometry,item.geometry)
 assert.equal(item.children[0].material.side,T.BackSide)
 validate(item)
})
test('faces, hands and companion retain finite transforms through expressions and changes of stance',()=>{
 const previous=globalThis.Path2D
 globalThis.Path2D=class {}
 try {
  const s=celStudio(T),lead=courier(s,{canvas}),guide=wingmate(s)
  const initial=new T.Box3().setFromObject(lead.root)
  assert.ok(initial.min.y<.03&&initial.min.y>-.03)
  assert.ok(initial.max.y>1.95&&initial.max.y<2.4)
  const front=lead.head.children.find(o=>o.material?.map)
  assert.ok(front.material.depthTest)
  for(let i=0;i<85;i++){
   const t=i*.07
   lead.pose({time:t,look:Math.sin(t),distance:i*.13,run:t<2?1:0,wave:t>3?1:0,cast:i%3===0?1:0,hurt:t>4?1:0,talk:Math.abs(Math.sin(t))})
   guide.pose(t);lead.root.updateMatrixWorld(true)
   for(const limb of lead.limbs){
    assert.ok(limb.elbow.getWorldPosition(new T.Vector3()).distanceTo(limb.shoulder.getWorldPosition(new T.Vector3()))<.231)
   }
  }
  validate(lead.root);validate(guide.root)
 }finally{if(previous===undefined)delete globalThis.Path2D;else globalThis.Path2D=previous}
})
test('shore, sky and moving set pieces use coordinated paints at every hour',()=>{
 for(const hour of Object.keys(hours)){
  const scene=new T.Scene(),studio=celStudio(T,lightFor(hour))
  const sky=coast(T,scene,{hour,canvas})
  const b=studio.batch()
  crag(b,-8,-.35,-18,6,5.5,37)
  cottage(b,8,4,-16,1)
  palm(b,-10,5.15,-18,1.2,2.5)
  b.bake(scene);surf(studio,-8,-18,7.3).bake(scene)
  const rotor=mill(studio,scene,-6,5.15,-18,.84)
  const craft=skiff(studio);scene.add(craft.root)
  rotor.rotation.z=.64;craft.wing.rotation.y=-.26
  const c=new T.PerspectiveCamera(45,4/3,.06,465)
  c.position.set(40,2,9);sky(6,c)
  const water=scene.children.find(o=>o.geometry?.type==='PlaneGeometry')
  assert.ok(water.position.distanceTo(c.position)<3.1)
  assert.equal(water.material.uniforms.palette.value[2].getHex(),studio.uniforms.mist.value.getHex())
  validate(scene)
 }
 const a=seeded(90),b=seeded(90)
 for(let i=0;i<100;i++)assert.equal(a(),b())
})
test('matched imagery reports plane and edge changes separately',()=>{
 const plain=new Uint8Array(12)
 const a=measure({width:2,height:2,data:plain})
 assert.equal(a.dark,1);assert.equal(a.flat,1);assert.equal(a.edges,0)
 const b=measure({width:2,height:2,data:plain.fill(255,9)})
 assert.equal(b.highlights,.25);assert.equal(b.flat,0);assert.equal(b.edges,1)
 const c=measure({width:2,height:2,data:new Uint8Array(16).fill(255)},[1,1,1,1])
 assert.equal(c.highlights,1);assert.equal(c.chroma,0)
 assert.throws(()=>measure({width:1,height:2,data:plain}),/RGB/)
 assert.throws(()=>measure({width:2,height:2,data:plain},[0,0,2,3]),/Crop/)
})
test('PPM reader preserves a whitespace-valued first channel and rejects truncation',()=>{
 const raw=Buffer.concat([Buffer.from('P6\n# shade\n1 1\n255\n'),Buffer.from([10,32,255])])
 assert.deepEqual(Array.from(ppm(raw).data),[10,32,255])
 assert.throws(()=>ppm(raw.subarray(0,-1)),/length/)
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
