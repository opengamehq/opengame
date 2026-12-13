import {test} from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import {createCast} from './figure.mjs'

test('all outfits fit an adult, with complete geometry, both free and carrying',()=>{
  const cast=createCast(T,{map:null})
  for(let variant=0;variant<4;variant++)for(const held of [false,true]){
    const {root}=cast.actor({variant,held})
    const box=new T.Box3().setFromObject(root)
    assert.ok(box.max.y>1.68&&box.max.y<1.86)
    assert.ok(Math.abs(box.min.y)<.01)
    assert.ok(box.max.x<.5&&box.min.x>-.5&&box.min.z>-.8&&box.max.z<.4)
    root.traverse(o=>{
      if(!o.geometry)return
      const {attributes:a,index}=o.geometry
      for(const attr of Object.values(a))assert.ok(attr.array.every(Number.isFinite),o.name)
      assert.ok(a.uv.array.every(v=>v>=0&&v<=1))
      assert.ok(index.array.every(i=>i<a.position.count))
    })
  }
  cast.dispose()
})

test('stance holds a world-space foot through contact, with the other foot clearing the floor',()=>{
  const cast=createCast(T,{map:null}),actor=cast.actor()
  for(const speed of [1.6,4.6]){
    for(let i=0;i<=24;i++){
      const distance=i*.03
      actor.pose({distance,speed})
      const [{shoe:free},{shoe:plant}]=actor.limbs
      assert.ok(Math.abs(plant.position.z-distance+.36)<.002)
      assert.ok(Math.abs(plant.position.y-.09)<.003)
      if(i===12)assert.ok(free.position.y>.18)
    }
  }
  cast.dispose()
})

test('matching views share a look and keep valid transforms in motion',()=>{
  const cast=createCast(T,{map:null}),actor=cast.actor({held:true}),view=cast.view()
  assert.equal(view.limbs[0].hand.geometry,actor.limbs[0].hand.geometry)
  assert.equal(view.root.getObjectByName('head'),undefined)
  for(let i=-60;i<60;i++)for(const model of [actor,view]){
    model.pose({distance:i*.053,speed:3,turn:.3,aim:.5,crouch:.7,react:.5})
    model.root.updateMatrixWorld(true)
    model.root.traverse(o=>assert.ok(o.matrixWorld.elements.every(Number.isFinite)))
    for(const {hand,forearm} of model.limbs){
      const cuff=new T.Vector3(0,-.255,0).applyMatrix4(forearm.matrixWorld)
      assert.ok(cuff.distanceTo(hand.position)<.001)
    }
  }
  cast.dispose()
})

test('both hands stay in contact with a shared 48 mm cylinder across poses',()=>{
  const cast=createCast(T,{map:null}),v=new T.Vector3(),toSocket=new T.Matrix4()
  for(const model of [cast.actor({held:true}),cast.view()]){
    for(const aim of [0,.5,1])for(const turn of [-.65,0,.65])for(const pitch of [-.35,.35]){
      model.pose({aim,turn,pitch,speed:3,distance:1.17,crouch:.25})
      model.root.updateMatrixWorld(true)
      for(const {hand} of model.limbs){
        toSocket.copy(model.socket.matrixWorld).invert().multiply(hand.matrixWorld)
        const pos=hand.geometry.attributes.position
        let nearest=Infinity
        for(let i=0;i<pos.count;i++){
          v.fromBufferAttribute(pos,i).applyMatrix4(toSocket)
          nearest=Math.min(nearest,Math.hypot(v.x,v.z+.085))
        }
        assert.ok(nearest>.021&&nearest<.025,'hand distance '+nearest)
      }
    }
  }
  cast.dispose()
})

test('the first-person wrist stays in the lower third without stretching sleeves',()=>{
  const cast=createCast(T,{map:null}),model=cast.view()
  const camera=new T.PerspectiveCamera(55,4/3,.015,3)
  for(const aim of [0,.5,1]){
    model.pose({aim})
    for(const {hand,forearm} of model.limbs){
      const wrist=hand.position.clone().project(camera)
      assert.ok(wrist.y<-.33&&wrist.y>-1.3)
      assert.ok(forearm.position.clone().project(camera).y < -1)
      assert.equal(forearm.scale.y,1)
    }
  }
  cast.dispose()
})

test('the arcade artwork is fitted once and shared across perspectives',()=>{
  const cast=createCast(T,{map:null})
  const a=cast.actor({prop:true}),b=cast.view({prop:true})
  const geometry=a.socket.children[0].geometry
  assert.equal(geometry,b.socket.children[0].geometry)
  assert.notEqual(a.socket.children[0],b.socket.children[0])
  for(const attr of Object.values(geometry.attributes))assert.ok(attr.array.every(Number.isFinite))
  geometry.computeBoundingBox()
  assert.ok(geometry.boundingBox.min.y>-.14&&geometry.boundingBox.max.y<.14)
  assert.ok(geometry.boundingBox.max.z<0)
  for(const {hand} of b.limbs){
    const pos=hand.geometry.attributes.position
    const v=new T.Vector3()
    for(let i=0;i<pos.count;i++){
      v.fromBufferAttribute(pos,i).applyQuaternion(hand.quaternion).add(hand.position)
      v.sub(b.socket.position).applyQuaternion(b.socket.quaternion.clone().invert())
      assert.ok(v.y<.06,'keep fingers clear of the upper shell')
    }
  }
  cast.dispose()
})

test('curled fingers reach around both sides and stay against the palm',()=>{
  const cast=createCast(T,{map:null})
  const model=cast.view({contacts:[[-.047,-.067,0],[.047,.01,0]]})
  for(const {hand,s} of model.limbs){
    const p=hand.geometry.attributes.position
    for(const y of [27,9,-9,-27]){
      const pads=[]
      for(let i=0;i<p.count;i++){
        const x=s*p.getX(i)*1000+47,z=p.getZ(i)*1000+85
        if(Math.abs(p.getY(i)*1000-y)<7&&x<0&&Math.hypot(x,z)<26)pads.push(z)
      }
      assert.ok(Math.min(...pads)<-18&&Math.max(...pads)>-6)
    }
  }
  cast.dispose()
})

test('late animation offsets keep wrists and cuffs together through both camera paths',()=>{
  const cast=createCast(T,{map:null})
  for(const rig of [cast.view({prop:true}),cast.actor({prop:true})]){
    const {root,socket,limbs}=rig
    const scene=new T.Scene()
    scene.add(root)
    root.rotation.y=-.6
    for(const weight of [0,.5,1,.7,-1,0]){
      rig.pose({aim:1,speed:1.6,time:weight})
      socket.rotation.z+=weight*.7
      socket.position.y-=Math.abs(weight)*.12
      socket.position.z+=weight<0?.025:-.07*weight
      if(weight===1)root.updateWorldMatrix(true,true)
      else scene.updateMatrixWorld()
      for(const {hand,forearm,contact} of limbs){
        const wrist=new T.Vector3().setFromMatrixPosition(hand.matrixWorld)
        const cuff=new T.Vector3(0,-.255,0).applyMatrix4(forearm.matrixWorld)
        assert.ok(wrist.distanceTo(contact.clone().applyMatrix4(socket.matrixWorld))<.001)
        assert.ok(cuff.distanceTo(wrist)<.001)
      }
    }
  }
  cast.dispose()
})
