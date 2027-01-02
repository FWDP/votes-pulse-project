import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { webContentSecurityPolicy } from './shared/securityPolicy.ts'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  if (process.env.VERCEL && (!env.VITE_UPLOAD_ORIGIN || !/^https:\/\//.test(env.VITE_UPLOAD_ORIGIN))) throw new Error('Set VITE_UPLOAD_ORIGIN to your HTTPS Supabase Storage origin before building on Vercel.')
  const securityPolicy: Plugin = {
    name: 'production-security-policy',
    apply: 'build',
    transformIndexHtml: () => [{
      tag: 'meta',
      attrs: {
        'http-equiv': 'Content-Security-Policy',
        content: webContentSecurityPolicy(env.VITE_API_BASE_URL, env.VITE_UPLOAD_ORIGIN).replace("frame-ancestors 'none'; ", ''),
      },
      injectTo: 'head-prepend',
    }],
  }
  return {
  plugins: [react(), securityPolicy],
  server: {
    host: '127.0.0.1',
    port: 5173,
    historyApiFallback: true,
    fs: {
      deny: ['.env', '.env.*', '*.{crt,pem,key,secret}', '**/.git/**', '**/.aws/**', '**/backend/**'],
    },
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8787',
        changeOrigin: true,
      },
    },
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    historyApiFallback: true,
  },
  }
})
