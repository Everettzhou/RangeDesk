import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
export function createProxyAgent(port,authority,servername,signal){
  if(!Number.isInteger(port)||port<1||port>65535||!/^[-a-zA-Z0-9.:[\]]+:443$/.test(authority)||typeof servername!=='string')throw Error('PUBLIC_PROXY_INVALID');
  const agent=new https.Agent({keepAlive:false,maxSockets:1});
  agent.createConnection=(options,callback)=>{
    let settled=false,socket;
    const finish=(error,value)=>{if(settled)return;settled=true;callback(error,value);};
    const req=http.request({hostname:'127.0.0.1',port,method:'CONNECT',path:authority,agent:false,maxHeaderSize:8192,signal,headers:{host:authority}});
    const abort=()=>{socket?.destroy();req.destroy();finish(signal.reason || Error('PUBLIC_CANCELLED'));};
    signal.addEventListener('abort',abort,{once:true});
    req.on('connect',(res,raw,head)=>{
      if(res.statusCode!==200||head.length){raw.destroy();finish(Error('PUBLIC_PROXY_CONNECT_FAILED'));signal.removeEventListener('abort',abort);return;}
      if(signal.aborted){raw.destroy();abort();return;}
      socket=tls.connect({socket:raw,servername,rejectUnauthorized:true,ALPNProtocols:['http/1.1']});
      socket.once('secureConnect',()=>{if(!socket.authorized){socket.destroy();finish(Error('PUBLIC_TLS_UNVERIFIED'));return;}finish(null,socket);});
      socket.once('error',finish);socket.once('close',()=>signal.removeEventListener('abort',abort));
    });
    req.on('error',e=>{signal.removeEventListener('abort',abort);finish(e);});
    if(signal.aborted)abort();else req.end();
  };
  return agent;
}
