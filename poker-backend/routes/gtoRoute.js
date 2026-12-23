import express from 'express';
import userAuth from '../middleware/userAuth.js';
import { getGtoPreflopChart, getGtoPreflopCodes } from '../controllers/gtoController.js';

const router = express.Router();

router.get('/preflop', userAuth, getGtoPreflopChart);
router.get('/preflop-line', userAuth, getGtoPreflopCodes);

export default router;
