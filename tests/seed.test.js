import test from 'node:test';
import assert from 'node:assert/strict';
import db from '../src/config/db.js';
import {seed,branchIds} from '../database/seeds/demo.js';
import {weekOf} from '../src/model/schedule-week.js';

test('demo seed has valid cross-module references, usable dates, and preserves data on the next boot',async()=>{
  const original={query:db.query,execute:db.execute,getConnection:db.getConnection};
  const previous={enabled:process.env.SEED_DEMO,password:process.env.SEED_PASSWORD};
  const rows=[];let seeded=false,committed=false;
  const connection={
    beginTransaction:async()=>{},rollback:async()=>assert.fail('Seed unexpectedly rolled back'),release:()=>{},
    commit:async()=>{committed=true;},
    execute:async(sql,params)=>{rows.push({sql,params});if(sql.includes('INSERT INTO data_seeds'))seeded=true;return [[]];}
  };
  try {
    process.env.SEED_DEMO='true';process.env.SEED_PASSWORD='DemoPassword123!';
    db.query=async()=>[[]];db.execute=async()=>[seeded?[{name:'demo-v1'}]:[]];db.getConnection=async()=>connection;
    const now=new Date('2026-10-26T12:00:00Z');
    await seed(now);assert.ok(committed);
    const employees=rows.filter(r=>r.sql.startsWith('INSERT INTO employees')).map(r=>r.params);
    const accounts=rows.filter(r=>r.sql.startsWith('INSERT INTO accounts')).map(r=>r.params);
    const shifts=rows.filter(r=>r.sql.startsWith('INSERT INTO shifts')).map(r=>r.params);
    const registrations=rows.filter(r=>r.sql.startsWith('INSERT INTO registrations')).map(r=>r.params);
    const requests=rows.filter(r=>r.sql.startsWith('INSERT INTO staff_requests')).map(r=>r.params);
    assert.ok(employees.length>=17*branchIds.length,'Each branch needs enough staff for the minimum shift');
    const employeeById=new Map(employees.map(e=>[e[0],e]));
    const shiftById=new Map(shifts.map(s=>[s[0],s]));
    const accountById=new Map(accounts.map(a=>[a[0],a]));
    assert.equal(new Set(accounts.map(a=>a[1])).size,accounts.length);
    for(const account of accounts) if(account[5]) {
      const employee=employeeById.get(account[5]);assert.ok(employee);assert.equal(account[4],employee[1]);assert.equal(account[1],employee[8]);
    }
    for(const shift of shifts) {
      assert.ok(branchIds.includes(shift[1]));
      const start=new Date(shift[2].replace(' ','T')+'Z');
      assert.ok([weekOf(now),weekOf(now)+7*86400000].includes(weekOf(start)));
      assert.ok(shift[3]>shift[2]);assert.ok(shift[4]<shift[2]);
    }
    for(const registration of registrations) {
      const employee=employeeById.get(registration[2]),shift=shiftById.get(registration[1]);
      assert.ok(employee);assert.ok(shift);assert.equal(employee[1],shift[1]);assert.equal(employee[2],registration[3]);
      if(registration[6])assert.ok(accountById.has(registration[6]));
    }
    assert.deepEqual(new Set(registrations.map(r=>r[4])),new Set(['PENDING','APPROVED','REJECTED']));
    for(const request of requests) {assert.ok(shiftById.has(request[1]));assert.equal(shiftById.get(request[1])[1],request[2]);assert.ok(accountById.has(request[6]));}
    const count=rows.length;
    await seed(now);assert.equal(rows.length,count,'Restart must not insert duplicate demo records');
  } finally {
    Object.assign(db,original);await db.end();
    for(const [key,value] of [['SEED_DEMO',previous.enabled],['SEED_PASSWORD',previous.password]]) {
      if(value===undefined)delete process.env[key];else process.env[key]=value;
    }
  }
});
