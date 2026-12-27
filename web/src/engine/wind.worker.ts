import {solveWindBasis,type District} from './urban-physics.ts';
const post=postMessage as unknown as (m:unknown,transfer?:Transferable[])=>void;
onmessage=(e:MessageEvent<{id:number;district:District}>)=>{
  try{const basis=solveWindBasis(e.data.district);post({id:e.data.id,basis},[basis.eastX.buffer,basis.eastZ.buffer,basis.southX.buffer,basis.southZ.buffer]);}
  catch(err){post({id:e.data.id,error:String(err)});}
};
