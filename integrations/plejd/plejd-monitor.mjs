import {fetchPlejdInventory} from './plejd-cloud.mjs';
import {mapPlejdSite} from './plejd-mapper.mjs';

export function createPlejdMonitor({env=process.env,fetchImpl=fetch}={}) {
  let inventory=null;
  let lastError=null;
  let lastCheckedAt=null;
  const configured=Boolean(env.PLEJD_USERNAME&&env.PLEJD_PASSWORD);
  const getStatus=()=>({
    provider:'Plejd',
    configured,
    connected:Boolean(inventory),
    readOnly:true,
    site:inventory?.site??null,
    deviceCount:inventory?.devices?.length??0,
    gatewayAvailable:inventory?.gatewayAvailable??false,
    lastCheckedAt,
    lastError,
  });
  return {
    getStatus,
    getInventory:()=>inventory,
    async refresh() {
      if(!configured) {
        lastError='Plejd credentials are not configured in the local .env file.';
        lastCheckedAt=new Date().toISOString();
        return {updated:false,connected:false};
      }
      try {
        const next=await fetchPlejdInventory({
          username:env.PLEJD_USERNAME,
          password:env.PLEJD_PASSWORD,
          siteId:env.PLEJD_SITE_ID,
          fetchImpl,
          mapSite:mapPlejdSite,
        });
        inventory=next;
        lastError=null;
        lastCheckedAt=new Date().toISOString();
        return {updated:true,connected:true};
      } catch(error) {
        lastError=error?.message||'Plejd inventory refresh failed.';
        lastCheckedAt=new Date().toISOString();
        return {updated:false,connected:Boolean(inventory)};
      }
    },
  };
}
