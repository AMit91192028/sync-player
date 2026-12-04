import express from 'express';
import * as authController from "../controllers/auth.controller.js";
import * as validationRules from "../middlewares/validation.middleware.js"
import { createRateLimiter } from "../middlewares/rateLimit.middleware.js";
import passport from 'passport';


const router = express.Router();
const authLimiter = createRateLimiter({ windowMs: 60_000, max: 30 });

router.post("/register", authLimiter, validationRules.registerUserValidationRules, authController.register);

router.post("/login", authLimiter, validationRules.loginUserValidationRules, authController.login);

router.get("/me", authController.getCurrentUser);

router.post("/logout", authController.logout);

router.get('/google',
    passport.authenticate('google', { scope: [ 'profile', 'email' ] })
);


router.get('/google/callback',
    passport.authenticate('google', { session: false }),
    authController.googleAuthCallback
);

export default router;