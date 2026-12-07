import {Router} from 'express';
import auth from '../middleware/auth.js';
import {route} from '../middleware/api.js';
import {availability,list,detail,create,update,remove,branchSettings,updateBranchSettings} from '../controller/menu.controller.js';

const router=Router();
router.use(auth);
router.get('/name-availability',route(availability));
router.get('/',route(list));
router.get('/:id/branches',route(branchSettings));
router.put('/:id/branches',route(updateBranchSettings));
router.get('/:id',route(detail));
router.post('/',route(create));
router.patch('/:id',route(update));
router.delete('/:id',route(remove));
export default router;
