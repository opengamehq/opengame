import {test} from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import {createViews} from './views.mjs'

test('the near layer never doubles the player or points away during a cut',()=>{
  const player={root:new T.Group()},hands={root:new T.Group()}
  const camera=new T.PerspectiveCamera(58,4/3,.03,60)
  let wall=1
  const views=createViews(T,{camera,player,hands,clip:()=>wall})
  const lookAt=new T.Vector3(-.2,1.5,-4)
  for(const focus of [false,true,false,true,false]){
    const layer=views.update({focus,lookAt})
    assert.equal(Boolean(layer),focus)
    assert.equal(player.root.visible,!focus)
    assert.equal(hands.root.visible,focus)
    camera.updateMatrixWorld()
    assert.ok(Math.abs(lookAt.clone().project(camera).x)<1e-6)
  }
  wall=.2
  assert.ok(views.update())
  assert.equal(player.root.visible,false)
  assert.equal(camera.position.z,0)
  wall=1
  assert.ok(views.update())
  for(let i=0;i<60;i++)views.update()
  assert.ok(camera.position.z>1.85)
  assert.equal(hands.root.visible,false)
  wall=NaN
  assert.throws(()=>views.update(),/finite/)
  views.reset()
  wall=1
  assert.equal(views.update(),null)
})
