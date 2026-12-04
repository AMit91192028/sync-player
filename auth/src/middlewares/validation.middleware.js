import { body, validationResult } from 'express-validator';

async function validate(req, res, next) {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
    }
    next();
}

export const registerUserValidationRules = [
    body('email').isEmail().normalizeEmail().withMessage('Invalid email address'),
    body('password').isLength({ min: 6 }).withMessage('Password must be at least 6 characters long'),
    body('fullname.firstName').trim().notEmpty().withMessage('First name is required'),
    body('fullname.lastName').default('#').trim().notEmpty().withMessage('Last name is required'),
    body('role').optional().isIn(['user', 'artist']).withMessage('Role must be user or artist'),
    validate
]

export const loginUserValidationRules = [
    body('email').isEmail().normalizeEmail().withMessage('Invalid email address'),
    body('password').notEmpty().withMessage('Password is required'),
    validate
]

