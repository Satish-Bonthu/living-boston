import {makeHorizon} from './urban-analysis.ts';
import type {District} from './urban-physics.ts';
const send=postMessage as unknown as (m:unknown,transfer?:Transferable[])=>void;
onmessage=(e:MessageEvent<{district:District;roofs:boolean}>)=>{try{const horizon=makeHorizon(e.data.district,e.data.roofs);send({horizon},[horizon.angles.buffer]);}catch(error){send({error:String(error)});}};
