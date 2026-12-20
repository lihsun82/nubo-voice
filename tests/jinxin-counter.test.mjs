import {test} from 'node:test';
import assert from 'node:assert/strict';
import {visitRequest, CounterGuide, COUNTER_IDLE_MS, nextAction, bridgeName, counterEvent} from '../lib/jinxin-counter.ts';

test('route only committed booking and check-in requests, including guest languages',()=>{
 const cases={
   booking:['我要訂房','請幫我訂一間雙人房','我想要預約一間家庭房','我要订房','我欲歇一暝','我要入住，但我還沒有訂房','I want to book a double room','予約したいです','Tôi muốn đặt phòng','我要住一晚'],
   checkin:['我要辦理入住','我要入住','我來報到','請幫我辦理 check in','我已經有訂房','有預訂','我在Booking訂了房','I have a reservation','I want to check in','チェックインしたいです','체크인 부탁해요','tôi muốn nhận phòng'],
   reject:['','謝謝','我沒有要訂房','我本來想訂房，現在先不要了','我想問訂房有折扣嗎','我想查一下訂房紀錄','我要取消訂房','我想要訂房，先不要開網頁','我要退房','入住幾點？','入住要帶什麼？','請問今天有房嗎','我想先看看價格','我已經入住了','How much to book a room?','What time is check-in?','I do not want to check in','キャンセルしたい','我要休息三小時']
 };
 for (const [kind,examples] of Object.entries(cases)) for(const s of examples)
   assert.equal(visitRequest(s),kind==='reject'?null:kind,s);
});
test('distinguish new reservations, existing reservations and clarification questions',()=>{
  for (const s of ['預訂','預訂房間','我想預訂房間','我要預訂','我只想要訂一間房','請幫我預訂房間']) assert.equal(visitRequest(s),'booking',s);
  for (const s of ['我有預約','我預約好了','我之前在Booking訂房了','我已經有預訂','我預訂了房間']) assert.equal(visitRequest(s),'checkin',s);
  for (const s of ['我有訂房嗎？','我之前訂房了嗎','Do I have a reservation?','我只想問訂房','只是想問入住時間','我沒有預約']) assert.equal(visitRequest(s),null,s);
});
function clock(t){
  t.mock.timers.enable({apis:['Date','setTimeout'],now:10000});
  const g=new CounterGuide();let ends=0;g.onTimeout=()=>{ends++};g.start('checkin');
  return {g,tick:n=>t.mock.timers.tick(n),ended:()=>ends};
}
test('three minutes, one timeout, no renewal from idle screens, prompts or punctuation',t=>{
 const {g,tick,ended}=clock(t);
 assert.equal(COUNTER_IDLE_MS,180000);
 tick(15000);g.screen('home');g.start('checkin');tick(145000);g.screen('policy');g.input('。 ');
 tick(19999);assert.equal(g.remaining(),1);assert.ok(g.active());
 tick(1);assert.equal(ended(),1);assert.equal(g.active(),false);assert.equal(g.read().stopped,true);
 g.input('late');g.action();tick(300000);assert.equal(ended(),1);g.close();assert.equal(g.read(),null);
});
test('continued conversation has no three-minute call limit; touching without speech is enough',t=>{
 const {g,tick,ended}=clock(t);
 for(let i=0;i<10;i++){tick(170000);g.input(i%2?'謝謝':'where do I tap?');assert.equal(g.remaining(),180000);}
 tick(179999);g.action();tick(179999);
 assert.equal(ended(),0);assert.ok(g.active());tick(1);assert.equal(ended(),1);
});
test('a new visit has an independent deadline and a changing screen never reloads the kiosk',t=>{
 const {g,tick,ended}=clock(t);
 g.screen('manual');tick(179000);g.silence();tick(5000);
 assert.equal(ended(),0);assert.equal(g.read().step,'manual');
 g.start('checkin');assert.equal(g.read().step,'manual');tick(5000);g.close();g.start('booking');
 assert.equal(g.read().step,null);tick(179999);assert.equal(ended(),0);
 tick(1);assert.equal(ended(),1);
});
test('a vanished frame or foreign website cannot renew a session or inject a prompt',()=>{
 const source={},origin='https://kiosk.invalid',nonce='1'.repeat(32);
 const data={protocol:bridgeName,nonce,type:'action'};
 const run=(fields={},envelope={})=>counterEvent({origin,source,data:{...data,...fields},...envelope},source,origin,nonce);
 assert.equal(run(),'action');assert.equal(run({type:'step',step:'manual'}),'manual');
 for(const fields of [{type:'step',step:'toString'},{type:'step',step:'anything private'},{nonce:'old'},{protocol:'other'}])assert.equal(run(fields),undefined);
 for(const ev of [{source:null},{source:{}},{origin:'https://kiosk.invalid.evil'}])assert.equal(run({},ev),undefined);
});
test('one step guidance distinguishes an inquiry from making a real reservation',()=>{
 const g=new CounterGuide();g.start('booking');
 try{
   g.screen('home');assert.match(nextAction(g.read()),/現場訂房/);
   g.screen('walkin');assert.match(nextAction(g.read()),/尚未建立訂單/);
   g.screen('manual');assert.match(nextAction(g.read()),/不用唸/);
   g.screen('payment');assert.match(nextAction(g.read()),/勿重複付款/);
 }finally{g.close();}
});
