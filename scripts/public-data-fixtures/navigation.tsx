/* eslint-disable @typescript-eslint/no-explicit-any -- Fixtures intentionally exercise untrusted and malformed IO boundaries. */
import { useSyncExternalStore } from "react";
function subscribe(cb:()=>void) { window.addEventListener("popstate",cb);return()=>window.removeEventListener("popstate",cb); }
function locationSnapshot(){return location.pathname+location.search;}
export function navigate(url:string, replace=false) { history[replace?"replaceState":"pushState"]({},"",url);window.dispatchEvent(new PopStateEvent("popstate")); }
export function useSearchParams(){ const loc=useSyncExternalStore(subscribe,locationSnapshot);return new URLSearchParams(loc.split("?")[1]??""); }
export function usePathname(){ return useSyncExternalStore(subscribe,locationSnapshot).split("?")[0]; }
export function useRouter(){return {push:navigate,replace:(url:string)=>navigate(url,true)};}
export default function Link({href,children,...props}:any){return <a href={href} {...props} onClick={e=>{if(!e.ctrlKey&&!e.metaKey&&typeof href==="string"&&href.startsWith("/")){e.preventDefault();navigate(href);}}}>{children}</a>;}
