import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,createHmac} from 'node:crypto';
import {cardLaunch} from './jj1-card.ts';
const time=Date.parse('2027-01-02T12:00:00+08:00'),until=time+600000;
test('JJ1 T4 only issues a short staff handoff and never accepts a production host',()=>{
 const items={RAILWAY_ENVIRONMENT_NAME:'testing',
 RAILWAY_SERVICE_ID:'a4c92987-dcf5-4bf8-9bf7-4fd26e90f768',RAILWAY_ENVIRONMENT_ID:'270ec68e-c228-4998-b520-9afc1bfea2ed',
 JJ1_CARD_LAUNCH_KEY:randomBytes(32).toString('hex'), JJ1_CARD_TEST_ORIGIN:'https://pms-jj1-testing.ainubohub.com'};
 const saved=Object.fromEntries(Object.keys(items).map(k=>[k,process.env[k]]));
 try{
  Object.assign(process.env,items);
  for(const k of Object.keys(items)){
   delete process.env[k]; assert.equal(cardLaunch(until,time),null,k);process.env[k]=items[k]
  }
  for(const s of ['https://pms.ainubohub.com','https://jj1-test.ainubohub.com.evil.invalid','https://pms-jj1-testing.ainubohub.com/path','http://jj1-test.ainubo.com']){
   process.env.JJ1_CARD_TEST_ORIGIN=s;assert.equal(cardLaunch(until,time),null)
  }
  Object.assign(process.env,items);
  assert.equal(cardLaunch(time,time),null);
  const a=new URL(cardLaunch(until,time).url);
  assert.equal(a.origin,items.JJ1_CARD_TEST_ORIGIN);
  assert.equal(a.pathname,'/jj1/card');assert.equal(a.search,'');
  const [expires,nonce,mac]=a.hash.slice(1).split('.');
  assert.equal(+expires,time+180000);
  assert.equal(createHmac('sha256',Buffer.from(items.JJ1_CARD_LAUNCH_KEY,'hex')).update('JJ1-T4|'+a.origin+'|'+expires+'.'+nonce).digest('hex'),mac);
  assert.notEqual(cardLaunch(until,time).url,a.href);
 }finally{for(const [k,v] of Object.entries(saved))if(v===undefined)delete process.env[k];else process.env[k]=v}
});
