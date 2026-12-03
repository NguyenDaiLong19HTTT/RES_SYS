// Only run against the disposable test MySQL container, never the project DB.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
if(process.env.DB_HOST!=='res-mvc-reservation-check')throw new Error('This concurrency test requires the disposable res-mvc-reservation-check database server.');
const moduleAt=file=>import(pathToFileURL(resolve(file)).href);
const {default:db}=await moduleAt('src/config/db.js');
const {default:reservations}=await moduleAt('src/model/reservation/reservation.model.js');
const {default:time}=await moduleAt('src/utils/reservation/time.js');
const {hashPassword}=await moduleAt('src/model/auth.model.js');
const branchId=randomUUID(),accountId=randomUUID(),tableId=randomUUID(),actor={accountId,branchId,role:'NHAN_VIEN_TIEP_NHAN'};
const context=()=>({requestId:randomUUID(),idempotencyKey:randomUUID()});
try {
  await db.execute('INSERT INTO branches(id,name) VALUES(?,?)',[branchId,'Đồng thời – database kiểm thử tạm']);
  await db.execute('INSERT INTO accounts(id,branch_id,email,password_hash,role) VALUES(?,?,?,?,?)',[accountId,branchId,`concurrency-${accountId}@example.invalid`,hashPassword(randomUUID()),actor.role]);
  await db.execute('INSERT INTO dining_tables(id,branch_id,name,capacity) VALUES(?,?,?,4)',[tableId,branchId,'Bàn thử khóa đồng thời']);
  const startsAt=new Date(time.localDayRange(time.localParts(new Date(Date.now()+86400000)).date).from.getTime()+18*3600000).toISOString();
  const body={branchId,customerName:'Nguyễn Văn Đồng Thời',phone:'0901234567',startsAt,partySize:2,serviceType:'DINE_IN'};
  const first=(await reservations.createPublic(body,context())).body.data,second=(await reservations.createPublic(body,context())).body.data;
  const results=await Promise.allSettled([first,second].map(row=>reservations.confirmReservation(actor,row.id,{tableId},1,context())));
  assert.equal(results.filter(result=>result.status==='fulfilled').length,1);
  assert.equal(results.filter(result=>result.status==='rejected'&&result.reason.code==='TABLE_TIME_CONFLICT').length,1);
  const [[count]]=await db.execute("SELECT COUNT(*) AS count FROM reservations WHERE table_id=? AND status='CONFIRMED'",[tableId]);assert.equal(Number(count.count),1);
  console.log('Concurrent MySQL confirmations passed: two separate transactions, one shared table/time slot, exactly one confirmation and one conflict. Test data exists only in the disposable database container.');
} finally {await db.end();}
