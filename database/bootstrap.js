import db from '../src/config/db.js';
import {migrate} from './migrate.js';
import {restoreSnapshot} from './restore-snapshot.js';
import {seed,seedEmployeeDeactivationTest,seedMenu,seedInventory,seedOrders,seedPayments,seedReservations} from './seed.js';
try {await restoreSnapshot();await migrate();await seed();for(const scenario of ['ready','attendance','shift','pending']) await seedEmployeeDeactivationTest(scenario,{once:true});await seedMenu();await seedInventory();await seedOrders();await seedPayments();await seedReservations();} catch(error){console.error(error);process.exitCode=1;} finally {await db.end();}
