import { defaultCache } from "@serwist/next/worker";
import {
  NetworkOnly,
  Serwist,
  type PrecacheEntry,
  type RuntimeCaching,
  type SerwistGlobalConfig,
} from "serwist";

declare global {
  interface Window {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }

  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

const networkOnlyApis: RuntimeCaching[] = [
  {
    matcher: ({ sameOrigin, url: { pathname } }) =>
      sameOrigin &&
      (pathname.startsWith("/api/scan") ||
        pathname.startsWith("/api/admin") ||
        pathname.startsWith("/api/health")),
    method: "GET",
    handler: new NetworkOnly({ networkTimeoutSeconds: 8 }),
  },
  {
    matcher: ({ sameOrigin, url: { pathname } }) =>
      sameOrigin &&
      (pathname.startsWith("/api/scan") || pathname.startsWith("/api/admin")),
    method: "POST",
    handler: new NetworkOnly({ networkTimeoutSeconds: 8 }),
  },
  {
    matcher: ({ sameOrigin, url: { pathname } }) =>
      sameOrigin &&
      (pathname.startsWith("/api/scan") || pathname.startsWith("/api/admin")),
    method: "PATCH",
    handler: new NetworkOnly({ networkTimeoutSeconds: 8 }),
  },
];

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: true,
  runtimeCaching: [...networkOnlyApis, ...defaultCache],
});

serwist.addEventListeners();
