import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applePushEndpoint, parseSubscription, parseRegistration, bearerSecret, secretHash, opaqueId, parsePlanCommand, assertScheduleWindow, commandFingerprint, MAX_SCHEDULE_AHEAD_MS } from '../reminder-worker/src/protocol.ts';
const now=Date.UTC(2026,11,11,15);
const encode = bytes=>Buffer.from(bytes).toString('base64url');
const pair=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);
const subscription={endpoint:'https://web.push.apple.com/test-opaque-endpoint',expirationTime:null,keys:{p256dh:encode(await crypto.subtle.exportKey('raw',pair.publicKey)),auth:encode(new Uint8Array(16).fill(12))}};
const secret=encode(new Uint8Array(32).fill(255));
test('push protocol: strict APNs allowlist rejects SSRF, lookalike, userinfo and normalized URLs',()=>{
  assert.equal(applePushEndpoint(subscription.endpoint),subscription.endpoint);
  for(const url of ['http://web.push.apple.com/test','https://127.0.0.1/test','https://web.push.apple.com.evil.test/test','https://evil.test@web.push.apple.com/test','https://web.push.apple.com:443/test','https://web.push.apple.com:444/test','https://web.push.apple.com/test#x','https://web.push.apple.com/','https://WEB.PUSH.APPLE.COM/test','https://web.push.apple.com/a/../test'])assert.throws(()=>applePushEndpoint(url),/地址/);
});
test('push protocol: validates real P-256 curve point and canonical subscription encodings',async()=>{
  assert.deepEqual(await parseSubscription(subscription),subscription);
  await assert.rejects(parseSubscription({...subscription,keys:{...subscription.keys,p256dh:encode(new Uint8Array(65).fill(4))}}),/公钥/);
  await assert.rejects(parseSubscription({...subscription,keys:{...subscription.keys,auth:subscription.keys.auth+'='}}),/编码/);
  await assert.rejects(parseSubscription({...subscription,keys:{...subscription.keys,auth:encode(new Uint8Array(15))}}),/长度/);
});
test('push protocol: rejects private fields and malformed shapes, expiry only null or valid milliseconds',async()=>{
  for(const value of [null,[],{...subscription,notes:'do not accept'},{...subscription,keys:{...subscription.keys,privateKey:'no'}},{...subscription,expirationTime:NaN},{...subscription,expirationTime:-1}])await assert.rejects(parseSubscription(value));
  assert.equal((await parseSubscription({...subscription,expirationTime:now})).expirationTime,now);
});
test('push protocol: registration is minimal and no task title/notes accepted',async()=>{
  const value={deviceId:'device-123456789abcdef',subscription};
  assert.deepEqual(await parseRegistration(value),value);
  await assert.rejects(parseRegistration({...value,title:'not accepted'}),/字段/);
  assert.throws(()=>opaqueId('../devices/another'),/标识/);
});
test('push protocol: 256-bit bearer required with canonical encoding, no query token',()=>{
  assert.equal(bearerSecret('Bearer '+secret),secret);
  for(const header of [null,'',secret,'Bearer short','Bearer '+secret+'=','Bearer '+secret.slice(0,-1)+'9'])assert.throws(()=>bearerSecret(header),error=>error.status===401&&error.code==='invalid_authorization');
});
test('push protocol: only device credential digest is suitable for database',async()=>{
  const a=await secretHash(secret);assert.match(a,/^[0-9a-f]{64}$/);assert.notEqual(a,secret);assert.equal(a,await secretHash(secret));
});
test('push protocol: canonical plan shape/revision, rejects private fields and invalid times',()=>{
  const command={revision:1,action:'schedule',remindAt:now+60000};
  assert.deepEqual(parsePlanCommand(command),command);
  for(const value of [{...command,title:'no'},{...command,notes:'no'},{...command,revision:0},{...command,revision:2147483648},{...command,remindAt:1.5},{...command,remindAt:NaN},{...command,action:'send-now'}])assert.throws(()=>parsePlanCommand(value));
});
test('push protocol: canonical cancellation cannot accidentally schedule a time',()=>{
  assert.deepEqual(parsePlanCommand({revision:2,action:'cancel'}),{revision:2,action:'cancel',remindAt:null});
  assert.throws(()=>parsePlanCommand({revision:2,action:'cancel',remindAt:now}),/取消/);
  assert.doesNotThrow(()=>assertScheduleWindow({revision:2,action:'cancel',remindAt:null},now));
});
test('push protocol: new schedule window bounded but parsing replay stays time-independent',()=>{
  const command=parsePlanCommand({revision:1,action:'schedule',remindAt:now+1});
  assert.doesNotThrow(()=>assertScheduleWindow(command,now));
  assert.throws(()=>assertScheduleWindow(command,now+2),/未来/);
  assert.deepEqual(parsePlanCommand(command),command,'Replay can be compared to stored revision before future-window check');
  assert.doesNotThrow(()=>assertScheduleWindow({...command,remindAt:now+MAX_SCHEDULE_AHEAD_MS},now));
  assert.throws(()=>assertScheduleWindow({...command,remindAt:now+MAX_SCHEDULE_AHEAD_MS+1},now),/90天/);
});
test('push protocol: same-revision fingerprint only canonical action/time, never task contents',()=>{
  assert.equal(commandFingerprint({revision:1,action:'schedule',remindAt:now}),commandFingerprint({revision:999,action:'schedule',remindAt:now}));
  assert.notEqual(commandFingerprint({revision:1,action:'schedule',remindAt:now}),commandFingerprint({revision:1,action:'cancel',remindAt:null}));
});
