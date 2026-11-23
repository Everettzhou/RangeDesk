import fs from 'node:fs';
import {PublicNetworkSession} from './public-network.mjs';
const s=new PublicNetworkSession();const state=await s.run({target:'example.com',resolver:'alidns',proxyPort:7897},async()=>true);
fs.writeFileSync('iterations/006-public-network/LIVE_PUBLIC.json',JSON.stringify(state,null,2));
console.log(JSON.stringify({target:state.current.target.url,status:state.current.status,errorCode:state.current.errorCode,dns:state.current.dns,observation:state.current.observation,budget:state.current.budget},null,2));
process.exitCode=state.current.status==='completed'?0:1;
