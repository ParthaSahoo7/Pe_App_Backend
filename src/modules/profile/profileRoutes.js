import express from 'express';
import authorizeUser from '../../middlewares/authorizeUser.js';
import profileController from './profileControllers.js';

const router = express.Router();
router.use(authorizeUser);

const action = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);

router.get('/', action(profileController.getProfile));
router.put('/', action(profileController.updateProfile));
router.post('/change-password', action(profileController.changePassword));
router.post('/avatar-presigned', action(profileController.getAvatarPresignedUrl));
router.delete('/', action(profileController.deleteAccount));
router.post('/delete-account', action(profileController.deleteAccount));

export default router;
