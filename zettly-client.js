import {readFileSync,existsSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {registerRuntimeSecret} from './security/runtime-secrets.js';
const execFileAsync=promisify(execFile);

export function zettlySyncEnabled(env=process.env) {
  const flag=String(env.DEVWF_ZETTLY_SYNC||'').toLowerCase();
  if(['0','false','off'].includes(flag)) return false;
  // Test workers never use a workstation's real credentials by default.
  return !env.NODE_TEST_CONTEXT||['1','true','on'].includes(flag);
}

export function readZettlyConfig(env=process.env) {
  const file=env.DEVWF_ZETTLY_CONFIG||path.join(env.LOCALAPPDATA||os.homedir(),'DailyActivityJournal','config.env');
  const values={};
  try {
    for(const line of readFileSync(file,'utf8').split(/\r?\n/)) {
      const match=/^\s*(ZETTLY_API_BASE|ZETTLY_CLI_TOKEN)\s*=\s*(.*?)\s*$/.exec(line);
      if(match) values[match[1]]=match[2].replace(/^(['"])(.*)\1$/,'$2');
    }
  } catch { /* Missing configuration is reported by the workflow integration. */ }
  const base=String(env.ZETTLY_API_BASE||values.ZETTLY_API_BASE||'').replace(/\/+$/,'').replace(/\/api\/v1$/,'');
  const token=String(env.ZETTLY_API_TOKEN||env.ZETTLY_CLI_TOKEN||values.ZETTLY_CLI_TOKEN||'');
  if(!base||!token) return null;
  let url;
  try {url=new URL(base);} catch {return null;}
  if(!['https:','http:'].includes(url.protocol)||url.username||url.password||url.search||url.hash) return null;
  registerRuntimeSecret(token);
  return {base,token};
}

async function readWindowsDpapiToken(file) {
  const literal="'"+file.replaceAll("'","''")+"'";
  const script=`$s=Get-Content -Raw -LiteralPath ${literal} | ConvertTo-SecureString; $p=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($s); try {[Runtime.InteropServices.Marshal]::PtrToStringBSTR($p)} finally {[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($p)}`;
  const modulePath=[path.join(process.env.WINDIR||'C:\\Windows','System32','WindowsPowerShell','v1.0','Modules'),path.join(process.env.ProgramFiles||'C:\\Program Files','WindowsPowerShell','Modules')].join(';');
  const result=await execFileAsync('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,timeout:5000,maxBuffer:4096,env:{...process.env,PSModulePath:modulePath}});
  return result.stdout.trim();
}

async function readMacKeychainToken({service,account}) {
  const result=await execFileAsync('/usr/bin/security',['find-generic-password','-s',service,'-a',account,'-w'],{timeout:5000,maxBuffer:4096});
  return result.stdout.trim();
}

function readDevwfProfile(env=process.env,home=os.homedir()) {
  const dir=typeof env.DEVWF_PROFILE_DIR==='string'&&env.DEVWF_PROFILE_DIR.trim()?path.resolve(env.DEVWF_PROFILE_DIR.trim()):path.join(home,'.devworkflow');
  let profile=null;
  let creds=null;
  try{profile=JSON.parse(readFileSync(path.join(dir,'profile.json'),'utf8'));}catch{}
  try{
    const parsed=JSON.parse(readFileSync(path.join(dir,'zettly-credentials.json'),'utf8'));
    if(parsed&&parsed.base&&parsed.token) creds=parsed;
  }catch{}
  return {profile,creds};
}

export async function resolveZettlyConfig(env=process.env,{platform=process.platform,home=os.homedir(),dpapiReader=readWindowsDpapiToken,keychainReader=readMacKeychainToken}={}) {
  const {profile,creds}=readDevwfProfile(env,home);
  if(profile&&(profile.mode==='ZETTLY_SKIPPED'||profile.mode==='ZETTLY_DISCONNECTED')){
    return null;
  }
  let fallback=readZettlyConfig(env);
  let cli={};try{cli=JSON.parse(readFileSync(path.join(home,'.zettly','config.json'),'utf8'));}catch{}
  const base=env.ZETTLY_API_BASE||cli.host||creds?.base||profile?.zettly?.base||fallback?.base||'';
  const owner=cli.managedOwnerCredential||{};
  const profileOwner=profile?.zettly?.expectedUserId;
  const envOwner=env.ZETTLY_EXPECTED_USER_ID;
  if(envOwner&&profileOwner&&Number(envOwner)!==Number(profileOwner))return null;
  const requestedOwner=envOwner||profileOwner||owner.expectedUserId;
  const expectedUserId=requestedOwner?Number(requestedOwner):undefined;
  if(requestedOwner&&(!Number.isSafeInteger(expectedUserId)||expectedUserId<1))return null;
  if(env.ZETTLY_API_TOKEN&&fallback)return {...fallback,source:'environment',expectedUserId};
  if(profile?.mode==='ZETTLY_CONNECTED'&&creds){
    const profileBase=env.ZETTLY_API_BASE||creds.base;
    const config=readZettlyConfig({...env,ZETTLY_API_BASE:profileBase,ZETTLY_API_TOKEN:creds.token});
    return config?{...config,source:'devworkflow-profile',expectedUserId}:null;
  }
  if(platform==='win32'){
    const file=path.join(home,'.zettly','token.dpapi');
    try{
      const token=await dpapiReader(file);
      if(token){const config=readZettlyConfig({...env,ZETTLY_API_BASE:base,ZETTLY_API_TOKEN:token});return config?{...config,source:'windows-dpapi',expectedUserId}:null;}
    }catch{
      // A locked or inaccessible owner credential must not silently switch to
      // the old journal service account on the same device.
      if(existsSync(file))return null;
    }
  }
  if(platform==='darwin'&&owner.source==='macos-keychain'&&owner.service&&owner.account){
    try{
      const token=await keychainReader({service:owner.service,account:owner.account});
      const config=token&&readZettlyConfig({...env,ZETTLY_API_BASE:base,ZETTLY_API_TOKEN:token});
      return config?{...config,source:'macos-keychain',expectedUserId}:null;
    }catch{return null;}
  }
  const verifiedFallback=env.ZETTLY_CLI_TOKEN||expectedUserId||env.DEVWF_ZETTLY_ALLOW_LEGACY_CONFIG==='1';
  return fallback&&verifiedFallback?{...fallback,source:'local-config',expectedUserId}:null;
}

/**
 * @zettly-code ZC-ZETTLY-CLIENT-001
 * @purpose Create an allowlisted Zettly API client supporting todos, notes, priority, drawings, focus, and journal routes.
 * @bug-fix BUG-ZETTLY-CLIENT-LIMIT-001
 * @root-cause GET /api/v1/todos grew to 8.4 MB (1767 Todos), exceeding the 8 MiB read cap and surfacing as a generic sync outage.
 * @fix Raise the bounded response budget to 32 MB, add typed timeout/network/size errors, and retry idempotent GET requests only.
 * @tests tests/zettly-client.test.js, tests/zettly-workflow.test.js
 */
export function createZettlyClient(config,{fetchImpl=fetch,timeoutMs=20000,retries=2,retryDelayMs=250,maxResponseBytes=32*1024*1024}={}) {
  let ownerCheck;
  const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
/**
 * @zettly-code ZC-ZETTLY-CLIENT-002
 * @purpose Validate relative Zettly API paths (including /notes) and execute authenticated requests with bounded response size, typed errors, and idempotent GET retries.
 * @bug-fix BUG-ZETTLY-CLIENT-LIMIT-002
 * @root-cause Size and timeout failures were masked as Invalid Zettly response, so callers reported a generic unavailable state.
 * @fix Preserve ZETTLY_RESPONSE_TOO_LARGE / ZETTLY_TIMEOUT / ZETTLY_NETWORK, retry only GET on transport errors, and keep POST single-attempt with uncertain semantics.
 * @tests tests/zettly-client.test.js
 */
  async function request(method,route,body) {
    if(!/^\/(?:user|tags(?:\/[1-9]\d*)?|todos(?:\/\d+(?:\/queue-state)?)?|notes(?:\/[1-9]\d*)?|priority\/(?:main-work|plan(?:\/items(?:\/\d+)?)?|queue)|drawings(?:\/[1-9]\d*)?|focus(?:\/(?:current|[1-9]\d*(?:\/(?:complete|board))?))?|journal\/entries)(?:\?[^#]*)?$/.test(route)) throw new Error('Use a supported relative Zettly API path');
    const attempts=method==='GET'?Math.max(1,Number(retries)+1):1;
    for(let attempt=1;attempt<=attempts;attempt++){
      let response;
      try {
        response=await fetchImpl(config.base+'/api/v1'+route,{method,redirect:'error',signal:AbortSignal.timeout(timeoutMs),
          headers:{authorization:`Bearer ${config.token}`,accept:'application/json','content-type':'application/json'},
          ...(body===undefined?{}:{body:JSON.stringify(body)})});
      } catch(error){
        const timedOut=error?.name==='TimeoutError'||error?.name==='AbortError'||error?.code==='UND_ERR_CONNECT_TIMEOUT'||error?.cause?.code==='UND_ERR_CONNECT_TIMEOUT';
        const wrapped=Object.assign(new Error(timedOut?`Zettly request timed out after ${timeoutMs}ms`:'Zettly service unavailable'),{code:timedOut?'ZETTLY_TIMEOUT':'ZETTLY_NETWORK',uncertain:method==='POST'});
        if(attempt<attempts){await sleep(retryDelayMs*attempt);continue;}
        throw wrapped;
      }
      if(!response.ok) throw Object.assign(new Error(`Zettly HTTP ${response.status}`),{status:response.status,uncertain:method==='POST'&&response.status>=500});
      try {
        const chunks=[];let bytes=0;
        for await(const chunk of response.body){
          bytes+=chunk.length;
          if(bytes>maxResponseBytes){
            throw Object.assign(new Error(`Zettly response too large: ${(bytes/1048576).toFixed(1)} MB exceeds the ${(maxResponseBytes/1048576).toFixed(0)} MB limit for ${method} ${route.split('?')[0]}`),{code:'ZETTLY_RESPONSE_TOO_LARGE',bytes,limit:maxResponseBytes});
          }
          chunks.push(chunk);
        }
        const value=JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if(value?.success===false) throw Object.assign(new Error('Request was not accepted'),{code:'ZETTLY_REQUEST_REJECTED'});
        return value;
      } catch(error) {
        if(error?.code==='ZETTLY_RESPONSE_TOO_LARGE'||error?.code==='ZETTLY_REQUEST_REJECTED')throw error;
        if(attempt<attempts){await sleep(retryDelayMs*attempt);continue;}
        throw Object.assign(new Error('Invalid Zettly response'),{code:'ZETTLY_INVALID_RESPONSE',uncertain:method==='POST'});
      }
    }
  }
  return {async request(method,route,body){
    if(config.expectedUserId&&method!=='GET'){
      ownerCheck||=request('GET','/user');
      const response=await ownerCheck;
      const user=response.data||response;
      if(Number(user.id)!==Number(config.expectedUserId))throw Object.assign(new Error('Zettly account does not match the configured owner'),{status:403,code:'ZETTLY_ACCOUNT_MISMATCH'});
    }
    return request(method,route,body);
  }};
}
