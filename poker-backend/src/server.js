import express from 'express';
import mongoose from 'mongoose';
import connectDB from '../config/db.js';
import cors from 'cors';
import cookieParser from "cookie-parser";
import helmet from 'helmet'; // npm install helmet
import 'dotenv/config';

import sessionRouter from '../routes/sessionRoute.js';
import favouritesRouter from '../routes/favouritesRoute.js';
import peopleRouter from '../routes/peopleRoute.js';
import imageUploadRouter from '../routes/imageUploadRoute.js';
import authRouter from '../routes/authRoutes.js';
import userRouter from '../routes/userRoutes.js';
import liveSessionRouter from '../routes/liveSessionRoute.js';
import shareRouter from '../routes/shareRoute.js';
import statsRouter from '../routes/statsRoute.js'
import importRouter from '../routes/importRoute.js';
import gtoRouter from '../routes/gtoRoute.js';
import { authLimiter, globalLimiter } from '../middleware/rateLimiter.js';
import verifyOrigin from '../middleware/verifyOrigin.js';
import { ALLOWED_ORIGINS } from '../config/origins.js';
import { resumeInterruptedJobs, sweepOrphanedStagingDirs } from '../services/importRunner.js';
import { backfillMissingLedger } from '../services/handImportPipeline.js';
import { STAGING } from '../config/limits.js';
import fs from 'fs/promises';
import path from 'path';


const app = express();

//fix for azure
app.set('trust proxy', 1);

const PORT = process.env.PORT || 1111;

app.use(helmet());
app.use(cookieParser());
app.use(cors({
  credentials: true,
  origin: ALLOWED_ORIGINS,
}));

// After cors (so preflights still get their answer) and before any route,
// so no handler runs for a cross-site write. See middleware/verifyOrigin.js
// for why CORS alone doesn't cover this.
app.use(verifyOrigin);

// Baseline flood protection for every route, including the two public ones
// (/api/share/:shareId and the static /uploads tree) that had nothing at
// all. Ahead of the routers so no handler runs for a request over the cap.
app.use(globalLimiter);

// Body size capped to stop large-payload DoS attempts.
app.use(express.json({ limit: '1mb' }));

// Routes
app.use('/api/', sessionRouter);
app.use('/uploads', express.static('uploads'));
app.use('/api/upload-image', imageUploadRouter);
app.use('/api/favourites', favouritesRouter);
app.use('/api/people', peopleRouter);
app.use('/api/auth', authLimiter, authRouter);
app.use('/api/user', userRouter);
app.use('/api/live-sessions', liveSessionRouter);
app.use('/api/share', shareRouter);
app.use('/api/stats', statsRouter);
app.use('/api/imports', importRouter);
app.use('/api/gto', gtoRouter);

app.listen(PORT, process.env.HOST || '0.0.0.0', async () => {
    console.log(`🚀 Server started on port: ${PORT}`);
    if (!process.env.MONGO_URI) {
        console.error("MONGO_URI is missing");
        return;
    }
    await connectDB(process.env.MONGO_URI);

    // Import staging lives on the host filesystem, outside the publicly
    // served uploads/ directory (see config/limits.js). Creating it isn't
    // enough to prove it's usable - a dir that exists but isn't writable by
    // this process (wrong owner, or a path the service's mount namespace
    // can't reach) let the server come up looking healthy while every
    // import failed at its per-job mkdir. Probe an actual write instead.
    try {
        await fs.mkdir(STAGING.DIR, { recursive: true });
        const probe = path.join(STAGING.DIR, `.write-probe-${process.pid}`);
        await fs.writeFile(probe, '');
        await fs.rm(probe, { force: true });
    } catch (err) {
        console.error(
            `IMPORTS DISABLED: staging dir ${STAGING.DIR} is not writable by uid ${process.getuid?.() ?? '?'}:`,
            err.message
        );
    }

    // Because the disk is persistent, a job interrupted by a restart still
    // has its staged files and can pick up from the first file that hadn't
    // been processed yet, rather than making the user re-upload.
    //
    // NOTE: this makes the process stateful. Under pm2 it must run in fork
    // mode / a single instance - with cluster mode every worker would
    // resume and race the same jobs.
    // Repairs the narrow window where a session was saved but its
    // per-hand ledger rows weren't - otherwise those hands lose their
    // protection against being imported twice by an overlapping export.
    await backfillMissingLedger().catch(err => console.error('Ledger backfill failed:', err));
    await sweepOrphanedStagingDirs().catch(err => console.error('Staging sweep failed:', err));
    await resumeInterruptedJobs().catch(err => console.error('Job resume failed:', err));
});