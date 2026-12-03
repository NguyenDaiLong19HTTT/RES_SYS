import {fileURLToPath} from 'node:url';
import db from '../src/config/db.js';
import {seed} from './seeds/demo.js';
import {seedMenu} from './seeds/menu.js';
import {seedInventory} from './seeds/inventory.js';
import {seedOrders} from './seeds/order.js';
import {seedPayments} from './seeds/payment.js';
import {seedReservations} from './seeds/reservation.js';
import {seedEmployeeDeactivationTest} from './seeds/employee-deactivation-test.js';
export {seed,branchIds} from './seeds/demo.js';
export {seedMenu} from './seeds/menu.js';
export {seedInventory} from './seeds/inventory.js';
export {seedOrders} from './seeds/order.js';
export {seedPayments} from './seeds/payment.js';
export {seedReservations} from './seeds/reservation.js';
export {seedEmployeeDeactivationTest} from './seeds/employee-deactivation-test.js';
if(process.argv[1]===fileURLToPath(import.meta.url)) {
  try {await seed();for(const scenario of ['ready','attendance','shift','pending']) await seedEmployeeDeactivationTest(scenario,{once:true});await seedMenu();await seedInventory();await seedOrders();await seedPayments();await seedReservations();} catch(error){console.error(error);process.exitCode=1;} finally {await db.end();}
}
