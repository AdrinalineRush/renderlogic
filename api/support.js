// Read-only health check before connecting the contact form.
const db=require('./_lib/firestore');
module.exports=async function support(req,res){
 res.setHeader('Cache-Control','no-store');
 res.setHeader('X-Robots-Tag','noindex');
 try{
   const auth=await db.read('config/auth');
   if(!auth.data?.adminHash)throw Error('Not ready');
   res.status(200).json({ready:true});
 }catch(error){
   res.status(503).json({ready:false,stage:/^Identity exchange failed/.test(error.message)?'identity':/^Database request failed/.test(error.message)?'database':'unavailable'});
 }
};
