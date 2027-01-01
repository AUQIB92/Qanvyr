import net from 'node:net';
import {pathToFileURL} from 'node:url';
const HOST='127.0.0.1';
export const LAB_PORTS=[...Array.from({length:5},(_,i)=>18600+i),...Array.from({length:5},(_,i)=>31600+i)];
function listen(s,port){return new Promise((resolve,reject)=>{s.once('error',reject);s.listen({host:HOST,port,exclusive:true},()=>{s.removeListener('error',reject);resolve();});});}
function close(s){return new Promise(resolve=>s.listening?s.close(()=>resolve()):resolve());}
export async function preflight(ports=LAB_PORTS){
  const servers=[];let stage='bind';
  try{
    for(const p of ports){stage='bind '+p;const s=net.createServer(c=>c.end());servers.push(s);await listen(s,p);}
    stage='connect';const s=servers[0];if(s){await new Promise((resolve,reject)=>{const c=net.createConnection({host:HOST,port:s.address().port});c.setTimeout(3000);c.on('connect',()=>{c.end();resolve();});c.on('error',reject);c.on('timeout',()=>{c.destroy();reject(Object.assign(Error('Loopback connect timeout'),{code:'ETIMEDOUT'}));});});}
    return {host:HOST,ports,ok:true};
  }catch(e){
    const why=e.code==='EPERM'||e.code==='EACCES'?'Execution environment denied local socket access. Run from a normal macOS Terminal with loopback permission (not the managed agent sandbox).':e.code==='EADDRINUSE'?'A required port is occupied. Stop only your own conflicting lab process before retrying.':'Inspect local socket configuration.';
    throw Object.assign(Error(`Loopback preflight failed at ${stage}: ${e.code??e.message}. ${why}`),{code:e.code,cause:e});
  }finally{await Promise.all(servers.map(close));}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){try{console.log(JSON.stringify(await preflight(),null,2));}catch(e){console.error(e.message);process.exitCode=1;}}
