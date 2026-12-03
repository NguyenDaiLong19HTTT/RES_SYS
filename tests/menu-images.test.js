import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import app from '../src/app.js';
import db from '../src/config/db.js';
after(()=>db.end());
test('menu allows remote image URLs while retaining strict script policy',async()=>{
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 try {
  const response=await fetch('http://127.0.0.1:'+server.address().port+'/app/mon-an');
  assert.equal(response.status,200);
  const csp=response.headers.get('content-security-policy');
  assert.match(csp,/img-src 'self' data: https: http:/);
  assert.match(csp,/script-src 'self';/);
  assert.doesNotMatch(csp,/script-src[^;]*'unsafe-inline'/);
 } finally {await new Promise(resolve=>server.close(resolve));}
});
