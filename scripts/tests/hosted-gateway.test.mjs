import assert from 'node:assert/strict';
import { inspectMobileGateway } from '../check-hosted-gateway.mjs';
const status={mode:'production',serviceStatus:'prelaunch',productionReady:false,networkConnected:false,commercialSalesEnabled:false,capabilities:{launchInterest:true,subscriberPilot:false,labBilling:false,carrierProvisioning:false,satelliteEntitlement:false,livePayments:false}};
const data={
'/api/healthz':{status:'ok',mode:'production',serviceStatus:'prelaunch',networkConnected:false},
'/api/v1/status':status,
'/api/v1/session':{mode:'production',authMode:'onesa',ssoAvailable:true,authenticated:false,user:null,csrfToken:null},
'/api/v1/ops/snapshot':{error:{code:'UNAUTHENTICATED'}}
};
const origin='https://mobile.onesa.eu';
let mode='ok';
const request=async (url, opts)=>{
 assert.equal(opts.redirect,'manual'); assert.equal(opts.method,'GET'); assert.equal(opts.headers.authorization,undefined);
 const path=new URL(url).pathname;
 if(mode==='hold')return Response.json({error:{code:'BACKEND_NOT_CONNECTED'}},{status:503});
 if(mode==='cookie'&&path.endsWith('/session'))return Response.json(data[path],{headers:{'Set-Cookie':'fixture=1'}});
 if(mode==='redirect'&&path.endsWith('/session'))return new Response(null,{status:302,headers:{Location:origin}});
 if(mode==='exposed'&&path.endsWith('/snapshot'))return Response.json({sensitive:'not read'});
 return Response.json(data[path],{status:path.endsWith('/snapshot')?401:200});
};
assert.ok((await inspectMobileGateway(origin,request)).every(x=>x.pass));
await assert.rejects(inspectMobileGateway('https://user@mobile.onesa.eu',request),/origin/);
await assert.rejects(inspectMobileGateway('http://mobile.onesa.eu',request),/origin/);
await assert.rejects(inspectMobileGateway('https://mobile.onesa.eu/alt',request),/origin/);
await assert.rejects(inspectMobileGateway('https://mobile.onesa.eu:8443',request),/origin/);
mode='hold'; assert.ok((await inspectMobileGateway(origin,request)).every(x=>!x.pass&&x.reason==='BACKEND_NOT_CONNECTED'));
mode='cookie'; assert.equal((await inspectMobileGateway(origin,request))[2].pass,false);
mode='redirect'; assert.equal((await inspectMobileGateway(origin,request))[2].pass,false);
mode='exposed'; assert.equal((await inspectMobileGateway(origin,request))[3].pass,false);
status.capabilities.livePayments=true;
mode='ok'; assert.equal((await inspectMobileGateway(origin,request))[1].pass,false);
