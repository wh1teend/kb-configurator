// https://nuxt.com/docs/api/configuration/nuxt-config
import tailwindcss from '@tailwindcss/vite'

export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  devtools: { enabled: true },
  // WebHID only exists in the browser; the app is a static SPA.
  ssr: false,
  modules: ['@nuxt/icon'],
  css: ['~/assets/css/main.css'],
  vite: {
    plugins: [tailwindcss()],
  },
  icon: {
    // Bundle the icons the app uses so it works offline (no Iconify API calls).
    clientBundle: { scan: true },
  },
  app: {
    head: { title: 'Charybdis Configurator' },
  },
  typescript: {
    tsConfig: { compilerOptions: { types: ['w3c-web-hid'] } },
  },
})
