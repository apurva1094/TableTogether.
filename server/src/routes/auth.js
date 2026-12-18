import {Router} from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import {User} from '../models.js';
const router=Router();
const tokenFor=u=>jwt.sign({id:u._id,email:u.email},process.env.JWT_SECRET,{expiresIn:'7d'});
const EMAIL_RE=/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const cleanEmail=v=>String(v||'').trim().toLowerCase();
const emailOk=e=>e.length<=254&&EMAIL_RE.test(e);
router.post('/register',async(req,res,next)=>{try{
 const name=String(req.body.name||'').trim();
 const email=cleanEmail(req.body.email);
 const password=String(req.body.password||'');
 if(!name||!password||password.length<8)return res.status(400).json({message:'Name, email and password (8+ characters) are required'});
 if(!emailOk(email))return res.status(400).json({message:'Please enter a valid email address, like name@example.com'});
 if(await User.findOne({email}))return res.status(409).json({message:'An account with this email already exists'});
 const user=await User.create({name,email,passwordHash:await bcrypt.hash(password,12)});
 res.status(201).json({token:tokenFor(user),user:{id:user._id,name:user.name,email:user.email}});
}catch(e){next(e)}});
router.post('/login',async(req,res,next)=>{try{
 const email=cleanEmail(req.body.email);
 if(!emailOk(email))return res.status(400).json({message:'Please enter a valid email address, like name@example.com'});
 const user=await User.findOne({email});
 if(!user||!await bcrypt.compare(String(req.body.password||''),user.passwordHash))return res.status(401).json({message:'Invalid email or password'});
 res.json({token:tokenFor(user),user:{id:user._id,name:user.name,email:user.email}});
}catch(e){next(e)}});
export default router;