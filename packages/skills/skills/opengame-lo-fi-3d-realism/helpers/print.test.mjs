import test from 'node:test'
import {strict as assert} from 'node:assert'
import {readFile} from 'node:fs/promises'
import {createPrint} from './print.mjs'
import {createCast} from './figure.mjs'
import {masonry} from './masonry.mjs'
import {shoulder} from './shoulder.mjs'
import {seedStream,field,makePlate,surface} from './plates.mjs'
import {nightCast} from './night.mjs'
import * as T from 'three'

function finite(root){
  root.updateMatrixWorld(true)
  root.traverse(o=>{
    assert(o.matrixWorld.elements.every(Number.isFinite))
    if(!o.isMesh)return
    const geo=o.geometry,n=geo.getAttribute('position').count
    assert(n>2)
    for(const attr of Object.values(geo.attributes)){
      assert.equal(attr.count,n)
      assert(attr.array.every(Number.isFinite))
    }
    if(geo.index)assert(geo.index.array.every(i=>i>=0&&i<n))
  })
}
function recordCanvas(){
  const pixels=(width,height)=>({data:new Uint8ClampedArray(width*height*4)})
  const ctx=new Proxy({
    createLinearGradient:()=>ctx,createRadialGradient:()=>ctx,
    getImageData:(x,y,w,h)=>pixels(w,h),createImageData:pixels
  },{get:(obj,key)=>obj[key]||(()=>{})})
  return {getContext:()=>ctx}
}
function withCanvas(run){
  const previous=globalThis.document
  try{
    globalThis.document={createElement:recordCanvas}
    run()
  }finally{
    if(previous===undefined)delete globalThis.document
    else globalThis.document=previous
  }
}
test('all four civilian patterns have working limbs at rest, walk and recoil',()=>{
  const cast=createCast(T,{map:null})
  for(let variant=0;variant<4;variant++){
    const actor=cast.actor({variant})
    for(let i=0;i<8;i++){
      actor.pose({time:i,distance:i*.31,speed:i*.65,aim:i%2,react:i*.1,crouch:i*.12,turn:.5,pitch:-.22})
      actor.root.updateMatrixWorld()
      assert.equal(actor.limbs.length,2)
      actor.root.traverse(o=>assert(o.matrixWorld.elements.every(Number.isFinite)))
    }
    finite(actor.root)
  }
  cast.dispose()
})
test('a post-pose lamp gesture keeps both wrists at the socket',()=>withCanvas(()=>{
  const print=createPrint(T),cast=nightCast(T,print)
  const a=cast.courier()
  a.pose({time:1,distance:.84,speed:2,aim:1})
  for(const offset of [0,.04,-.1,.08]){
    a.socket.position.y+=offset
    a.socket.rotateX(.05)
    a.lens.getWorldPosition(new T.Vector3())
    for(const arm of a.limbs){
      const target=arm.contact.clone().applyMatrix4(a.socket.matrixWorld)
      const wrist=arm.hand.getWorldPosition(new T.Vector3())
      assert(wrist.distanceTo(target)<.001)
    }
  }
  finite(a.root)
  cast.dispose();print.dispose()
}))
test('creatures have individual dimensions and finite startle poses',()=>withCanvas(()=>{
  const print=createPrint(T),cast=nightCast(T,print),heights=[]
  for(const role of ['H','R','W','M']){
    const a=cast.apparition(role)
    a.pose({time:2,distance:1,speed:1,stagger:.2,strike:.3,heat:.6})
    finite(a.root)
    const bounds=new T.Box3().setFromObject(a.root)
    heights.push(bounds.max.y)
  }
  assert.equal(new Set(heights).size,4)
  cast.dispose();print.dispose()
}))
test('shoulder sweep shortens instantly and springs out without a near-plane slice',()=>{
  const camera=new T.PerspectiveCamera(54,4/3,.045,45)
  let limit=1
  const rig=shoulder(camera,{sweep:(a,b,r)=>{assert(r>0&&a.y>1&&b.y>1);return limit}})
  assert(rig.pose({},0,.016).visible)
  limit=0
  assert(!rig.pose({},1,.016).visible)
  limit=1
  assert(rig.pose({},2,.016).boom<.1)
  rig.reset()
  assert(rig.pose({focus:1,yaw:Math.PI*.5},3,.016).visible)
  assert(camera.position.x<0)
  assert.equal(camera.fov,48)
  limit=NaN
  assert.equal(rig.pose({},4,.016).fraction,0)
})
test('masonry groups surfaces and bakes linear light at transformed vertices',()=>{
  const scene=new T.Scene(),mat=new T.MeshBasicMaterial({vertexColors:true})
  const b=masonry(T,scene,()=>[.32,.15,.09])
  b.place(1,3,Math.PI/2)
  b.face(mat,0,0,0,3,4)
  b.box(mat,1,1,2,.2,2.5,1)
  b.ground(mat,0,0,3,2,4)
  b.tube(mat,[0,0,0],[1,2,3],.1,.03)
  const parts=b.flush()
  assert.equal(parts.length,1)
  assert(Math.abs(parts[0].geometry.getAttribute('color').getX(0)-.32)<1e-6)
  finite(scene)
  assert.equal(b.flush().length,0)
  parts[0].geometry.dispose();mat.dispose()
})
test('weathering and wash variation are repeatable and locally seeded',()=>withCanvas(()=>{
  const r=seedStream(123),q=seedStream(123)
  for(let i=0;i<256;i++)assert.equal(r(),q())
  const f=field(84)
  assert.equal(f(.45,.5),f(.45,.5))
  for(const name of ['paving','road','brick','plaster','metal','sheet','boards']){
    const tex=surface(T,name)
    assert.equal(tex.colorSpace,T.SRGBColorSpace)
    assert.equal(tex.magFilter,T.NearestFilter)
    assert.equal(tex.image.width,128)
    tex.dispose()
  }
  const tex=makePlate(T,()=>{},{width:32,height:16})
  assert.equal(tex.image.height,16);tex.dispose()
}))
test('display writes its own plate then returns to the host target',()=>{
  const print=createPrint(T,{height:384})
  const camera=new T.PerspectiveCamera(),scene=new T.Scene(),previous={}
  let target=previous
  const calls=[]
  const renderer={getRenderTarget(){return target},setRenderTarget(t){target=t},autoClear:false,render(s,c){calls.push({target,s,c})}}
  print.draw(renderer,scene,camera,3.5)
  assert.equal(print.target.width,512)
  assert.equal(calls.length,2)
  assert.equal(calls[0].target,print.target)
  assert.equal(calls[1].target,previous)
  assert.equal(renderer.autoClear,false)
  assert.equal(print.uniforms.clock.value,3.5)
  print.dispose()
})
test('published example imports only sibling modules and demonstrates pose before lens sampling',async()=>{
  const text=await readFile(new URL('../references/scene.md',import.meta.url),'utf8')
  const names=[...text.matchAll(/from '(\.\/.+?\.mjs)'/g)]
  assert.equal(names.length,5)
  for(const [,name] of names)await import(name)
  assert(text.indexOf('player.pose(')<text.indexOf('player.lens.getWorldPosition('))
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
test('the shoulder camera stays on the swept segment under an overhang',()=>{
  const camera=new T.PerspectiveCamera()
  let start,end
  const rig=shoulder(camera,{sweep:(a,b)=>{start=a;end=b;return .35}})
  const {fraction}=rig.pose({x:2,y:3,z:4,yaw:.8,stagger:.2},1,.016)
  for(const key of ['x','y','z']){
    assert(Math.abs(camera.position[key]-(start[key]+(end[key]-start[key])*fraction))<1e-7)
  }
})
test('diagonal tubing keeps its radius along the full span',()=>{
  const b=masonry(T,new T.Scene()),mat=new T.MeshBasicMaterial()
  b.tube(mat,[0,0,0],[0,1,1],.1)
  const [mesh]=b.flush(),positions=mesh.geometry.attributes.position
  const axis=new T.Vector3(0,1,1).normalize()
  for(let i=0;i<positions.count;i++){
    const p=new T.Vector3().fromBufferAttribute(positions,i)
    assert(Math.abs(p.cross(axis).length()-.1)<1e-6)
  }
  mesh.geometry.dispose()
  mat.dispose()
})
test('front-sided tubes show their near surface and light the exterior',()=>{
  const mat=new T.MeshBasicMaterial()
  for(const end of [[0,2,0],[0,-2,0],[0,1,1],[2,0,0]]){
    const axis=new T.Vector3(...end).normalize()
    const radial=p=>p.addScaledVector(axis,-p.dot(axis))
    const shaded=[]
    const batch=masonry(T,new T.Scene(),(x,y,z,nx,ny,nz)=>{
      shaded.push(radial(new T.Vector3(x,y,z)).dot(new T.Vector3(nx,ny,nz)))
      return [1,1,1]
    })
    batch.tube(mat,[0,0,0],end,.3,.2,0xffffff,7)
    const [mesh]=batch.flush()
    const mid=new T.Vector3(...end).multiplyScalar(.5)
    const dir=radial(new T.Vector3(1,2,3)).normalize()
    const ray=new T.Raycaster(mid.clone().add(dir),dir.clone().negate())
    const [hit]=ray.intersectObject(mesh)
    assert.ok(hit&&hit.distance<1,'expected the outer wall before the axis')
    assert.ok(shaded.length===28&&shaded.every(dot=>dot>0))
    const {position,normal}=mesh.geometry.attributes
    for(let i=0;i<position.count;i++){
      const r=radial(new T.Vector3().fromBufferAttribute(position,i))
      assert.ok(r.dot(new T.Vector3().fromBufferAttribute(normal,i))>0)
    }
    mesh.geometry.dispose()
  }
  mat.dispose()
})
