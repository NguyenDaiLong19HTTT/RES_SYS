import session from 'express-session';
import db from '../../config/db.js';
const expiry=data=>new Date(data.cookie.expires || Date.now()+8*3600000).toISOString().slice(0,19).replace('T',' ');
// Browser form state (CSRF and flash), persisted in the same database as auth and stock.
export default class InventorySessionStore extends session.Store {
  get(id,callback) {
    db.execute('SELECT session_data FROM inventory_web_sessions WHERE id=? AND expires_at>UTC_TIMESTAMP()',[id])
      .then(([rows])=>{const data=rows[0]?.session_data;callback(null,typeof data==='string'?JSON.parse(data):data || null);}).catch(callback);
  }
  set(id,data,callback) {
    db.execute('INSERT INTO inventory_web_sessions(id,session_data,expires_at) VALUES(?,?,?) ON DUPLICATE KEY UPDATE session_data=VALUES(session_data),expires_at=VALUES(expires_at)',[id,JSON.stringify(data),expiry(data)])
      .then(()=>callback?.()).catch(error=>callback?.(error));
  }
  destroy(id,callback) {
    db.execute('DELETE FROM inventory_web_sessions WHERE id=?',[id]).then(()=>callback?.()).catch(error=>callback?.(error));
  }
  touch(id,data,callback) {
    db.execute('UPDATE inventory_web_sessions SET expires_at=? WHERE id=?',[expiry(data),id]).then(()=>callback?.()).catch(error=>callback?.(error));
  }
}
