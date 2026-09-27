import { pool } from './db';
import { home } from './queries';
const db=await pool.connect();
try {
 for(const board of ['all','trending','new','volume']){
  const start=performance.now();
  try{const result=await home(db,{board,limit:25,venue:'all'});console.log(JSON.stringify({board,ms:Math.round(performance.now()-start),rows:result.markets.length}));}
  catch(error){console.log(JSON.stringify({board,ms:Math.round(performance.now()-start),error:(error as {code?:string}).code}));}
 }
}finally{db.release();await pool.end();}
