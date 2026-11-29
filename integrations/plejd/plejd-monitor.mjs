import {randomUUID} from 'node:crypto';
import {fetchPlejdGatewayContext} from './plejd-cloud.mjs';
import {mapPlejdSite} from './plejd-mapper.mjs';
import {createPlejdGatewayClient} from './plejd-gateway-client.mjs';


export function createPlejdMonitor({env=process.env,fetchImpl=fetch,WebSocketImpl,now=()=>new Date().toISOString()}={}) {
  let inventory=null;
  let lastError=null;
  let lastCheckedAt=null;
  let gatewayContext=null;
  const configured=Boolean(env.PLEJD_USERNAME&&env.PLEJD_PASSWORD);
  const mergeLiveStates=next=>{
    const live=new Map(gatewayClient.getStates().map(state=>[state.address,state]));
    return {...next,devices:next.devices.map(device=>{
      const state=device.address===null?null:live.get(device.address);
      return state?{...device,on:state.on,level:state.level}:device;
    })};
  };
  const gatewayClient=createPlejdGatewayClient({
    getConnectionInfo:async()=>{
      if(!configured)throw new Error('Plejd credentials are not configured in the local .env file.');
      gatewayContext=await fetchPlejdGatewayContext({
        username:env.PLEJD_USERNAME,password:env.PLEJD_PASSWORD,siteId:env.PLEJD_SITE_ID,
        fetchImpl,mapSite:mapPlejdSite,
      });
      inventory=mergeLiveStates(gatewayContext.inventory);
      if(!gatewayContext.gatewayAvailable)throw new Error('No usable Plejd GWY-01 remote gateway resource set was found.');
      return {
        sessionToken:gatewayContext.sessionToken,
        siteId:inventory.site.id,
        resourceSetId:gatewayContext.resourceSetId,
        clientId:randomUUID(),
      };
    },
    WebSocketImpl,
    onStates:states=>{
      if(!inventory)return;
      const byAddress=new Map(states.map(state=>[state.address,state]));
      inventory={...inventory,devices:inventory.devices.map(device=>{
        const state=device.address===null?null:byAddress.get(device.address);
        return state?{...device,on:state.on,level:state.level}:{...device};
      })};
    },
    now,
  });
  const getStatus=()=>{
    const gatewayStatus=gatewayClient.getStatus();
    return {
      provider:'Plejd',configured,connected:Boolean(inventory),
      readOnly:true,site:inventory?.site??null,
      deviceCount:inventory?.devices?.length??0,
      gatewayAvailable:inventory?.gatewayAvailable??false,
      gatewayConnected:gatewayStatus.connected,
      gatewayLastMessageAt:gatewayStatus.lastMessageAt,
      gatewayLastSnapshotAt:gatewayStatus.lastSnapshotAt,
      gatewayLastError:gatewayStatus.lastError,
      lastCheckedAt,lastError,
    };
  };
  return {
    getStatus,
    getInventory:()=>inventory,
    getGatewayStates:()=>gatewayClient.getStates(),
    getGatewayDiagnostics:()=>gatewayClient.getDiagnostics(),
    start(){
      if(!configured)return;
      gatewayClient.start();
    },
    close(){gatewayClient.stop();},
    async refresh() {
      if(!configured) {
        lastError='Plejd credentials are not configured in the local .env file.';
        lastCheckedAt=now();
        return {updated:false,connected:false};
      }
      try {
        const context=await fetchPlejdGatewayContext({
          username:env.PLEJD_USERNAME,password:env.PLEJD_PASSWORD,siteId:env.PLEJD_SITE_ID,
          fetchImpl,mapSite:mapPlejdSite,
        });
        gatewayContext=context;
        inventory=mergeLiveStates(context.inventory);
        lastError=null;
        lastCheckedAt=now();
        return {updated:true,connected:true};
      } catch(error) {
        lastError=error?.message||'Plejd inventory refresh failed.';
        lastCheckedAt=now();
        return {updated:false,connected:Boolean(inventory)};
      }
    },
  };
}
