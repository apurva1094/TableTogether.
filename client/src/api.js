const API=import.meta.env.VITE_API_URL || '/api';
export function getToken(){return sessionStorage.getItem('tabletogether_token')}
export async function api(path,options={}){
 let res;
 try{
  res=await fetch(API+path,{...options,headers:{'Content-Type':'application/json',...(getToken()?{Authorization:`Bearer ${getToken()}`}:{}),...options.headers}});
 }catch{
  throw new Error('Cannot reach the server. Make sure the backend is running (npm run dev in the server folder).');
 }
 // Never assume JSON: proxies and rate limiters can answer with plain text or HTML.
 const text=await res.text();
 let data={};
 try{data=text?JSON.parse(text):{}}catch{data={}}
 if(res.status===401&&getToken()&&!path.startsWith('/auth/'))window.dispatchEvent(new Event('tt-unauthorized'));
 if(!res.ok)throw new Error(data.message||(res.status===429?'Too many requests. Please wait a minute and try again.':res.status>=500?`Server error (HTTP ${res.status}). Check the backend terminal for details.`:`Request failed (HTTP ${res.status})`));
 return data;
}
