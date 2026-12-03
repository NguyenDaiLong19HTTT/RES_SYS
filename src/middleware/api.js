import {timingSafeEqual} from 'node:crypto';
export {default as auth} from './auth.js';
export {manager} from './authorize.js';
export {call} from '../model/integration.model.js';
export const fail=(status,message)=>Object.assign(new Error(message),{status});
export const route=fn=>(req,res,next)=>Promise.resolve(fn(req,res)).catch(next);
export const identityUrl=path=>'identity:'+path;
export const staffUrl=path=>'staff:'+path;
export const scheduleUrl=path=>'schedule:'+path;
export function internal(req,_res,next) {
  const supplied=Buffer.from(req.get('X-Service-Token')||'');
  const expected=Buffer.from(process.env.INTERNAL_API_KEY||'');
  if(!expected.length||supplied.length!==expected.length||!timingSafeEqual(supplied,expected)) return next(fail(403,'Internal key kh?ng h?p l?'));
  next();
}
export function requiredText(value, name, max = 255) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) throw fail(400, `${name} không hợp lệ`);
  return value.trim();
}
export function validDate(value, name) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`)) || new Date(`${value}T00:00:00Z`).toISOString().slice(0,10) !== value) throw fail(400, `${name} không hợp lệ`);
  return value;
}
export function validDatetime(value, name) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value) || Number.isNaN(Date.parse(value))) throw fail(400, `${name} phải là ISO UTC`);
  return new Date(value).toISOString().slice(0,19).replace('T',' ');
}
