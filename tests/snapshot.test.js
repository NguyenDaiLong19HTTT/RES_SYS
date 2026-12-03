import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,writeFile,rm} from 'node:fs/promises';
import {resolve,join,sep,relative} from 'node:path';
import {createHash} from 'node:crypto';
import {restoreSnapshot} from '../database/restore-snapshot.js';
import db from '../src/config/db.js';
after(()=>db.end());
const base=resolve('.local/snapshot-tests');
async function fixture(work,{expected=1,checksum}={}) {
  await mkdir(base,{recursive:true});const directory=await mkdtemp(join(base,'case-'));
  const sql='CREATE TABLE demo_rows(id INT PRIMARY KEY);\nINSERT INTO demo_rows VALUES(1);\n';
  await writeFile(join(directory,'team-demo.sql'),sql);
  await writeFile(join(directory,'team-demo.manifest.json'),JSON.stringify({format:1,createdAtVietnam:'test fixture',sha256:checksum||createHash('sha256').update(sql).digest('hex'),tableCounts:{demo_rows:expected}}));
  try {await work(relative(process.cwd(),join(directory,'team-demo.sql')));}
  finally {if(!resolve(directory).startsWith(base+sep))throw new Error('Unsafe test cleanup path');await rm(directory,{recursive:true});}
}
test('existing project databases are never overwritten by a snapshot',async()=>{
  const pool={query:async()=>[[{name:'orders'}]],getConnection:()=>assert.fail('Must not import into an existing database')};
  assert.equal(await restoreSnapshot(pool,{file:'does-not-exist.sql'}),false);
});
test('an interrupted import blocks normal startup instead of treating partial data as complete',async()=>{
  const pool={query:async sql=>sql.includes('information_schema')?[[{name:'snapshot_import_state'}]]:[[{status:'FAILED'}]],getConnection:()=>assert.fail('Must preserve incomplete import')};
  await assert.rejects(restoreSnapshot(pool),/interrupted/);
});
test('a damaged snapshot fails checksum verification before any database writes',async()=>{
  await fixture(async file=>{
    const pool={query:async()=>[[]],getConnection:()=>assert.fail('Bad checksum must not change database')};
    await assert.rejects(restoreSnapshot(pool,{file}),/checksum/);
  },{checksum:'invalid'});
});
test('a fresh database restores and verifies counts using one connection, then skips subsequent boots',async()=>{
  await fixture(async file=>{
    let state=null,connections=0,released=false;const writes=[];
    const connection={execute:async sql=>{writes.push(sql);state='IMPORTING';return [{}];},query:async sql=>{
      writes.push(sql);if(sql.startsWith('SELECT COUNT'))return [[{count:1}]];
      if(sql.includes("status='COMPLETE'"))state='COMPLETE';return [[]];
    },release:()=>{released=true;}};
    const pool={query:async sql=>sql.includes('information_schema')?[state?[{name:'snapshot_import_state'},{name:'demo_rows'}]:[]]:[[{status:state}]],getConnection:async()=>{connections++;return connection;}};
    assert.equal(await restoreSnapshot(pool,{file}),true);assert.equal(state,'COMPLETE');assert.ok(released);assert.equal(connections,1);
    assert.ok(writes.includes('INSERT INTO demo_rows VALUES(1)'));
    const count=writes.length;assert.equal(await restoreSnapshot(pool,{file}),false);assert.equal(writes.length,count);
  });
});
test('row-count mismatch marks an import failed and does not claim it is ready',async()=>{
  await fixture(async file=>{
    let failed=false;const pool={query:async()=>[[]],getConnection:async()=>({execute:async()=>[{}],query:async sql=>{
      if(sql.startsWith('SELECT COUNT'))return [[{count:0}]];if(sql.includes("status='FAILED'"))failed=true;return [[]];
    },release:()=>{}})};
    await assert.rejects(restoreSnapshot(pool,{file}),/row count/);assert.ok(failed);
  });
});
