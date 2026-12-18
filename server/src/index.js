import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import mongoose from 'mongoose';
import authRoutes from './routes/auth.js';
import groupRoutes from './routes/groups.js';

const app=express(); app.set('trust proxy',1);
app.set('trust proxy', 1);
app.use(helmet());
app.use(cors({origin:process.env.CLIENT_ORIGIN || 'http://localhost:5173'}));
app.use(express.json({limit:'1mb'}));
// The group page polls every 5 s (~180 requests / 15 min), so the old limit of 300 was hit
// quickly, and the default plain-text 429 reply broke the client's JSON parsing.
app.use('/api',rateLimit({windowMs:15*60*1000,limit:1500,standardHeaders:true,legacyHeaders:false,handler:(req,res)=>res.status(429).json({message:'Too many requests. Please wait a minute and try again.'})}));
app.get('/api/health',(req,res)=>res.json({ok:true,service:'TableTogether API'}));
app.use('/api/auth',authRoutes);
app.use('/api/groups',groupRoutes);
app.use('/api',(req,res)=>res.status(404).json({message:'API route not found'}));
app.use((err,req,res,next)=>{console.error(err);res.status(err.status||500).json({message:err.message||'Server error'});});
const port=process.env.PORT||5000;
const missingEnv=['MONGODB_URI','JWT_SECRET'].filter(key=>!process.env[key]?.trim());
if(missingEnv.length){
 console.error(`Missing required server environment variable(s): ${missingEnv.join(', ')}. Create server/.env using server/.env.example and fill in the values.`);
 process.exit(1);
}
try{
 await mongoose.connect(process.env.MONGODB_URI);
 console.log('MongoDB connected');
 app.listen(port,()=>console.log(`TableTogether API listening on ${port}`));
}catch(e){console.error('Database connection failed:',e.message);process.exit(1);}

