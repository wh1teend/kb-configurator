// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  devtools: { enabled: true },
  // WebHID only exists in the browser; the app is a static SPA.
  ssr: false,
  modules: ['@nuxt/ui'],
  css: ['~/assets/css/main.css'],
  app: {
    head: { title: 'Charybdis Configurator' },
  },
  typescript: {
    tsConfig: { compilerOptions: { types: ['w3c-web-hid'] } },
  },
})
