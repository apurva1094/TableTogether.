import mongoose from 'mongoose';
const {Schema,model}=mongoose;
const userSchema=new Schema({name:{type:String,required:true,trim:true},email:{type:String,required:true,unique:true,lowercase:true},passwordHash:{type:String,required:true}},{timestamps:true});
const preferenceSchema=new Schema({
 user:{type:Schema.Types.ObjectId,ref:'User',required:true},name:String,
 location:{area:String,latitude:Number,longitude:Number},
 cuisines:[String],dietary:[String],budget:{min:Number,max:Number,comfortable:Number,flexible:Boolean},
 restaurantTypes:[String],extras:[String],priorities:{type:Map,of:String},submittedAt:Date,preferencesSubmitted:{type:Boolean,default:false}
},{_id:false});
const messageSchema=new Schema({user:{type:Schema.Types.ObjectId,ref:'User',required:true},name:String,text:{type:String,required:true,maxlength:1000},createdAt:{type:Date,default:Date.now}});
const pollSchema=new Schema({question:{type:String,default:'Where should we eat?'},options:[{type:String,required:true}],votes:[{user:{type:Schema.Types.ObjectId,ref:'User'},option:String}],createdBy:{type:Schema.Types.ObjectId,ref:'User'},createdAt:{type:Date,default:Date.now},closed:{type:Boolean,default:false},winner:String,closedAt:Date,closedBy:{type:Schema.Types.ObjectId,ref:'User'},round:{type:Number,default:1},tiebreaker:{type:Boolean,default:false},needsDecision:{type:Boolean,default:false}});
const groupSchema=new Schema({
 name:{type:String,required:true},creator:{type:Schema.Types.ObjectId,ref:'User',required:true},
 inviteCode:{type:String,unique:true,index:true},
 area:String,occasion:String,meal:String,date:Date,time:String,status:{type:String,default:'collecting'},
 members:[preferenceSchema],messages:[messageSchema],poll:pollSchema,
 selections:[{_id:false,user:{type:Schema.Types.ObjectId,ref:'User'},options:[String]}]
},{timestamps:true});
export const User=model('User',userSchema);
export const Group=model('Group',groupSchema);