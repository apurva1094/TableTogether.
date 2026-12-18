import {Router} from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import {User} from '../models.js';
const router=Router();
const tokenFor=u=>jwt.sign({id:u._id,email:u.email},process.env.JWT_SECRET,{expiresIn:'7d'});
router.post('/register',async(req,res,next)=>{try{
 const {name,email,password}=req.body;
 if(!name||!email||!password||password.length<8)return res.status(400).json({message:'Name, email and password (8+ characters) are required'});
 if(await User.findOne({email}))return res.status(409).json({message:'An account with this email already exists'});
 const user=await User.create({name,email,passwordHash:await bcrypt.hash(password,12)});
 res.status(201).json({token:tokenFor(user),user:{id:user._id,name:user.name,email:user.email}});
}catch(e){next(e)}});
router.post('/login',async(req,res,next)=>{try{
 const user=await User.findOne({email:req.body.email});
 if(!user||!await bcrypt.compare(req.body.password||'',user.passwordHash))return res.status(401).json({message:'Invalid email or password'});
 res.json({token:tokenFor(user),user:{id:user._id,name:user.name,email:user.email}});
}catch(e){next(e)}});
export default router;
