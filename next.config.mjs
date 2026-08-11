/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // No `eslint` key: Next 16 removed `next lint`, so linting is a separate
  // `eslint .` step (see package.json and .github/workflows/ci.yml).

  // solc-js and solhint use dynamic requires (cosmiconfig, etc.) that the
  // bundler can't statically analyze. Both only ever run inside API routes
  // (Node runtime), so they're kept out of the bundle entirely and loaded
  // via plain require() at runtime instead.
  serverExternalPackages: ["solc", "solhint"],

  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=(), payment=()",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
