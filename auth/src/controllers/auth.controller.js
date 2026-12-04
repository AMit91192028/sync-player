import userModel from '../models/user.model.js';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import config from '../config/config.js';
import { publishToQueue } from '../broker/rabbit.js';



const COOKIE_MAX_AGE_MS = 2 * 24 * 60 * 60 * 1000;

function getCookieOptions() {
    const isProduction = config.NODE_ENV === 'production';
    return {
        httpOnly: true,
        sameSite: isProduction ? 'none' : 'lax',
        secure: isProduction,
        maxAge: COOKIE_MAX_AGE_MS,
        path: '/'
    };
}

function signAuthToken(user) {
    if (!config.JWT_SECRET) {
        throw new Error('JWT_SECRET is not configured');
    }
    return jwt.sign({
        id: user._id,
        role: user.role,
        fullname: user.fullname
    }, config.JWT_SECRET, { expiresIn: "2d", algorithm: 'HS256' });
}

export async function register(req, res) {

    const { email, password, fullname: { firstName, lastName }, role = "user" } = req.body;
    const safeRole = role === 'artist' ? 'artist' : 'user';

    const isUserAlreadyExists = await userModel.findOne({ email })

    if (isUserAlreadyExists) {
        return res.status(400).json({ message: "User already exists" });
    }

    const hash = await bcrypt.hash(password, 10);


    const user = await userModel.create({
        email,
        password: hash,
        fullname: {
            firstName,
            lastName
        },
        role: safeRole
    })

    const token = signAuthToken(user);

    await publishToQueue("user_created", {
        id: user._id,
        email: user.email,
        fullname: user.fullname,
        role: user.role
    })

    res.cookie("token", token, getCookieOptions())

    res.status(201).json({
        message: "User created successfully",
        user: {
            id: user._id,
            email: user.email,
            fullname: user.fullname,
            role: user.role
        }
    })

}

export async function googleAuthCallback(req, res) {

    const user = req.user;


    const isUserAlreadyExists = await userModel.findOne({
        $or: [
            { email: user.emails[ 0 ].value },
            { googleId: user.id }
        ]
    })



    if (isUserAlreadyExists) {
        const token = signAuthToken(isUserAlreadyExists);

        res.cookie("token", token, getCookieOptions())

        if (isUserAlreadyExists.role === 'artist') {
            return res.redirect(`${config.FRONTEND_URL}/artist/dashboard`);
        }

        return res.redirect(config.FRONTEND_URL);
    }

    const newUser = await userModel.create({
        googleId: user.id,
        email: user.emails[ 0 ].value,
        fullname: {
            firstName: user.name.givenName,
            lastName: user.name.familyName
        }
    })

    await publishToQueue("user_created", {
        id: newUser._id,
        email: newUser.email,
        fullname: newUser.fullname,
        role: newUser.role
    })

    const token = signAuthToken(newUser);

    res.cookie("token", token, getCookieOptions())



    res.redirect(config.FRONTEND_URL);
}

export async function login(req, res) {
    const { email, password } = req.body;

    const user = await userModel.findOne({ email })

    if (!user || !user.password) {
        return res.status(400).json({ message: "Invalid email or password" });
    }

    const isPasswordValid = await bcrypt.compare(password, user.password);

    if (!isPasswordValid) {
        return res.status(400).json({ message: "Invalid email or password" });
    }

    const token = signAuthToken(user);

    res.cookie("token", token, getCookieOptions())

    res.status(200).json({
        message: "User logged in successfully",
        user: {
            id: user._id,
            email: user.email,
            fullname: user.fullname,
            role: user.role
        }
    })
}

export async function getCurrentUser(req, res) {
    const token = req.cookies.token;

    if (!token || !config.JWT_SECRET) {
        return res.status(401).json({ message: "Unauthorized" });
    }

    try {
        const user = jwt.verify(token, config.JWT_SECRET, { algorithms: ['HS256'] });
        return res.status(200).json({
            user: {
                id: user.id,
                role: user.role,
                fullname: user.fullname
            }
        });
    } catch {
        return res.status(401).json({ message: "Unauthorized" });
    }
}

export function logout(req, res) {
    const { maxAge, ...clearOpts } = getCookieOptions();
    res.clearCookie("token", clearOpts);
    return res.status(200).json({ message: "Logged out successfully" });
}