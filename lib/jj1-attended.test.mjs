import {test} from 'node:test'
import assert from 'node:assert/strict'
import {newRelay} from './jj1-attended.ts'
const at=Date.parse('2027-01-02T23:54:46+08:00')
function pair(){
 const relay=newRelay(), d=(a,dt=0)=>relay('office',a,at+dt), j=(a,dt=0)=>relay('device',a,at+dt)
 const {code,ref}=d({op:'listen',choices:['9999','9998']}), pair=j({op:'pair',code})
 assert.equal(pair.code,undefined);assert.equal(pair.state,'paired');assert.equal(pair.ref,ref)
 const req={op:'request',version:1,room:'9999',ref,reserved:true,attended:true,single:true}
 return {relay,d,j,code,ref,req}
}
test('definite confirmation required, no room default, no client count or dates',()=>{
 const {j,d,req,ref}=pair()
 for(const a of [{attended:false},{reserved:false},{single:false},{room:''},{room:'1O4'},{room:'000'},{room:'A'},{count:2},{start:at},{job:'x'}])assert.throws(()=>j({...req,...a}))
 assert.throws(()=>d(req));assert.equal(j({op:'read',ref}).state,'paired')
})
test('code single-use, no self-pairing, foreign session cannot read, review or change room',()=>{
 const {d,relay,j,req,ref,code}=pair()
 assert.throws(()=>relay('other',{op:'pair',code},at));assert.throws(()=>relay('other',{op:'read',ref},at))
 assert.throws(()=>d({op:'pair',code}));assert.throws(()=>j({op:'review',ref}))
 const first=j(req);assert.equal(first.state,'requested')
 assert.deepEqual(j(req,1500),first);assert.throws(()=>j({...req,room:'9998'}))
 assert.equal(d({op:'review',ref},1000).state,'reviewing')
 assert.throws(()=>d({op:'review',ref},1200));assert.throws(()=>j({op:'submit',ref,start:'2027-01-02T23:54'}))
 assert.throws(()=>d({op:'submit',ref,start:'2027-01-02T23:53'}))
 const v=d({op:'submit',ref,start:'2027-01-02T23:55'},30000)
 assert.equal(v.end,'2027-01-03T00:05');assert.equal(d({op:'taken',ref},40000).state,'taken')
 assert.equal(j(req,41000).state,'taken');assert.equal(d({op:'listen',choices:['9999','9998']},45000).state,'taken')
})
test('timeouts, stopped or uncertain state never replay a request',()=>{
 for(const mode of ['off','expired','timeout','uncertain','stop']){
  const {j,d,ref,req}=pair()
  if(mode==='off'||mode==='expired'){assert.throws(()=>j(req,mode==='off'?91000:16*60000));continue}
  j(req)
  if(mode==='stop')j({op:'stop',ref})
  else{d({op:'review',ref});if(mode==='uncertain')d({op:'uncertain',ref})}
  assert(['stopped','uncertain'].includes(j(req,250000).state))
  assert.throws(()=>d({op:'review',ref},250000));assert.throws(()=>d({op:'taken',ref},250000))
 }
})
test('restart loses all pairing rights and pending operations, including previous reference',()=>{
 const {j,req,ref,code}=pair();j(req)
 const fresh=newRelay()
 for(const op of [{op:'pair',code},{op:'read',ref},{op:'review',ref},req])assert.throws(()=>fresh('device',op,at+1))
})

test('only prechecked rooms may be selected, unavailability requires fresh physical confirmation',()=>{
 const {j,d,ref,req}=pair()
 assert.throws(()=>j({...req,room:'9997'}))
 j(req);d({op:'review',ref})
 assert.throws(()=>j({op:'unavailable',ref,version:1}))
 const p=d({op:'unavailable',ref,version:1})
 assert.equal(p.state,'paired');assert.equal(p.version,2);assert.equal(p.confirmed,undefined)
 assert.deepEqual(p.choices,['9998'])
 assert.throws(()=>j(req));assert.throws(()=>j({...req,version:2}))
 assert.throws(()=>j({...req,version:2,room:'9998',attended:false}))
 assert.equal(j({...req,version:2,room:'9998'}).state,'requested')
})
test('invalid, stale, offline and old-page requests do not deliver or change the active pairing',()=>{
 const {j,d,req,ref}=pair()
 const {version,...legacy}=req
 assert.throws(()=>j(legacy),{status:409})
 assert.throws(()=>j({...req,version:0}),{status:412})
 assert.throws(()=>j({...req,room:'9997'}),{status:422})
 assert.throws(()=>j(req,93000),{status:503})
 assert.equal(d({op:'read',ref},94000).state,'paired')
 const viaWire=JSON.parse(JSON.stringify({op:'request',ref,version,room:req.room,attended:true,reserved:true,single:true}))
 assert.equal(j(viaWire,95000).state,'requested')
 assert.equal(d({op:'read',ref},96000).room,req.room)
})
