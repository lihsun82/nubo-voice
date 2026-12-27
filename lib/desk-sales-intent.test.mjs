import test from 'node:test';
import assert from 'node:assert/strict';
import {deskSalesIntent as classify} from './desk-sales-intent.ts';
for(const [kind,phrases] of Object.entries({
 price:['請問雙人房一晚多少錢？','房價多少','我想查詢價格','四人房多少钱','How much is a room?','部屋はいくらですか','giá phòng','客房費用'],
 availability:['今天有空房嗎','今晚有兩張床的房間嗎','房間有沒有浴缸','請問有哪些房型','今天還有房間嗎','我想問一下你們的房間','Any rooms available?','空室はありますか'],
 booking:['我想訂房','請問怎麼訂房','如何訂房','How can I book a room?'],
 none:['停車一晚多少錢','早餐價格','我有訂房','取消訂房','我已經訂好房了','不用訂房','房卡不見了','退房時間','延遲退房多少錢','今天幾點入住','我要兩條毛巾','晚上幾點要回來','請問停車費用','房號多少','房卡多少錢','今晚停車多少錢','我要查我的訂房','我想退房']
})) for(const text of phrases)test(text,()=>assert.equal(classify(text),kind==='none'?undefined:kind));
