import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Versioned aliases only for the new desktop face worker. No change to
  // existing asset URLs, session APIs or the room console. Bump on model changes.
  async headers() {
    return [{source:"/desk-face/start-v1/:asset", headers:[
      {key:"Cache-Control",value:"public, max-age=604800, immutable"}
    ]}];
  },
  async rewrites() {
    return [{source:"/desk-face/start-v1/:asset",destination:"/desk-face/vendor/:asset"}];
  },
  serverExternalPackages: ["playwright-core","@sparticuz/chromium"],
};

export default nextConfig;
